// Лист городов: node tools/city-sheet.mjs [--count 6] [--seed 1] [--level 0] [--scale 5] [--cols 3] [--out путь.png]
// --level 0 — уровни 1..count по порядку, иначе все города этого уровня. Один город крупно: --count 1 --scale 9.
// Белый — старт, жёлтый ромб — ключ, красное — дверь и зал босса, линия — кратчайший путь старт → ключ → дверь,
// стрелки — указатели (жёлтые к ключу, красные к двери), зелёные точки — спавн, розовое — ящики, находки, автоматы.
// Места интереса — кружок со значком и подписью вида: голубой — меняет маршрут, оранжевый — риск за награду,
// сиреневый — меняет правила боя; рамка — зона места, квадратики — его тела.
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const arg = (name, def) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : def;
};
const count = Number(arg('count', 6));
const firstSeed = Number(arg('seed', 1));
const fixedLevel = Number(arg('level', 0));
const scale = Number(arg('scale', 5));
const cols = Number(arg('cols', 3));
const out = arg('out', '.studioigor/captures/city/sheet.png');

const vite = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });
const { generateCity } = await vite.ssrLoadModule('/src/systems/cityGen.ts');
const { bfs, tracePath } = await vite.ssrLoadModule('/src/systems/cityGen/paths.ts');

const plans = [];
for (let i = 0; i < count; i++) {
  const p = generateCity(firstSeed + i, fixedLevel || i + 1);
  const { w, solid } = p.arena;
  const cell = (q) => Math.floor(q.y / 16) * w + Math.floor(q.x / 16);
  const d = p.bossDoor.cells;
  const mid = d[d.length >> 1];
  // клетка улицы перед дверью: свободный сосед средней клетки двери вне зала
  const b = p.bossArena;
  const inHall = (n) =>
    n % w >= b.cx && n % w < b.cx + b.w && Math.floor(n / w) >= b.cy && Math.floor(n / w) < b.cy + b.h;
  const at = mid.cy * w + mid.cx;
  const front = [at - 1, at + 1, at - w, at + w].find((n) => !solid[n] && !inHall(n));
  const toKey = tracePath(bfs(solid, w, [cell(p.key)]), w, cell(p.playerStart));
  const toDoor = tracePath(bfs(solid, w, [front]), w, cell(p.key));
  plans.push({ ...p, arena: { ...p.arena, solid: [...solid] }, toKey, toDoor });
}
await vite.close();

const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 1 });
await page.setContent('<body style="margin:0;background:#0d0a14"><canvas id="c"></canvas></body>');
await page.evaluate(
  ({ plans, S, COLS }) => {
    const K = S / 16; // px плана → px листа
    const PW = Math.max(...plans.map((p) => p.arena.w)) * S + 16;
    const PH = Math.max(...plans.map((p) => p.arena.h)) * S + 44;
    const TINT = {
      blocks: '#4a6fd6',
      ruins: '#b0603a',
      factory: '#8f8f8f',
      yard: '#a04fd0',
      market: '#d0b030',
      park: '#3fae5a',
    };
    const c = document.getElementById('c');
    c.width = Math.min(COLS, plans.length) * PW;
    c.height = Math.ceil(plans.length / COLS) * PH;
    const g = c.getContext('2d');
    g.fillStyle = '#0d0a14';
    g.fillRect(0, 0, c.width, c.height);
    plans.forEach((p, n) => {
      const { w, h, solid } = p.arena;
      const ox = (n % COLS) * PW + 8;
      const oy = Math.floor(n / COLS) * PH + 36;
      const cellXY = (i) => [ox + ((i % w) + 0.5) * S, oy + (Math.floor(i / w) + 0.5) * S];
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          g.fillStyle = solid[y * w + x] ? '#6a4d96' : '#1d1230';
          g.fillRect(ox + x * S, oy + y * S, S, S);
        }
      for (const d of p.districts) {
        g.fillStyle = TINT[d.kind];
        g.globalAlpha = 0.22;
        g.fillRect(ox + d.rect.cx * S, oy + d.rect.cy * S, d.rect.w * S, d.rect.h * S);
        g.globalAlpha = 1;
      }
      const b = p.bossArena;
      g.fillStyle = 'rgba(224,43,43,0.3)';
      g.fillRect(ox + b.cx * S, oy + b.cy * S, b.w * S, b.h * S);
      g.fillStyle = 'rgba(255,210,31,0.5)';
      for (const m of p.markings) {
        if (m.type === 'hazard') g.fillRect(ox + m.cx * S, oy + m.cy * S, m.w * S, m.h * S);
        else if (m.angle) g.fillRect(ox + (m.x - 0.75) * S, oy + m.y * S, S, 9 * S * 0.6);
        else g.fillRect(ox + m.x * S, oy + (m.y - 0.25) * S, 9 * S * 0.6, S);
      }
      g.fillStyle = '#7dff3a';
      for (const z of p.spawnZones) g.fillRect(ox + z.x * K - 1, oy + z.y * K - 1, 2, 2);
      // путь: к ключу белым, от ключа к двери красным
      g.lineWidth = Math.max(1.5, S / 3);
      for (const [path, color] of [
        [p.toKey, 'rgba(242,230,200,0.9)'],
        [p.toDoor, 'rgba(255,90,90,0.9)'],
      ]) {
        g.strokeStyle = color;
        g.beginPath();
        path.forEach((i, k) => (k ? g.lineTo(...cellXY(i)) : g.moveTo(...cellXY(i))));
        g.stroke();
      }
      for (const s of p.signs) {
        const x = ox + s.x * K;
        const y = oy + s.y * K;
        const L = S * 1.6;
        g.strokeStyle = g.fillStyle = s.target === 'key' ? '#ffd21f' : '#ff5a5a';
        g.lineWidth = Math.max(1, S / 4);
        g.save();
        g.translate(x, y);
        g.rotate(s.angle);
        g.beginPath();
        g.moveTo(-L, 0);
        g.lineTo(L, 0);
        g.stroke();
        g.beginPath();
        g.moveTo(L + S * 0.6, 0);
        g.lineTo(L - S * 0.6, -S * 0.7);
        g.lineTo(L - S * 0.6, S * 0.7);
        g.fill();
        g.restore();
      }
      g.strokeStyle = g.fillStyle = '#ff3ea5';
      g.lineWidth = 1.5;
      const r = Math.max(2, S * 0.5);
      for (const k of p.crates) g.strokeRect(ox + k.x * K - r, oy + k.y * K - r, 2 * r, 2 * r);
      for (const q of p.pickups) {
        const x = ox + q.x * K;
        const y = oy + q.y * K;
        g.beginPath();
        g.moveTo(x, y - r);
        g.lineTo(x + r, y);
        g.lineTo(x, y + r);
        g.lineTo(x - r, y);
        g.closePath();
        if (q.kind === 'medkit') g.fill();
        else g.stroke();
      }
      for (const d of p.deals) g.fillRect(ox + d.x * K - r, oy + d.y * K - 1.6 * r, 2 * r, 3.2 * r);
      g.fillStyle = '#ff2020';
      for (const e of p.bossDoor.cells) g.fillRect(ox + e.cx * S, oy + e.cy * S, S, S);
      // места интереса: зона, тела, значок и вид
      const POI = {
        shortcut: ['#38d6ff', 'G'],
        mines: ['#38d6ff', 'M'],
        ambush: ['#38d6ff', 'A'],
        siren: ['#38d6ff', 'S'],
        vault: ['#ff9a2e', 'V'],
        nest: ['#ff9a2e', 'N'],
        roulette: ['#ff9a2e', 'R'],
        courier: ['#ff9a2e', 'C'],
        warden: ['#ff9a2e', 'W'],
        slime: ['#c58cff', '~'],
        dark: ['#c58cff', 'D'],
        barrels: ['#c58cff', 'B'],
      };
      for (const q of p.pois) {
        const [color, icon] = POI[q.kind];
        const x = ox + q.x * K;
        const y = oy + q.y * K;
        g.strokeStyle = g.fillStyle = color;
        g.lineWidth = 1.5;
        g.setLineDash([4, 3]);
        g.strokeRect(ox + q.rect.cx * S, oy + q.rect.cy * S, q.rect.w * S, q.rect.h * S);
        g.setLineDash([]);
        for (const c of q.cells) g.fillRect(ox + c.cx * S, oy + c.cy * S, S, S);
        for (const b of q.data.blobs ?? []) {
          g.globalAlpha = 0.35;
          g.fillStyle = '#7dff3a';
          g.beginPath();
          g.arc(ox + b.x * K, oy + b.y * K, b.r * K, 0, Math.PI * 2);
          g.fill();
          g.globalAlpha = 1;
        }
        g.fillStyle = '#ff2020';
        if (q.kind === 'mines') for (const m of q.data.spots) g.fillRect(ox + m.x * K - 1.5, oy + m.y * K - 1.5, 3, 3);
        const R2 = S * 1.7;
        g.fillStyle = color;
        g.strokeStyle = '#000';
        g.beginPath();
        g.arc(x, y, R2, 0, Math.PI * 2);
        g.fill();
        g.stroke();
        g.fillStyle = '#000';
        g.font = `bold ${Math.max(9, S * 2.4)}px sans-serif`;
        g.textBaseline = 'middle';
        g.textAlign = 'center';
        g.fillText(icon, x, y + 1);
        g.textAlign = 'left';
        g.font = `bold ${Math.max(9, S * 1.9)}px sans-serif`;
        g.fillStyle = '#000';
        g.fillText(q.kind, x + R2 + 3, y + 1);
        g.fillStyle = color;
        g.fillText(q.kind, x + R2 + 2, y);
        g.textBaseline = 'top';
      }
      // ключ и старт — крупно
      const kx = ox + p.key.x * K;
      const ky = oy + p.key.y * K;
      const R = S * 1.6;
      g.fillStyle = '#ffd21f';
      g.strokeStyle = '#000';
      g.beginPath();
      g.moveTo(kx, ky - R);
      g.lineTo(kx + R, ky);
      g.lineTo(kx, ky + R);
      g.lineTo(kx - R, ky);
      g.closePath();
      g.fill();
      g.stroke();
      g.fillStyle = '#ffffff';
      g.beginPath();
      g.arc(ox + p.playerStart.x * K, oy + p.playerStart.y * K, S * 1.3, 0, Math.PI * 2);
      g.fill();
      g.stroke();
      g.font = `bold ${Math.max(10, S * 2.2)}px sans-serif`;
      g.textBaseline = 'top';
      for (const d of p.districts) {
        g.fillStyle = '#000';
        g.fillText(d.kind, ox + d.rect.cx * S + 4, oy + d.rect.cy * S + 4);
        g.fillStyle = '#fff';
        g.fillText(d.kind, ox + d.rect.cx * S + 3, oy + d.rect.cy * S + 3);
      }
      g.fillStyle = '#fff';
      g.fillText('BOSS', ox + b.cx * S + 3, oy + b.cy * S + 3);
      const k = p.kindCounts;
      g.fillStyle = '#f2e6c8';
      g.font = '13px sans-serif';
      g.textBaseline = 'alphabetic';
      g.fillText(
        `L${p.level} seed ${p.seed} · ${w}×${h} · start→key ${k.pathStartKey} · key→door ${k.pathKeyDoor} (min ${Math.ceil(0.4 * (w + h))})`,
        ox,
        oy - 20,
      );
      g.fillStyle = '#b9a6d9';
      g.font = '11px sans-serif';
      g.fillText(
        `houses ${k.houses} open / ${k.solidHouses} solid · barricades ${k.barricades} · sealed ${k.sealed} · signs ${k.signs} · spawn ${k.spawnZones} · crates ${p.crates.length} · deals ${p.deals.length} · pickups ${p.pickups.length} · pois ${p.pois.length} · try ${k.attempts}`,
        ox,
        oy - 6,
      );
    });
  },
  { plans, S: scale, COLS: cols },
);
mkdirSync(dirname(out), { recursive: true });
await page.locator('#c').screenshot({ path: out });
await browser.close();
console.log(
  `${out}:\n${plans.map((p) => `L${p.level}/s${p.seed} ${p.arena.w}×${p.arena.h} ${p.districts.map((d) => d.kind).join('+')} · ${p.pois.map((q) => q.kind).join(' ')}`).join('\n')}`,
);
