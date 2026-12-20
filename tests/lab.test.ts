import { beforeEach, expect, test, vi } from 'vitest';
import { finishArena, finishCity } from '../src/core/runResults';
import {
  exportRecipe,
  importRecipe,
  initLab,
  LAB_KEY,
  LAB_PRESETS,
  labCount,
  labParam,
  labRunStart,
  labValue,
  resetAllLab,
  setLab,
} from '../src/core/lab';
import { isDebugRun, resetDebugRun } from '../src/core/runGuard';
import { ACCOUNT_KEY } from '../src/core/account';
import labJson from '../src/data/lab.json';

let store: Map<string, string>;
const fetchSpy = vi.fn(async () => new Response('{}', { status: 200 }));

beforeEach(() => {
  store = new Map();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  });
  // игрок вошёл на сайте: честный результат ушёл бы в общую таблицу
  store.set(ACCOUNT_KEY, JSON.stringify({ v: 1, id: 'u1', name: 'Курьер' }));
  fetchSpy.mockClear();
  vi.stubGlobal('fetch', fetchSpy);
  resetDebugRun();
  initLab();
});

test('lab_saved_recipe_keeps_run_out_of_records_until_reset_and_new_run', () => {
  store.set(LAB_KEY, JSON.stringify({ version: 1, values: { 'weapons.shotgun.pellets': 14 } }));
  initLab(); // запуск игры с сохранённым рецептом
  expect(labValue('weapons.shotgun.pellets')).toBe(14);
  labRunStart();
  expect(isDebugRun('')).toBe(true);
  finishArena({ score: 900, level: 3, kills: 12 });
  finishCity({ score: 900, level: 3, cities: 2, city: 'Новосёловск', kills: 15 });
  expect(store.has('zombie-land.scores')).toBe(false);
  expect(store.has('zombie-land.cityScores')).toBe(false);
  expect(store.has('zombie-land.profile')).toBe(false);
  expect(fetchSpy).not.toHaveBeenCalled();

  // «Сбросить всё» посреди забега: этот забег всё равно вне рекордов, следующий — честный
  resetAllLab();
  expect(isDebugRun('')).toBe(true);
  labRunStart();
  expect(isDebugRun('')).toBe(false);
  finishArena({ score: 500, level: 2, kills: 10 });
  expect(JSON.parse(store.get('zombie-land.scores')!).scores).toHaveLength(1);
  expect(fetchSpy).toHaveBeenCalledTimes(1);
});

test('lab_touching_a_number_mid_run_marks_the_run', () => {
  labRunStart();
  expect(isDebugRun('')).toBe(false);
  setLab('zombies.runner.speed', 120);
  expect(isDebugRun('')).toBe(true);
  // вернул как было — забег всё равно тронут
  setLab('zombies.runner.speed', labParam('zombies.runner.speed')!.def);
  expect(labCount()).toBe(0);
  expect(isDebugRun('')).toBe(true);
});

test('lab_paste_garbage_changes_nothing_and_clamps_the_rest', () => {
  setLab('player.speed', 120);
  const before = exportRecipe();
  for (const junk of ['', 'hello', '[1,2]', 'null', '{"player.speed":"fast"}', '{"nope.key":5}', '{"__proto__":{"x":1}}', '{"player.speed":1e999}'])
    expect(importRecipe(junk).applied).toBe(0);
  expect(exportRecipe()).toBe(before);
  expect(importRecipe('x'.repeat(30000)).applied).toBe(0);

  const r = importRecipe('{"weapons.shotgun.pellets": 100000, "zombies.runner.speed": -50, "evil": 1, "light.ambient.city": 0.5}');
  expect(r).toEqual({ applied: 3, skipped: 1 });
  expect(labValue('weapons.shotgun.pellets')).toBe(labParam('weapons.shotgun.pellets')!.max);
  expect(labValue('zombies.runner.speed')).toBe(0);
  // вставка заменяет рецепт целиком
  expect(labValue('player.speed')).toBe(labParam('player.speed')!.def);
});

test('lab_storage_is_sanitized_on_load', () => {
  store.set(LAB_KEY, JSON.stringify({ version: 1, values: { 'weapons.uzi.cooldown': 0, 'bad.key': 3, 'player.hp': 'x' } }));
  initLab();
  expect(labCount()).toBe(1);
  expect(labValue('weapons.uzi.cooldown')).toBe(labParam('weapons.uzi.cooldown')!.min);
  expect(labParam('weapons.uzi.cooldown')!.min).toBeGreaterThan(0);
  store.set(LAB_KEY, '{broken');
  initLab();
  expect(labCount()).toBe(0);
});

test('lab_presets_point_at_real_numbers', () => {
  expect(LAB_PRESETS.length).toBeGreaterThanOrEqual(5);
  for (const raw of labJson.presets as { id: string; mul?: object; set?: object }[]) {
    const pr = LAB_PRESETS.find((p) => p.id === raw.id)!;
    // опечатка в пути молча выкинула бы число из рецепта
    expect(Object.keys(pr.values).length, pr.id).toBe(Object.keys(raw.mul ?? {}).length + Object.keys(raw.set ?? {}).length);
    for (const [path, v] of Object.entries(pr.values)) expect(v, `${pr.id}: ${path}`).not.toBe(labParam(path)!.def);
  }
});
