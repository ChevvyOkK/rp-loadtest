import amqp, { type Channel, type ConfirmChannel, type ConsumeMessage, type ChannelModel } from 'amqplib';
import type { Logger } from '../../core/logger';
import {
  QUEUES,
  createMessage,
  newMessageId,
  parseToGame,
  type PayloadOf,
  type ToBridgeMessage,
  type ToGameMessage,
} from './bridge.messages';

// Must match the bot (ragemp-discord-bridge, core/broker.ts) argument for argument: RabbitMQ
// refuses to re-declare a queue with different arguments (PRECONDITION_FAILED).
export const DEAD_LETTER_EXCHANGE = 'dead-letters';
export const DEAD_LETTER_QUEUE = 'dead-letters';

const RETRY_DELAY_MS = 5000;
const FIRST_RECONNECT_DELAY_MS = 1000;
const MAX_RECONNECT_DELAY_MS = 30000;

/** Gameplay code only sees this: publishing never throws, it reports whether the broker took the message. */
export interface Publisher {
  publish<Type extends ToBridgeMessage['type']>(type: Type, payload: PayloadOf<Type>): Promise<boolean>;
}

/** Used when AMQP_URL is not set: the game runs, nothing is sent. */
export const offlinePublisher: Publisher = { publish: () => Promise.resolve(false) };

export type InboxHandler = (message: ToGameMessage) => Promise<void>;

export async function declareTopology(channel: Channel): Promise<void> {
  await channel.assertExchange(DEAD_LETTER_EXCHANGE, 'fanout', { durable: true });
  await channel.assertQueue(DEAD_LETTER_QUEUE, { durable: true });
  await channel.bindQueue(DEAD_LETTER_QUEUE, DEAD_LETTER_EXCHANGE, '');
  for (const queue of Object.values(QUEUES)) {
    await channel.assertQueue(queue, { durable: true, deadLetterExchange: DEAD_LETTER_EXCHANGE });
  }
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export class BridgeConnection implements Publisher {
  private connection?: ChannelModel;
  private channel?: ConfirmChannel;
  private handle?: InboxHandler;
  private closing = false;

  constructor(
    private readonly url: string,
    private readonly log: Logger,
  ) {}

  /** Returns immediately: RabbitMQ being down must not hold up the game server's startup. */
  start(handle: InboxHandler): void {
    this.handle = handle;
    void this.connectWithBackoff();
  }

  async publish<Type extends ToBridgeMessage['type']>(
    type: Type,
    payload: PayloadOf<Type>,
  ): Promise<boolean> {
    const channel = this.channel;
    if (!channel) {
      this.log.warn(`RabbitMQ is not connected, dropped ${type}`);
      return false;
    }
    const message = createMessage(type, payload, newMessageId(), new Date());
    try {
      // The callback fires when RabbitMQ has confirmed this message (or the channel died).
      await new Promise<void>((resolve, reject) => {
        channel.sendToQueue(
          QUEUES.toBridge,
          Buffer.from(JSON.stringify(message)),
          { persistent: true, contentType: 'application/json', messageId: message.id },
          (err) => (err ? reject(err) : resolve()),
        );
      });
      return true;
    } catch (err) {
      this.log.error(`Failed to publish ${type}`, err);
      return false;
    }
  }

  async close(): Promise<void> {
    this.closing = true;
    this.channel = undefined;
    await this.connection?.close().catch(() => undefined);
  }

  private async connectWithBackoff(): Promise<void> {
    let delay = FIRST_RECONNECT_DELAY_MS;
    while (!this.closing) {
      try {
        await this.connectOnce();
        return;
      } catch (err) {
        this.log.warn(`RabbitMQ unavailable, retrying in ${delay / 1000} s`, err);
        await sleep(delay);
        delay = Math.min(delay * 2, MAX_RECONNECT_DELAY_MS);
      }
    }
  }

  private async connectOnce(): Promise<void> {
    const connection = await amqp.connect(this.url);
    try {
      const channel = await connection.createConfirmChannel();
      await declareTopology(channel);
      // One unacknowledged message at a time, as in the bot: replies are handled in order.
      await channel.prefetch(1);
      await channel.consume(QUEUES.toGame, (raw) => {
        if (raw) void this.deliver(channel, raw);
      });

      connection.on('error', (err: Error) => this.log.error('RabbitMQ connection error', err));
      connection.on('close', () => {
        this.channel = undefined;
        if (this.closing) return;
        this.log.warn('RabbitMQ connection lost, reconnecting');
        void this.connectWithBackoff();
      });
      this.connection = connection;
      this.channel = channel;
      this.log.info('RabbitMQ connected');
    } catch (err) {
      await connection.close().catch(() => undefined);
      throw err;
    }
  }

  private async deliver(channel: ConfirmChannel, raw: ConsumeMessage): Promise<void> {
    const message = parseToGame(parseJson(raw.content));
    if (!message) {
      // A malformed message never becomes valid: retrying would block the queue. It goes to dead-letters.
      this.log.error('Invalid message on game.inbox, dead-lettered');
      channel.nack(raw, false, false);
      return;
    }
    try {
      await this.handle!(message);
      // Acked only after handling: a crash before this line means redelivery.
      channel.ack(raw);
    } catch (err) {
      this.log.error(`Handling ${message.type} failed, retrying in ${RETRY_DELAY_MS / 1000} s`, err);
      await sleep(RETRY_DELAY_MS);
      channel.nack(raw, false, true);
    }
  }
}

function parseJson(content: Buffer): unknown {
  try {
    return JSON.parse(content.toString('utf8'));
  } catch {
    return undefined;
  }
}
