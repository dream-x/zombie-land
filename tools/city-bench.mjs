// Замер генерации городов: node tools/city-bench.mjs [--seeds 100]
// Время, число попыток, размеры, длины путей старт → ключ → дверь по уровням 1..6.
import { createServer } from 'vite';

const i = process.argv.indexOf('--seeds');
const seeds = i > 0 ? Number(process.argv[i + 1]) : 100;
const vite = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });
const { generateCity } = await vite.ssrLoadModule('/src/systems/cityGen.ts');

for (let s = 1; s <= 20; s++) generateCity(s, 3); // прогрев JIT
const times = [];
const rows = [];
const kinds = {};
let maxAttempts = 0;
for (let level = 1; level <= 6; level++) {
  const row = {
    level,
    ms: 0,
    msMax: 0,
    attempts: 0,
    w: 0,
    h: 0,
    districts: 0,
    startKey: 0,
    keyDoor: 0,
    minFrac: 9,
    signs: 0,
    spawn: 0,
    crates: 0,
    sealed: 0,
  };
  for (let seed = 1; seed <= seeds; seed++) {
    const t0 = performance.now();
    const p = generateCity(seed, level);
    const dt = performance.now() - t0;
    times.push(dt);
    const k = p.kindCounts;
    const { w, h } = p.arena;
    row.ms += dt / seeds;
    row.msMax = Math.max(row.msMax, dt);
    row.attempts += k.attempts / seeds;
    maxAttempts = Math.max(maxAttempts, k.attempts);
    row.w += w / seeds;
    row.h += h / seeds;
    row.districts += k.districts / seeds;
    row.startKey += k.pathStartKey / seeds;
    row.keyDoor += k.pathKeyDoor / seeds;
    row.minFrac = Math.min(row.minFrac, k.pathStartKey / (w + h), k.pathKeyDoor / (w + h));
    row.signs += k.signs / seeds;
    row.spawn += k.spawnZones / seeds;
    row.crates += p.crates.length / seeds;
    row.sealed += k.sealed / seeds;
    for (const d of p.districts) kinds[d.kind] = (kinds[d.kind] ?? 0) + 1;
  }
  for (const key of Object.keys(row)) row[key] = Math.round(row[key] * 100) / 100;
  rows.push(row);
}
await vite.close();
times.sort((a, b) => a - b);
const q = (f) => times[Math.min(times.length - 1, Math.floor(times.length * f))].toFixed(2);
console.table(rows);
console.log(`cities ${times.length} · ms median ${q(0.5)} p95 ${q(0.95)} max ${q(1)} · max attempts ${maxAttempts}`);
console.log(kinds);
