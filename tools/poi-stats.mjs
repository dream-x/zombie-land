// Статистика мест интереса: node tools/poi-stats.mjs [--seeds 100] [--levels 8] [--list 1]
// Сколько городов получили каждый вид, сколько мест на город, попытки и время генерации; --list — наборы по городам.
import { createServer } from 'vite';

const arg = (name, def) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : def;
};
const seeds = Number(arg('seeds', 100));
const levels = Number(arg('levels', 8));
const list = Number(arg('list', 0));

const vite = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });
const { generateCity } = await vite.ssrLoadModule('/src/systems/cityGen.ts');

const byLevel = [];
let same = 0;
let worstAttempts = 0;
let worstMs = 0;
const t0 = performance.now();
for (let seed = 1; seed <= seeds; seed++) {
  let prev = '';
  for (let level = 1; level <= levels; level++) {
    const t = performance.now();
    const p = generateCity(seed, level);
    worstMs = Math.max(worstMs, performance.now() - t);
    worstAttempts = Math.max(worstAttempts, p.kindCounts.attempts);
    const row = (byLevel[level] ??= { cities: 0, pois: 0, min: 99, max: 0, kinds: {}, distinct: 0 });
    const kinds = [...new Set(p.pois.map((q) => q.kind))].sort();
    row.cities++;
    row.pois += p.pois.length;
    row.min = Math.min(row.min, p.pois.length);
    row.max = Math.max(row.max, p.pois.length);
    row.distinct += kinds.length;
    for (const k of kinds) row.kinds[k] = (row.kinds[k] ?? 0) + 1;
    if (kinds.join() === prev) same++;
    prev = kinds.join();
    if (seed <= list) console.log(`s${seed} L${level}: ${p.pois.map((q) => q.kind).join(' ')}`);
  }
}
await vite.close();
for (let level = 1; level <= levels; level++) {
  const r = byLevel[level];
  const kinds = Object.entries(r.kinds)
    .sort((a, b) => b[1] - a[1])
    .map(([k, n]) => `${k} ${Math.round((100 * n) / r.cities)}%`)
    .join(' · ');
  console.log(
    `L${level}: ${(r.pois / r.cities).toFixed(1)} мест (${r.min}–${r.max}), ${(r.distinct / r.cities).toFixed(1)} видов · ${kinds}`,
  );
}
console.log(
  `соседних городов с одинаковым набором видов: ${same} · максимум попыток: ${worstAttempts} · худшее время: ${worstMs.toFixed(0)} мс · всего ${((performance.now() - t0) / 1000).toFixed(1)} с`,
);
