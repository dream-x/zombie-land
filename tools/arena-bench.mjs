// Замер генерации арен: node tools/arena-bench.mjs [--seeds 100]
// Время уровня (эволюция + расстановка), число оценок, прирост приспособленности, доля гибридов.
import { createServer } from 'vite';

const i = process.argv.indexOf('--seeds');
const seeds = i > 0 ? Number(process.argv[i + 1]) : 100;
const vite = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });
const { generateLevel } = await vite.ssrLoadModule('/src/systems/arenaGen.ts');
const { evolveLayout, EVAL_BUDGET } = await vite.ssrLoadModule('/src/systems/arenaGen/evolve.ts');
const { default: tuning } = await vite.ssrLoadModule('/src/data/tuning/arena.json');

for (let s = 1; s <= 20; s++) generateLevel(s, 4); // прогрев JIT
const times = [];
const byLevel = [];
const twists = new Set();
const parents = {};
const variants = {};
let hybrids = 0;
let fallbacks = 0;
for (let level = 1; level <= 8; level++) {
  const row = {
    level,
    ms: 0,
    evals: 0,
    before: 0,
    after: 0,
    open: 0,
    chokes: 0,
    sight: 0,
    loops: 0,
    traps: 0,
    route: 0,
    identity: 0,
  };
  for (let seed = 1; seed <= seeds; seed++) {
    const t0 = performance.now();
    const p = generateLevel(seed, level);
    const dt = performance.now() - t0;
    times.push(dt);
    row.ms += dt / seeds;
    twists.add(p.twist);
    const variant = p.twist.split('×')[0];
    variants[variant] = (variants[variant] ?? 0) + 1;
    parents[p.archetype] = (parents[p.archetype] ?? 0) + 1;
    if (p.twist.includes('×')) hybrids++;
    const evo = evolveLayout(seed, level);
    if (!evo || p.archetype !== evo.focus) fallbacks++;
    if (evo) {
      row.evals += evo.evaluations / seeds;
      row.before += evo.initial.fitness / seeds;
      row.after += evo.ranked[0].fitness / seeds;
      const m = evo.ranked[0].metrics;
      for (const k of ['open', 'chokes', 'sight', 'loops', 'traps', 'route', 'identity']) row[k] += m[k] / seeds;
    }
  }
  for (const k of Object.keys(row)) row[k] = Math.round(row[k] * 100) / 100;
  byLevel.push(row);
}
await vite.close();
times.sort((a, b) => a - b);
const q = (f) => times[Math.min(times.length - 1, Math.floor(times.length * f))].toFixed(2);
console.table(byLevel);
console.log(`levels ${times.length} · ms median ${q(0.5)} p95 ${q(0.95)} max ${q(1)}`);
console.log(
  `population ${tuning.evolve.population} · generations ${tuning.evolve.generations} · eval budget ${EVAL_BUDGET}`,
);
console.log(`hybrids ${hybrids} · archetype fallbacks ${fallbacks} · distinct twists ${twists.size}`, parents);
console.log(
  Object.entries(variants)
    .sort((a, b) => b[1] - a[1])
    .map(([k, v]) => `${k} ${v}`)
    .join(' | '),
);
