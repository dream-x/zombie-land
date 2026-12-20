import type * as Phaser from 'phaser';
import { CELL } from '../core/config';
import { bfs, tracePath } from '../systems/cityGen/paths';
import { rayWall } from '../systems/collision';
import type { World } from '../systems/world';

// Глаза для браузерного бота tools/play-bot.mjs: снимок мира и путь по клеткам, только чтение.
// Играет бот настоящими клавишами и мышью; здесь ничего не меняется. Включается ?bot=1 (и в тестовых сценах).

const r1 = (v: number): number => Math.round(v * 10) / 10;
/** радиус куска карты вокруг игрока, клеток */
const WALL_R = 8;

/** Стены вокруг игрока: строка '0'/'1' по рядам, (cx, cy) — левая верхняя клетка, n — сторона квадрата */
function wallPatch(w: World, r: number): { cx: number; cy: number; n: number; bits: string } {
  const { arena } = w;
  const cx = Math.floor(w.player.x / CELL) - r;
  const cy = Math.floor(w.player.y / CELL) - r;
  const n = r * 2 + 1;
  let bits = '';
  for (let y = cy; y < cy + n; y++)
    for (let x = cx; x < cx + n; x++)
      bits += x < 0 || y < 0 || x >= arena.w || y >= arena.h || arena.solid[y * arena.w + x] ? '1' : '0';
  return { cx, cy, n, bits };
}

/** Что видно вокруг игрока: тела в радиусе near px; los — между игроком и телом нет стены */
export function peekWorld(scene: Phaser.Scene, w: World, near = 380): Record<string, unknown> {
  const p = w.player;
  const close = (o: { x: number; y: number }): boolean => (o.x - p.x) ** 2 + (o.y - p.y) ** 2 <= near * near;
  const los = (o: { x: number; y: number }): boolean => rayWall(w.arena, p.x, p.y, o.x, o.y) >= 1;
  const cam = scene.cameras.main;
  const rect = scene.game.canvas.getBoundingClientRect();
  return {
    time: r1(w.time),
    player: {
      x: r1(p.x),
      y: r1(p.y),
      r: p.r,
      hp: r1(p.hp),
      maxHp: p.maxHp,
      weapon: p.weapon,
      shells: p.ammo.shells,
      uzi: p.ammo.uzi,
      stamina: r1(p.stamina),
      alive: p.alive,
      swing: p.swing,
      cooldown: r1(p.cooldown),
    },
    zombies: w.zombies.filter(close).map((z) => ({
      id: z.id,
      kind: z.kind,
      x: r1(z.x),
      y: r1(z.y),
      r: z.r,
      hp: r1(z.hp),
      state: z.state,
      flee: !!z.flee,
      los: los(z),
    })),
    bosses: w.bosses.map((b) => ({
      id: b.id,
      chassis: b.spec.chassis,
      x: r1(b.x),
      y: r1(b.y),
      r: b.r,
      hp: Math.round(b.hp),
      maxHp: b.maxHp,
      state: b.state,
      attack: b.attack,
      zone: b.zone,
      mini: b.mini,
      los: los(b),
    })),
    shots: [...w.bossShots, ...w.spits].filter(close).map((s) => ({ x: r1(s.x), y: r1(s.y), vx: r1(s.vx), vy: r1(s.vy) })),
    mines: w.bossMines.map((m) => ({ x: r1(m.x), y: r1(m.y), r: m.r, fuse: r1(m.fuse) })),
    grenades: w.grenades.filter(close).map((g) => ({ x: r1(g.x), y: r1(g.y), fuse: r1(g.fuse) })),
    pickups: w.pickups.filter(close).map((q) => ({ kind: q.kind, x: q.x, y: q.y })),
    crates: w.crates.filter(close).map((c) => ({ x: c.x, y: c.y })),
    props: w.props.filter(close).map((q) => ({ kind: q.kind, x: q.x, y: q.y, on: !!q.on })),
    blast: w.tuning.crates.blastRadius,
    walls: wallPatch(w, WALL_R),
    // мир → окно: x_окна = left + (x - wx) * k
    cam: { wx: cam.worldView.x, wy: cam.worldView.y, k: (cam.zoom * rect.width) / scene.scale.width, left: rect.left, top: rect.top },
  };
}

/**
 * Кратчайший путь от игрока к точке (tx, ty) по клеткам; ящики считаются проходимыми — их можно разбить.
 * Цель в теле (рубильник) — путь к соседней клетке. null — не дойти.
 * path — первые steps клеток пути (центры), cells — длина всего пути, crate — первый ящик на этих клетках.
 */
export function routeTo(
  w: World,
  tx: number,
  ty: number,
  steps = 4,
): { path: { x: number; y: number }[]; cells: number; crate: { x: number; y: number } | null } | null {
  const { arena } = w;
  const solid = arena.solid.slice();
  const cellOf = (x: number, y: number): number => Math.floor(y / CELL) * arena.w + Math.floor(x / CELL);
  for (const c of w.crates) solid[cellOf(c.x, c.y)] = 0;
  const to = cellOf(tx, ty);
  const src = solid[to] ? [to + 1, to - 1, to + arena.w, to - arena.w].filter((n) => !solid[n]) : [to];
  const dist = bfs(solid, arena.w, src);
  const from = cellOf(w.player.x, w.player.y);
  if (dist[from] < 0) return null;
  const cells = tracePath(dist, arena.w, from, steps).slice(1);
  const center = (c: number): { x: number; y: number } => ({
    x: ((c % arena.w) + 0.5) * CELL,
    y: (Math.floor(c / arena.w) + 0.5) * CELL,
  });
  const crateCell = cells.find((c) => arena.solid[c]);
  return { path: cells.map(center), cells: dist[from], crate: crateCell === undefined ? null : center(crateCell) };
}
