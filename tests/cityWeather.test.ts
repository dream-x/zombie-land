import { expect, test } from 'vitest';
import { STEP } from '../src/core/config';
import cityJson from '../src/data/tuning/city.json';
import { generateCity, weatherFor, type WeatherKind } from '../src/systems/cityGen';
import {
  createCityRun,
  enterCity,
  loadCityRunTuning,
  startSearch,
  stepCityRun,
  type CityEvent,
} from '../src/systems/cityRun';
import { loadDealsTuning, noMods } from '../src/systems/deals';
import { loadWavesTuning } from '../src/systems/waves';
import { loadTuning, step, type Input } from '../src/systems/world';
import { keepAlive } from './helpers/bot';

// Погода: от сида и номера, первый город ясный, два города подряд одной погоды не бывает.
test('cityWeather_is_deterministic_first_city_clear_and_never_repeats', () => {
  const seen = new Set<WeatherKind>();
  for (let seed = 1; seed <= 200; seed++) {
    expect(weatherFor(seed, 1)).toBe('clear');
    for (let level = 2; level <= 10; level++) {
      const w = weatherFor(seed, level);
      expect(w).toBe(weatherFor(seed, level));
      expect(w).not.toBe(weatherFor(seed, level - 1));
      seen.add(w);
    }
  }
  expect([...seen].sort()).toEqual([...(cityJson.weather.kinds as WeatherKind[])].sort());
  expect(generateCity(9, 1).weather).toBe('clear');
  expect(generateCity(9, 4).weather).toBe(weatherFor(9, 4));
});

function city(weather: WeatherKind, level = 3) {
  const run = createCityRun(12, loadCityRunTuning(), loadWavesTuning(), level);
  run.forceWeather = weather;
  const stage = enterCity(run, loadTuning(), loadDealsTuning(), null);
  startSearch(run);
  return { run, stage };
}

// Правила погоды: туман укорачивает плевок, комендантский час разгоняет зомби и добавляет ящиков,
// ярмарка — ящики и второй автомат, дождь — лужи слизи, которые появляются и высыхают. Ясно — всё нейтрально.
test('cityWeather_changes_rules_and_rain_puddles_come_and_go', () => {
  expect(city('clear').stage.world.mods).toEqual(noMods());
  expect(city('fog').stage.world.mods.spitRange).toBeLessThan(1);
  const curfew = city('curfew').stage;
  expect(curfew.world.mods.zombieSpeed).toBeGreaterThan(1);
  expect(curfew.plan.crates.length).toBeGreaterThanOrEqual(cityJson.crates.min + cityJson.weather.cratesAdd.curfew);
  const fair = city('fair').stage;
  expect(fair.plan.crates.length).toBeGreaterThanOrEqual(cityJson.crates.min + cityJson.weather.cratesAdd.fair);
  expect(fair.plan.deals).toHaveLength(2);

  const { run, stage } = city('rain');
  const { world } = stage;
  const R = run.tuning.weather.rain;
  const idle: Input = { moveX: 0, moveY: 0, aimX: 0, aimY: 0, fire: false, weapon: null };
  const out: CityEvent[] = [];
  let peak = 0;
  const lives = new Map<object, number>();
  for (let t = 0; t < 40 / STEP; t++) {
    keepAlive(world);
    world.zombies.length = 0;
    step(world, idle, STEP);
    stepCityRun(run, stage, STEP, out);
    peak = Math.max(peak, world.puddles.length);
    for (const q of world.puddles) {
      expect(world.slowZones).toContain(q.zone);
      lives.set(q.zone, q.age);
    }
  }
  expect(peak).toBeGreaterThan(2);
  expect(peak).toBeLessThanOrEqual(R.max);
  // высохшие лужи ушли и из мира
  const dried = [...lives.keys()].filter((z) => !world.puddles.some((q) => q.zone === z));
  expect(dried.length).toBeGreaterThan(0);
  for (const z of dried) expect(world.slowZones).not.toContain(z);
  expect(city('clear').stage.world.puddles).toHaveLength(0);
});
