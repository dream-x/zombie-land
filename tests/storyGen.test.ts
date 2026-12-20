import { expect, test } from 'vitest';
import ru from '../src/data/story/ru.json';
import en from '../src/data/story/en.json';
import { GOALS } from '../src/systems/cityGen';
import {
  generateStory,
  PROGRESS_GOALS,
  STORY_LIMITS,
  DISTRICT_KINDS,
  type BossIds,
  type CityStory,
  type Lang,
} from '../src/systems/storyGen';

const CHASSIS: BossIds['chassis'][] = ['brute', 'crawler', 'truck', 'cyborg'];
const WEAPONS: BossIds['weapons'] = ['charge', 'barrage', 'shockwave', 'summon', 'flame', 'mines'];
const MODS: BossIds['mod'][] = ['armored', 'enrage', 'split', 'regen', null];
const LANGS: Lang[] = ['ru', 'en'];

/** Босс под сид: шасси задано, оружие (1–3) и модификатор перебираются по сиду */
function bossFor(chassis: BossIds['chassis'], seed: number): BossIds {
  const count = 1 + (seed % 3);
  const weapons = Array.from({ length: count }, (_, i) => WEAPONS[(seed + i * 2) % WEAPONS.length]);
  return { chassis, weapons, mod: MODS[seed % MODS.length] };
}

test('story_same_inputs_same_text', () => {
  const boss: BossIds = { chassis: 'truck', weapons: ['flame', 'mines'], mod: 'armored' };
  for (const lang of LANGS) {
    expect(generateStory(77, 4, lang, boss, 'X')).toEqual(generateStory(77, 4, lang, boss, 'X'));
    expect(generateStory(77, 4, lang, boss)).not.toEqual(generateStory(78, 4, lang, boss));
  }
});

test('story_banks_ru_en_same_shape_and_slot_counts', () => {
  const shape = (v: unknown): unknown => {
    if (typeof v === 'string') return (v.match(/\{\w+\}/g) ?? []).length;
    if (Array.isArray(v)) return v.map(shape);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, shape(x)]));
    return typeof v;
  };
  expect(shape(en)).toEqual(shape(ru));
});

test('story_fits_limits_no_empty_slots_city_differs_from_previous', () => {
  const bad: string[] = [];
  const check = (where: string, s: string, limit: number) => {
    if (!s || s.length > limit || /[{}]/.test(s) || /undefined/.test(s))
      bad.push(`${where}: ${s} (${s.length}/${limit})`);
  };
  for (const lang of LANGS) {
    for (let seed = 1; seed <= 500; seed++) {
      for (let level = 1; level <= 8; level++) {
        const prev = level > 1 ? generateStory(seed, level - 1, lang, bossFor('brute', seed)).cityName : undefined;
        for (const chassis of CHASSIS) {
          const s: CityStory = generateStory(seed, level, lang, bossFor(chassis, seed + level), prev);
          const at = `${lang} ${seed}/${level}/${chassis}`;
          check(`${at} cityName`, s.cityName, STORY_LIMITS.city);
          if (s.cityName === prev) bad.push(`${at}: город повторил предыдущий ${prev}`);
          expect(Object.keys(s.districtNames).sort()).toEqual([...DISTRICT_KINDS].sort());
          for (const d of Object.values(s.districtNames)) check(`${at} district`, d, 44);
          expect(s.briefing.lines.length).toBeGreaterThanOrEqual(2);
          expect(s.briefing.lines.length).toBeLessThanOrEqual(3);
          expect(s.outro.lines.length).toBe(2);
          expect(s.rumors.length).toBe(6);
          expect(new Set(s.rumors).size).toBe(6);
          for (const l of [...s.briefing.lines, ...s.outro.lines, ...s.death.lines])
            check(`${at} line`, l, STORY_LIMITS.line);
          for (const l of [s.briefing.title, s.outro.title, s.death.title]) check(`${at} title`, l, 40);
          check(`${at} objectiveKey`, s.objectiveKey, STORY_LIMITS.objective);
          check(`${at} objectiveBoss`, s.objectiveBoss, STORY_LIMITS.objective);
          check(`${at} keyName`, s.keyName, 40);
          check(`${at} keyPickup`, s.keyPickup, STORY_LIMITS.pickup);
          check(`${at} doorLocked`, s.doorLocked, STORY_LIMITS.door);
          check(`${at} boss.name`, s.bossIntro.name, 48);
          check(`${at} boss.title`, s.bossIntro.title, 96);
          check(`${at} boss.line`, s.bossIntro.line, STORY_LIMITS.line);
          check(`${at} bossDefeated`, s.bossDefeated, STORY_LIMITS.line);
          for (const r of s.rumors) check(`${at} rumor`, r, STORY_LIMITS.rumor);
          check(`${at} waybill.cargo`, s.waybill.cargo, STORY_LIMITS.cargo);
          check(`${at} waybill.to`, s.waybill.to, STORY_LIMITS.waybill);
          check(`${at} waybill.address`, s.waybill.address, STORY_LIMITS.waybill);
        }
      }
    }
  }
  expect(bad.slice(0, 20)).toEqual([]);
});

test('story_outro_hook_names_the_next_city', () => {
  const boss = bossFor('cyborg', 3);
  for (const lang of LANGS) {
    for (let seed = 1; seed <= 50; seed++) {
      const a = generateStory(seed, 3, lang, boss);
      const b = generateStory(seed, 4, lang, boss, a.cityName);
      expect(a.outro.lines[1]).toContain(b.cityName);
    }
  }
});

test('story_500_briefings_mostly_unique_and_boss_name_reflects_ids', () => {
  for (const lang of LANGS) {
    const briefings = new Set<string>();
    for (let seed = 1; seed <= 500; seed++)
      briefings.add(generateStory(seed, 1, lang, bossFor('truck', seed)).briefing.lines.join('|'));
    expect(briefings.size).toBeGreaterThanOrEqual(450);

    const bank = lang === 'ru' ? ru : en;
    for (let seed = 1; seed <= 200; seed++) {
      const boss = bossFor(CHASSIS[seed % 4], seed);
      const { name, title } = generateStory(seed, 2, lang, boss).bossIntro;
      expect(bank.boss.chassis[boss.chassis].nouns.some((n) => name.includes(n.s))).toBe(true);
      expect(bank.boss.weapons[boss.weapons[0]].nicks.some((n) => name.includes(n))).toBe(true);
      expect(bank.boss.mods[boss.mod ?? 'none'].some((m) => m.split('|').some((f) => name.startsWith(f)))).toBe(true);
      for (const w of boss.weapons.slice(1))
        expect(bank.boss.weapons[w].tags.some((tag) => title.includes(tag))).toBe(true);
    }
  }
});

// Тексты целей: без пустых слотов, в лимитах; у целей с «1/3» строка задачи на 4 знака короче.
test('story_goal_texts_fit_limits_without_empty_slots', () => {
  const bad: string[] = [];
  const check = (where: string, s: string, limit: number) => {
    if (!s || s.length > limit || /[{}]/.test(s) || /undefined/.test(s))
      bad.push(`${where}: ${s} (${s.length}/${limit})`);
  };
  for (const lang of LANGS)
    for (const goal of GOALS)
      for (let seed = 1; seed <= 150; seed++)
        for (let level = 1; level <= 8; level++) {
          const s = generateStory(seed, level, lang, bossFor('truck', seed), undefined, goal);
          const at = `${lang} ${goal} ${seed}/${level}`;
          expect(s.goal).toBe(goal);
          for (const l of s.briefing.lines) check(`${at} line`, l, STORY_LIMITS.line);
          const objective = PROGRESS_GOALS.includes(goal) ? STORY_LIMITS.objective - 4 : STORY_LIMITS.objective;
          check(`${at} objective`, s.objectiveKey, objective);
          check(`${at} pickup`, s.keyPickup, STORY_LIMITS.pickup);
          check(`${at} door`, s.doorLocked, STORY_LIMITS.door);
          if (goal === 'key') expect(s.goalPart).toBe('');
          else check(`${at} part`, s.goalPart, STORY_LIMITS.pickup);
        }
  // у ключа сюжет тот же, что без параметра цели
  expect(generateStory(9, 3, 'ru', bossFor('brute', 9), 'Х', 'key')).toEqual(
    generateStory(9, 3, 'ru', bossFor('brute', 9), 'Х'),
  );
  expect(bad.slice(0, 20)).toEqual([]);
});
