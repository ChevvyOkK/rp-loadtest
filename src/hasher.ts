import { Worker } from 'node:worker_threads';
import {
  createBcryptHasher,
  type PasswordHasher,
} from '../vendor/ragemp/src/server/modules/auth/auth.password';

export type HasherKind = 'inline' | 'worker';

export interface ClosableHasher extends PasswordHasher {
  close(): Promise<void>;
}

interface Pending {
  resolve: (value: string | boolean) => void;
  reject: (err: Error) => void;
}

/**
 * bcrypt in a pool of worker threads. The game's own hasher (createBcryptHasher) runs bcryptjs on the
 * main thread: the async API yields between chunks, but the CPU time is still spent on the one thread
 * that also serves every other player. This is the candidate fix that the load test measures.
 */
export function createWorkerHasher(rounds: number, threads: number): ClosableHasher {
  const url = new URL('./workers/bcrypt-worker.mjs', import.meta.url);
  const workers = Array.from({ length: threads }, () => {
    const worker = new Worker(url);
    const pending = new Map<number, Pending>();
    worker.on(
      'message',
      ({ id, result, error }: { id: number; result?: string | boolean; error?: string }) => {
        const task = pending.get(id);
        pending.delete(id);
        if (!task) return;
        if (error !== undefined) task.reject(new Error(error));
        else task.resolve(result as string | boolean);
      },
    );
    return { worker, pending };
  });
  let nextId = 0;

  const call = (message: { op: 'hash' | 'verify'; password: string; hash?: string; rounds?: number }) => {
    // Least busy worker first, so a slow compare does not queue work behind itself.
    const target = workers.reduce((best, w) => (w.pending.size < best.pending.size ? w : best));
    const id = nextId++;
    return new Promise<string | boolean>((resolve, reject) => {
      target.pending.set(id, { resolve, reject });
      target.worker.postMessage({ id, ...message });
    });
  };

  return {
    hash: async (password) => (await call({ op: 'hash', password, rounds })) as string,
    verify: async (password, hash) => (await call({ op: 'verify', password, hash })) as boolean,
    async close() {
      await Promise.all(workers.map(({ worker }) => worker.terminate()));
    },
  };
}

export function createHasher(kind: HasherKind, rounds: number, threads = 2): ClosableHasher {
  if (kind === 'worker') return createWorkerHasher(rounds, threads);
  return { ...createBcryptHasher(rounds), close: async () => undefined };
}
