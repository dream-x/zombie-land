// Образцы сюжета «Городов»: node tools/story-sample.mjs [--count 12] [--seed 1] [--lang ru|en|both] [--counts]
// Печатает полные истории (поход одного забега: уровни 1..N) и число комбинаций по полям.
// Генератор грузится через Vite SSR (TS без сборки), как в arena-sheet.mjs.
import { readFileSync } from 'node:fs';
import { createServer } from 'vite';

const arg = (name, def) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : def;
};
const count = Number(arg('count', 12));
const firstSeed = Number(arg('seed', 1));
const langArg = arg('lang', 'both');
const langs = langArg === 'both' ? ['ru', 'en'] : [langArg];

const vite = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });
const { generateStory } = await vite.ssrLoadModule('/src/systems/storyGen.ts');
await vite.close();

const CHASSIS = ['brute', 'crawler', 'truck', 'cyborg'];
const WEAPONS = ['charge', 'barrage', 'shockwave', 'summon', 'flame', 'mines'];
const MODS = ['armored', 'enrage', 'split', 'regen', null];
const bossFor = (i) => ({
  chassis: CHASSIS[i % 4],
  weapons: Array.from({ length: 1 + (i % 3) }, (_, k) => WEAPONS[(i * 5 + k * 2) % 6]),
  mod: MODS[(i * 3) % 5],
});

for (const lang of langs) {
  console.log(`\n================ ${lang.toUpperCase()} ================`);
  let prev;
  for (let i = 0; i < count; i++) {
    // первая половина — один забег (сид постоянный, уровни растут), вторая — разные сиды на уровне 1..
    const sameRun = i < Math.ceil(count / 2);
    const seed = sameRun ? firstSeed : firstSeed + i * 101;
    const level = sameRun ? i + 1 : 1 + (i % 8);
    const boss = bossFor(i);
    const s = generateStory(seed, level, lang, boss, sameRun ? prev : undefined);
    prev = s.cityName;
    console.log(`\n--- #${i + 1} seed ${seed} · level ${level} · ${boss.chassis} + ${boss.weapons.join('+')} + ${boss.mod ?? 'no mod'}`);
    console.log(`CITY      ${s.cityName}`);
    console.log(`DISTRICTS ${Object.entries(s.districtNames).map(([k, v]) => `${k}: ${v}`).join(' · ')}`);
    console.log(`BRIEFING  [${s.briefing.title}]`);
    console.log(`WAYBILL   ${s.waybill.cargo} → ${s.waybill.to} · ${s.waybill.address}`);
    for (const l of s.briefing.lines) console.log(`          ${l}`);
    console.log(`HUD       ${s.objectiveKey}  →  ${s.objectiveBoss}`);
    console.log(`KEY       ${s.keyName} | ${s.keyPickup} | ${s.doorLocked}`);
    console.log(`BOSS      ${s.bossIntro.name}, ${s.bossIntro.title}`);
    console.log(`          «${s.bossIntro.line}»`);
    console.log(`DEFEATED  ${s.bossDefeated}`);
    console.log(`OUTRO     [${s.outro.title}]`);
    for (const l of s.outro.lines) console.log(`          ${l}`);
    console.log(`DEATH     [${s.death.title}]`);
    for (const l of s.death.lines) console.log(`          ${l}`);
    console.log(`RUMORS    ${s.rumors.join(' / ')}`);
  }
}

if (process.argv.includes('--counts')) {
  for (const lang of langs) {
    const b = JSON.parse(readFileSync(`src/data/story/${lang}.json`, 'utf8'));
    const t = b.texts;
    const keys = b.words.keys.length;
    const places = b.words.places.length;
    const officials = b.words.officials.length;
    // имена городов считаются честно: перебор всех сочетаний, что влезают в лимит 20 знаков
    const cities = new Set();
    for (const stem of b.city.stems)
      for (const suf of b.city.suffixes) {
        const base = stem + suf.s;
        cities.add(base);
        for (const post of b.city.postfixes) cities.add(base + post);
        for (const p of b.city.prefixes) {
          const all = p.split('|');
          const f = all[['m', 'f', 'n'].indexOf(suf.g)] ?? all[0];
          cities.add(f + (f.endsWith('-') ? '' : ' ') + base);
        }
      }
    const cityCount = [...cities].filter((c) => c.length <= 20).length;
    const perChassis = Object.values(b.boss.chassis)[0].nouns.length;
    const nicks = Object.values(b.boss.weapons)[0].nicks.length;
    const adj = b.boss.mods.none.length;
    const bossNames = 4 * perChassis * 5 * adj * 6 * nicks;
    const sit = t.briefing.situation[0].length;
    const briefings = sit * t.briefing.task.length * keys * places * (t.briefing.safety.length + 1);
    const districts = Object.values(b.districts.kinds).map((k) => k.heads.length * (k.names.length + b.districts.honors.length));
    const choose = (n, k) => { let r = 1; for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1); return Math.round(r); };
    console.log(`\n== combinations ${lang} (upper bounds before the length filter; city names counted exactly, ≤ 20 chars)`);
    console.log(`cityName        ${cityCount}`);
    console.log(`districtNames   ${districts.join(' / ')} per kind`);
    console.log(`briefing lines  ${briefings} per tier (× city name), titles ${t.briefing.titles[0].length} per tier`);
    console.log(`keyName         ${keys * places} (objectiveKey ×${t.objectiveKey.length}, keyPickup ×${t.keyPickup.length}, doorLocked ×${t.doorLocked.length})`);
    console.log(`objectiveBoss   ${(t.objectiveBoss.length - 1) * places + 1}`);
    console.log(`boss name       ${bossNames} total, ${perChassis * adj * nicks} per fixed (chassis, weapon, mod); titles 4–${4 * 2 * 2} per chassis; lines 4 per weapon`);
    console.log(`bossDefeated    ${t.bossDefeated.length} templates`);
    console.log(`outro           ${t.outro.done.length * t.outro.hook[0].length} per tier (× city × next city)`);
    console.log(`death           ${t.death.place.length * t.death.cause.length * b.words.causes.length * (t.death.verdict.length - 2 + 2 * officials)}`);
    console.log(`rumors (set)    ${choose(t.rumors.fixed.length, 4) * choose(t.rumors.slotted.length, 2)}`);
  }
}
