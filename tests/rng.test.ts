import { expect, test } from 'vitest';
import { createRng } from '../src/core/rng';

test('rng_same_seed_same_sequence', () => {
  const a = createRng(42);
  const b = createRng(42);
  for (let i = 0; i < 50; i++) expect(a.next()).toBe(b.next());
});

test('rng_int_stays_in_range', () => {
  const r = createRng(7);
  for (let i = 0; i < 500; i++) {
    const v = r.int(2, 5);
    expect(v).toBeGreaterThanOrEqual(2);
    expect(v).toBeLessThanOrEqual(5);
  }
});
