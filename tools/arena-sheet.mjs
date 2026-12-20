// Контактный лист арен: node tools/arena-sheet.mjs [--count 12] [--seed 1] [--compare] [--out путь.png]
// Под каждой ареной — приспособленность и метрики формы. --compare: пары «до эволюции / после» для тех же сидов.
// Генератор грузится через Vite SSR (TS без сборки), картинку снимает Playwright с canvas.
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const arg = (name, def) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : def;
};
const count = Number(arg('count', 12));
const out = arg('out', '.studioigor/captures/arenas/sheet.png');
const firstSeed = Number(arg('seed', 1));
const compare = process.argv.includes('--compare');

const vite = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });
const { generateLevel, planFromGenome } = await vite.ssrLoadModule('/src/systems/arenaGen.ts');
const { evolveLayout } = await vite.ssrLoadModule('/src/systems/arenaGen/evolve.ts');
const ru = JSON.parse(readFileSync('src/data/i18n/ru.json', 'utf8'));

const plans = [];
/** scored — особь эволюции, из которой собран план (её приспособленность и метрики идут в подпись) */
const sheetPlan = (p, scored, tag) => {
  const m = scored?.metrics;
  return {
    ...p,
    tag,
    stats: m
      ? `fit ${scored.fitness.toFixed(2)} · open ${m.open.toFixed(2)} · chk ${m.chokes} · sight ${m.sight.toFixed(1)} · loops ${m.loops} · traps ${m.traps} · route ${m.route.toFixed(2)} · id ${m.identity.toFixed(2)}`
      : 'без эволюции: архетип напрямую',
    arena: { w: p.arena.w, h: p.arena.h, solid: [...p.arena.solid] },
    markings: p.markings.map((m) => (m.type === 'text' ? { ...m, text: ru[m.text] ?? m.text } : m)),
  };
};
let prev;
for (let i = 0; i < count; i++) {
  const seed = firstSeed + i;
  const level = i + 1;
  const p = generateLevel(seed, level, prev);
  const evo = evolveLayout(seed, level, prev);
  // особь, из которой generateLevel собрал план: первая, на которой сложилась расстановка
  const used = evo?.ranked.find((s) => planFromGenome(s, seed, level));
  if (compare) {
    // «до» — лучшая раскладка архетипа уровня в начальной популяции, с той же расстановкой
    const before = evo && planFromGenome(evo.initial, seed, level);
    plans.push(before ? sheetPlan(before, evo.initial, 'ДО') : null);
  }
  plans.push(sheetPlan(p, used, compare ? 'ПОСЛЕ' : ''));
  prev = p.archetype;
}
await vite.close();

const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 1 });
await page.setContent('<body style="margin:0;background:#0d0a14"><canvas id="c"></canvas></body>');
await page.evaluate((plans) => {
  const S = 8; // px на клетку
  const K = S / 16; // px плана → px листа
  const COLS = 4;
  const PW = 44 * S + 16;
  const PH = 26 * S + 46;
  const c = document.getElementById('c');
  c.width = COLS * PW;
  c.height = Math.ceil(plans.length / COLS) * PH;
  const g = c.getContext('2d');
  g.fillStyle = '#0d0a14';
  g.fillRect(0, 0, c.width, c.height);
  plans.forEach((p, n) => {
    if (!p) return;
    const { w, h, solid } = p.arena;
    const ox = (n % COLS) * PW + 8 + ((44 - w) * S) / 2;
    const oy = Math.floor(n / COLS) * PH + 38;
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        g.fillStyle = solid[y * w + x] ? '#3d2a57' : '#2a1b3d';
        g.fillRect(ox + x * S, oy + y * S, S, S);
      }
    for (const m of p.markings) {
      if (m.type === 'hazard') {
        g.fillStyle = 'rgba(255,210,31,0.55)';
        g.fillRect(ox + m.cx * S, oy + m.cy * S, m.w * S, m.h * S);
      } else {
        g.fillStyle = 'rgba(255,210,31,0.8)';
        g.font = '5px sans-serif';
        g.textBaseline = 'top';
        g.fillText(m.text, ox + m.x * S, oy + m.y * S);
      }
    }
    g.fillStyle = '#7dff3a';
    for (const z of p.spawnZones) g.fillRect(ox + z.x * K - 1, oy + z.y * K - 1, 2, 2);
    g.strokeStyle = g.fillStyle = '#ff3ea5';
    g.lineWidth = 1.5;
    for (const k of p.crates) g.strokeRect(ox + k.x * K - 3, oy + k.y * K - 3, 6, 6);
    for (const q of p.pickups) {
      const x = ox + q.x * K;
      const y = oy + q.y * K;
      g.beginPath();
      g.moveTo(x, y - 4);
      g.lineTo(x + 4, y);
      g.lineTo(x, y + 4);
      g.lineTo(x - 4, y);
      g.closePath();
      if (q.kind === 'medkit') g.fill();
      else g.stroke();
    }
    if (p.deal) g.fillRect(ox + p.deal.x * K - 3, oy + p.deal.y * K - 5, 6, 10);
    for (const e of p.exit.cells) g.fillRect(ox + e.cx * S, oy + e.cy * S, S, S);
    g.fillStyle = '#f2e6c8';
    g.beginPath();
    g.arc(ox + p.playerStart.x * K, oy + p.playerStart.y * K, 4, 0, Math.PI * 2);
    g.fill();
    g.font = '12px sans-serif';
    g.textBaseline = 'alphabetic';
    g.fillText(
      `${p.tag ? p.tag + ' · ' : ''}L${p.level} seed ${p.seed} · ${p.twist} · ${w}×${h}${p.deal ? ' · deal' : ''}`,
      (n % COLS) * PW + 8,
      oy - 22,
    );
    g.fillStyle = '#b9a6d9';
    g.font = '10px sans-serif';
    g.fillText(p.stats, (n % COLS) * PW + 8, oy - 8);
  });
}, plans);
mkdirSync(dirname(out), { recursive: true });
await page.locator('#c').screenshot({ path: out });
await browser.close();
console.log(`${out}: ${plans.map((p) => (p ? p.twist : '—')).join(', ')}`);
