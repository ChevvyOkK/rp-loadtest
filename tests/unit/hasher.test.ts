import { describe, expect, it } from 'vitest';
import { createHasher } from '../../src/hasher';

describe.each(['inline', 'worker'] as const)('%s hasher', (kind) => {
  it('verifies a correct password and rejects a wrong one', async () => {
    const hasher = createHasher(kind, 4, 2);
    try {
      const hash = await hasher.hash('correct horse');
      expect(hash).toMatch(/^\$2[aby]\$04\$/);
      expect(await hasher.verify('correct horse', hash)).toBe(true);
      expect(await hasher.verify('wrong horse', hash)).toBe(false);
    } finally {
      await hasher.close();
    }
  });

  it('handles many concurrent requests', async () => {
    const hasher = createHasher(kind, 4, 2);
    try {
      const hash = await hasher.hash('pw');
      const results = await Promise.all(Array.from({ length: 20 }, () => hasher.verify('pw', hash)));
      expect(results.every(Boolean)).toBe(true);
    } finally {
      await hasher.close();
    }
  });
});
