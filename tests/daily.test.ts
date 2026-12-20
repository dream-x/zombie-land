import { afterEach, expect, test, vi } from 'vitest';
import { saveAccount } from '../src/core/account';
import { readDaily } from '../src/core/dailyRecord';
import { loadProfile } from '../src/core/profile';
import { markDebugRun, resetDebugRun } from '../src/core/runGuard';
import { finishDaily } from '../src/core/runResults';
import { CityDispatch } from '../src/gyms/cityDispatch';
import { createCityRun, deliverCargo, loadCityRunTuning } from '../src/systems/cityRun';
import { loadWavesTuning } from '../src/systems/waves';
import { dailyRoute } from '../src/systems/daily';
import { generateCity } from '../src/systems/cityGen';
import { contractOffer } from '../src/systems/contracts';

afterEach(() => {
  vi.unstubAllGlobals();
  resetDebugRun();
});

test('one daily route per UTC day, including all goals and orders in a week', () => {
  const now = new Date('2026-12-20T01:00:00+03:00');
  const same = new Date('2026-12-19T13:00:00Z');
  expect(dailyRoute(now)).toEqual(dailyRoute(same));
  const week = Array.from({ length: 7 }, (_, i) => dailyRoute(new Date(Date.UTC(2026, 11, 19 + i))));
  expect(new Set(week.map((d) => d.kind)).size).toBe(5);
  expect(new Set(week.map((d) => d.goal)).size).toBe(4);
  expect(new Set(week.map((d) => d.seed)).size).toBe(7);
  for (const d of week) {
    const city = generateCity(d.seed, 1, d.goal, d.weather);
    expect(city.goal).toBe(d.goal);
    expect(city.weather).toBe(d.weather);
    expect(Number.isFinite(contractOffer(d.kind, city).target)).toBe(true);
  }
});

test('only qualified deliveries lower the local time, old tabs cannot erase the next day', () => {
  const store = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
  });
  const a = '2026-12-19';
  const b = '2026-12-20';
  expect(finishDaily(a, 65.124, true).improved).toBe(true);
  expect(finishDaily(a, 70, true).best).toBe(65124);
  expect(finishDaily(a, 61, false).best).toBe(65124);
  expect(finishDaily(a, 62, true).best).toBe(62000);
  expect(finishDaily(b, 75, true).best).toBe(75000);
  expect(finishDaily(a, 50, true).improved).toBe(false);
  markDebugRun();
  expect(finishDaily(b, 10, true).improved).toBe(false);
  expect(loadProfile()).toMatchObject({ daily: { date: b, ms: 75000 }, runs: 0, bestCityScore: 0 });
  for (const ms of [null, 0, -1, Infinity, '10']) expect(readDaily({ date: b, ms })).toBeUndefined();
  expect(readDaily({ date: '2026-13-03', ms: 10 })).toBeUndefined();
});

test('closing a daily delivery records the clock and stamp but never posts a score', () => {
  const values = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => values.get(k) ?? null,
    setItem: (k: string, v: string) => values.set(k, v),
  });
  const send = vi.fn();
  vi.stubGlobal('fetch', send);
  saveAccount({ id: 'u1', name: 'Test' });
  const day = dailyRoute(new Date('2026-12-19T13:00:00Z'));
  const run = createCityRun(day.seed, loadCityRunTuning(), loadWavesTuning());
  const plan = generateCity(day.seed, 1, day.goal, day.weather);
  const dispatch = new CityDispatch(run, plan, 'Test', day);
  dispatch.begin();
  expect(run.contract?.kind).toBe(day.kind);
  run.contract!.status = 'met';
  run.stake = 2300;
  run.time = 77.14;
  const event = deliverCargo(run);
  dispatch.delivered(event);
  dispatch.delivered(event);
  expect(dispatch.finish()).toBe(false);
  expect(run.phase).toBe('closed');
  expect(dispatch.newStamp).toBe(true);
  expect(loadProfile()).toMatchObject({ daily: { date: day.date, ms: 77140 }, stamps: [day.kind], runs: 0 });
  expect(values.has('zombie-land.cityScores')).toBe(false);
  expect(send).not.toHaveBeenCalled();
});
