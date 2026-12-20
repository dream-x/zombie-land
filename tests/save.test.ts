import { beforeEach, expect, test, vi } from 'vitest';
import { loadScores, migrate, saveScore, SCHEMA_VERSION } from '../src/core/save';

const KEY = 'zombie-land.scores';
let store: Map<string, string>;

beforeEach(() => {
  store = new Map();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
  });
});

test('save_roundtrip_survives_reload', () => {
  expect(loadScores()).toEqual([]);
  const s = { score: 1200, level: 3, date: '2026-11-13', name: 'Макс' };
  expect(saveScore(s)).toEqual([s]);
  expect(loadScores()).toEqual([s]);
  expect(JSON.parse(store.get(KEY)!).version).toBe(SCHEMA_VERSION);
});

test('save_keeps_top10_sorted_desc', () => {
  const scores = [50, 900, 10, 400, 700, 300, 800, 200, 600, 100, 500, 1000];
  for (const score of scores) saveScore({ score, level: 1, date: 'd', name: '' });
  const list = loadScores();
  expect(list.map((s) => s.score)).toEqual([1000, 900, 800, 700, 600, 500, 400, 300, 200, 100]);
  // хуже десятого — в таблицу не попадает
  expect(saveScore({ score: 5, level: 1, date: 'd', name: '' })).toEqual(list);
});

test('save_corrupted_or_unknown_version_returns_empty', () => {
  store.set(KEY, '{not json');
  expect(loadScores()).toEqual([]);
  store.set(
    KEY,
    JSON.stringify({ version: SCHEMA_VERSION + 1, scores: [{ score: 1, level: 1, date: 'd', name: '' }] }),
  );
  expect(loadScores()).toEqual([]);
  store.set(KEY, JSON.stringify([{ score: 1, level: 1, date: 'd', name: '' }]));
  expect(loadScores()).toEqual([]);
  expect(migrate(null)).toEqual([]);
  expect(
    migrate({ version: SCHEMA_VERSION, scores: [{ score: 'x' }, { score: 7, level: 2, date: 'd', name: '' }] }),
  ).toEqual([{ score: 7, level: 2, date: 'd', name: '' }]);
});

test('save_storage_forbidden_or_missing_does_not_throw', () => {
  vi.stubGlobal('localStorage', {
    getItem: () => {
      throw new Error('denied');
    },
    setItem: () => {
      throw new Error('denied');
    },
  });
  const s = { score: 1, level: 1, date: 'd', name: '' };
  expect(loadScores()).toEqual([]);
  expect(saveScore(s)).toEqual([s]);
  vi.unstubAllGlobals();
  expect(loadScores()).toEqual([]);
});

test('save_v1_scores_migrate_to_v2_with_empty_name', () => {
  store.set(KEY, JSON.stringify({ version: 1, scores: [{ score: 300, level: 2, date: 'd' }] }));
  expect(loadScores()).toEqual([{ score: 300, level: 2, date: 'd', name: '' }]);
});
