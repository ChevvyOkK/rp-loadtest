import { parentPort } from 'node:worker_threads';
import bcrypt from 'bcryptjs';

// Runs bcrypt off the main thread: the same pure-JS bcryptjs the game uses, so the cost per hash is
// identical and only the thread it burns CPU on changes.
parentPort.on('message', async ({ id, op, password, hash, rounds }) => {
  try {
    const result = op === 'hash' ? await bcrypt.hash(password, rounds) : await bcrypt.compare(password, hash);
    parentPort.postMessage({ id, result });
  } catch (err) {
    parentPort.postMessage({ id, error: err instanceof Error ? err.message : String(err) });
  }
});
