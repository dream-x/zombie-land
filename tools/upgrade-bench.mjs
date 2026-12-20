// Прокачка против роста городов: node tools/upgrade-bench.mjs [--seeds 8] [--seconds 90]
// Бот стоит у старта и отбивается от директора города стартовыми патронами и тем, что выпадет. Города 1..5 подряд: «голый» игрок против прокачанного
// (перед городом L взято L-1 улучшений, бот берёт первое из предложенных). Урон по игроку, убийства и очки «голого» — в минуту.
// Ждём: прокачанный убивает не меньше и получает не больше, но урон по нему не ноль и растёт с номером города.
import { createServer } from 'vite';

const arg = (name, def) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? Number(process.argv[i + 1]) : def;
};
const seeds = arg('--seeds', 8);
const seconds = arg('--seconds', 90);
const vite = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });
const { STEP } = await vite.ssrLoadModule('/src/core/config.ts');
const cr = await vite.ssrLoadModule('/src/systems/cityRun.ts');
const up = await vite.ssrLoadModule('/src/systems/cityUpgrades.ts');
const { loadDealsTuning } = await vite.ssrLoadModule('/src/systems/deals.ts');
const { loadWavesTuning } = await vite.ssrLoadModule('/src/systems/waves.ts');
const { loadTuning, step } = await vite.ssrLoadModule('/src/systems/world.ts');
const { botInput } = await vite.ssrLoadModule('/tests/helpers/bot.ts');

const T = loadTuning();
const dealsT = loadDealsTuning();

/** Бой в городе в городе level: урон по игроку и убийства; игрок не умирает, урон считается до лечения */
function fight(seed, level, upgraded) {
  const run = cr.createCityRun(seed, cr.loadCityRunTuning(), loadWavesTuning(), level);
  if (upgraded)
    for (let l = 1; l < level; l++) up.takeUpgrade(run.upgrades, up.offerUpgrades(seed, l, run.upgrades)[0], null);
  const stage = cr.enterCity(run, T, dealsT, null);
  cr.startSearch(run);
  const w = stage.world;
  const out = [];
  let hurt = 0;
  const ticks = Math.round(seconds / STEP);
  for (let tick = 0; tick < ticks; tick++) {
    const p = w.player;
    const before = p.hp;
    step(w, botInput(w, tick), STEP);
    cr.applyRunMods(w, run, dealsT);
    out.length = 0;
    cr.stepCityRun(run, stage, STEP, out);
    hurt += Math.max(0, before - p.hp);
    p.hp = p.maxHp;
    p.alive = true;
  }
  return {
    hurt: (hurt / seconds) * 60,
    kills: (w.stats.kills / seconds) * 60,
    // заработано: оплата груза этого города (выплачивается при вручении) + уже выплаченное
    score: ((run.score + run.stake) / seconds) * 60,
    hp: w.player.maxHp,
    ups: Object.values(run.upgrades).reduce((n, v) => n + v, 0),
  };
}

const rows = [];
for (let level = 1; level <= 5; level++) {
  const row = { level, ups: 0, maxHp: 0, hurtBare: 0, hurtUp: 0, killsBare: 0, killsUp: 0, scoreBare: 0 };
  for (let seed = 1; seed <= seeds; seed++) {
    const a = fight(seed, level, false);
    const b = fight(seed, level, true);
    row.hurtBare += a.hurt / seeds;
    row.hurtUp += b.hurt / seeds;
    row.killsBare += a.kills / seeds;
    row.killsUp += b.kills / seeds;
    row.scoreBare += a.score / seeds;
    row.maxHp += b.hp / seeds;
    row.ups = b.ups;
  }
  // доля здоровья, которую город снимает за минуту: прокачанному тоже должно быть больно
  row.hpLossBare = row.hurtBare / T.player.hp;
  row.hpLossUp = row.hurtUp / row.maxHp;
  for (const k of Object.keys(row)) row[k] = Math.round(row[k] * 100) / 100;
  rows.push(row);
}
await vite.close();
console.table(rows);
const last = rows[rows.length - 1];
const bad = [];
if (rows.some((r) => r.hurtUp <= 0)) bad.push('upgraded player takes no damage');
if (rows.some((r) => r.ups > 0 && r.killsUp < r.killsBare * 0.9)) bad.push('upgraded player kills less than bare');
if (rows.some((r) => r.ups > 0 && r.hpLossUp > r.hpLossBare * 1.1)) bad.push('upgraded player loses more health');
if (last.hpLossUp <= rows[0].hpLossUp) bad.push('cities do not get harder for the upgraded player');
console.log(bad.length ? `FAIL: ${bad.join('; ')}` : 'ok: upgrades help, cities still hurt more each level');
process.exitCode = bad.length ? 1 : 0;
