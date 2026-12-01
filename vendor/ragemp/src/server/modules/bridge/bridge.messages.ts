import { randomBytes } from 'crypto';
import { int, obj, oneOf, str, type Check } from '../../core/validation';

// Mirror of the bot's contract (ragemp-discord-bridge: docs/contract.md, src/contract/messages.ts).
// The bot validates the same shapes with zod; here they are hand-written guards, because the game
// server bundle stays small and zod would need Node 18+ features checked on every upgrade.

export const QUEUES = {
  toBridge: 'bridge.inbox',
  toGame: 'game.inbox',
} as const;

interface Envelope<Type extends string, Payload> {
  id: string;
  type: Type;
  at: string;
  payload: Payload;
}

type Details = Record<string, unknown>;

export type ToBridgeMessage =
  | Envelope<'report.created', { accountId: number; characterId: number; playerName: string; text: string }>
  | Envelope<'report.reply_undelivered', { reportId: number }>
  | Envelope<
      'alert.raised',
      { alertType: string; playerName: string; characterId: number | null; details: Details }
    >
  | Envelope<
      'admin.action',
      { adminLogin: string; action: string; targetName: string | null; details: Details }
    >
  | Envelope<'link.requested', { code: string; accountId: number; login: string; expiresAt: string }>;

export type ToGameMessage =
  | Envelope<'report.reply', { reportId: number; characterId: number; adminName: string; text: string }>
  | Envelope<'report.closed', { reportId: number; characterId: number; adminName: string }>
  | Envelope<'link.confirmed', { accountId: number; discordTag: string }>
  | Envelope<'admin.kick', { accountId: number; adminLogin: string; reason: string }>
  | Envelope<'admin.ban', { accountId: number; adminLogin: string; reason: string; expiresAt: string | null }>
  | Envelope<
      'admin.jail',
      { accountId: number; characterId: number; adminLogin: string; minutes: number; reason: string }
    >
  | Envelope<'admin.unjail', { accountId: number; characterId: number; adminLogin: string }>;

export type PayloadOf<Type extends ToBridgeMessage['type']> = Extract<
  ToBridgeMessage,
  { type: Type }
>['payload'];

export const MAX_REPORT_LENGTH = 500;
export const LINK_CODE_TTL_MS = 10 * 60 * 1000;

// Same limits as the contract: a message the bot would dead-letter is not worth sending.
const MAX_NAME_LENGTH = 64;
const MAX_ALERT_TYPE_LENGTH = 32;
const MAX_REASON_LENGTH = 200;
const MAX_JAIL_MINUTES = 1440;

/** Pure: the id and timestamp come from the caller, so tests can pin them. */
export function createMessage<Type extends ToBridgeMessage['type']>(
  type: Type,
  payload: PayloadOf<Type>,
  id: string,
  at: Date,
): Extract<ToBridgeMessage, { type: Type }> {
  return { id, type, at: at.toISOString(), payload } as Extract<ToBridgeMessage, { type: Type }>;
}

// RFC 4122 version 4. crypto.randomUUID needs Node 14.17 and the RAGE MP build is not confirmed to have it.
export function newMessageId(bytes: Buffer = randomBytes(16)): string {
  const b = Buffer.from(bytes);
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const hex = b.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** The text of a /report, or undefined when it is empty or longer than the contract allows. */
export function parseReportText(fullText: string): string | undefined {
  const text = fullText.trim();
  return text.length >= 1 && text.length <= MAX_REPORT_LENGTH ? text : undefined;
}

export function fitName(name: string): string {
  return name.slice(0, MAX_NAME_LENGTH);
}

export function alertPayload(alert: {
  type: string;
  playerName: string;
  characterId: number | null;
  details: Details;
}): PayloadOf<'alert.raised'> {
  return {
    alertType: alert.type.slice(0, MAX_ALERT_TYPE_LENGTH),
    playerName: fitName(alert.playerName),
    characterId: alert.characterId,
    details: alert.details,
  };
}

// Audit entries name their target in details: "name" for most commands, "to" for /tp.
export function adminActionPayload(
  adminLogin: string,
  entry: { action: string; details: Details },
): PayloadOf<'admin.action'> {
  const target = entry.details.name ?? entry.details.to;
  return {
    adminLogin: fitName(adminLogin),
    action: entry.action.slice(0, MAX_ALERT_TYPE_LENGTH),
    targetName: typeof target === 'string' && target.length > 0 ? fitName(target) : null,
    details: entry.details,
  };
}

/** `random` is any unsigned 32-bit number; its bias after "% 1e6" is about 0.0002 %, harmless for a code that expires in minutes. */
export function linkCode(random: number): string {
  return String(random % 1000000).padStart(6, '0');
}

export function randomLinkCode(): string {
  return linkCode(randomBytes(4).readUInt32BE(0));
}

export function linkPayload(
  code: string,
  session: { accountId: number; login: string },
  now: Date,
): PayloadOf<'link.requested'> {
  return {
    code,
    accountId: session.accountId,
    login: fitName(session.login),
    expiresAt: new Date(now.getTime() + LINK_CODE_TTL_MS).toISOString(),
  };
}

// ---- game.inbox: everything here came over the network, so it is checked like a client argument ----

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

const id: Check<string> = (value): value is string => typeof value === 'string' && UUID.test(value);
const at: Check<string> = (value): value is string =>
  typeof value === 'string' && ISO_DATE.test(value) && !Number.isNaN(Date.parse(value));
const positive = int(1, Number.MAX_SAFE_INTEGER);
const name = str(1, MAX_NAME_LENGTH);

type GameMessage<Type extends ToGameMessage['type']> = Extract<ToGameMessage, { type: Type }>;

function envelope<Type extends ToGameMessage['type']>(
  type: Type,
  payload: Check<GameMessage<Type>['payload']>,
): Check<GameMessage<Type>> {
  // obj() can't see through the conditional Extract type, hence the cast; the shape is what it checks.
  return obj<GameMessage<Type>>({ id, type: oneOf([type]), at, payload } as never);
}

const isReply = envelope(
  'report.reply',
  obj({ reportId: positive, characterId: positive, adminName: name, text: str(1, MAX_REPORT_LENGTH) }),
);
const isClosed = envelope(
  'report.closed',
  obj({ reportId: positive, characterId: positive, adminName: name }),
);
const isLinkConfirmed = envelope('link.confirmed', obj({ accountId: positive, discordTag: name }));
const reason = str(1, MAX_REASON_LENGTH);
const nullableAt: Check<string | null> = (value): value is string | null => value === null || at(value);
const isAdminKick = envelope('admin.kick', obj({ accountId: positive, adminLogin: name, reason }));
const isAdminBan = envelope(
  'admin.ban',
  obj({ accountId: positive, adminLogin: name, reason, expiresAt: nullableAt }),
);
const isAdminJail = envelope(
  'admin.jail',
  obj({
    accountId: positive,
    characterId: positive,
    adminLogin: name,
    minutes: int(1, MAX_JAIL_MINUTES),
    reason,
  }),
);
const isAdminUnjail = envelope(
  'admin.unjail',
  obj({ accountId: positive, characterId: positive, adminLogin: name }),
);

/** Returns undefined for anything that is not a well-formed game-direction message. */
export function parseToGame(value: unknown): ToGameMessage | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  switch ((value as { type?: unknown }).type) {
    case 'report.reply':
      return isReply(value) ? value : undefined;
    case 'report.closed':
      return isClosed(value) ? value : undefined;
    case 'link.confirmed':
      return isLinkConfirmed(value) ? value : undefined;
    case 'admin.kick':
      return isAdminKick(value) ? value : undefined;
    case 'admin.ban':
      return isAdminBan(value) ? value : undefined;
    case 'admin.jail':
      return isAdminJail(value) ? value : undefined;
    case 'admin.unjail':
      return isAdminUnjail(value) ? value : undefined;
    default:
      return undefined;
  }
}
