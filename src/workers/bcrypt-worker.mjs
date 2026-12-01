import { parentPort } from 'node:worker_threads';
import bcrypt from 'bcryptjs';

// The same pure-JS bcryptjs the game uses, so the cost of one hash is identical; only the thread it
// burns CPU on changes. The synchronous API on purpose: bcryptjs's async API time-slices every
// pending call, so a queue of 500 logins would all finish together at the very end instead of one
// by one in arrival order. Blocking is harmless here, this thread has nothing else to do.
parentPort.on('message', ({ id, op, password, hash, rounds }) => {
  try {
    const result = op === 'hash' ? bcrypt.hashSync(password, rounds) : bcrypt.compareSync(password, hash);
    parentPort.postMessage({ id, result });
  } catch (err) {
    parentPort.postMessage({ id, error: err instanceof Error ? err.message : String(err) });
  }
});
