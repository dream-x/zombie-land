import { CELL } from '../core/config';
import cityJson from '../data/tuning/city.json';
import { isSolidCell, setSolid } from './collision';
import type { Prop, PropKind, World } from './types';

const cellOf = (v: number): number => Math.floor(v / CELL);

/** Тело места интереса: занимает клетку целиком и делает её стеной, пока цело. null — клетка уже занята */
export function spawnProp(
  world: World,
  kind: PropKind,
  poi: number,
  x: number,
  y: number,
  hp: number,
  guard?: Prop['guard'],
): Prop | null {
  const cx = cellOf(x);
  const cy = cellOf(y);
  if (isSolidCell(world.arena, cx, cy)) return null;
  const prop: Prop = { id: world.nextId++, kind, poi, x: (cx + 0.5) * CELL, y: (cy + 0.5) * CELL, hp, guard };
  world.props.push(prop);
  setSolid(world.arena, cx, cy);
  world.flow.cell = -1;
  return prop;
}

export function propAt(world: World, cx: number, cy: number): Prop | null {
  for (const p of world.props) if (cellOf(p.x) === cx && cellOf(p.y) === cy) return p;
  return null;
}

/** Убирает тело без событий и последствий: клетка снова проходима */
export function removeProp(world: World, prop: Prop): void {
  const i = world.props.indexOf(prop);
  if (i < 0) return;
  world.props.splice(i, 1);
  setSolid(world.arena, cellOf(prop.x), cellOf(prop.y), false);
  world.flow.cell = -1;
}

/** angle — направление удара; fromX, fromY — откуда бьют (для засова ворот) */
export function damageProp(world: World, prop: Prop, dmg: number, angle: number, fromX: number, fromY: number): void {
  if (prop.hp <= 0) return;
  const g = prop.guard;
  const blocked =
    !Number.isFinite(prop.hp) || (g !== undefined && (fromX - prop.x) * g.nx + (fromY - prop.y) * g.ny <= 0);
  world.events.push({ type: 'propHit', id: prop.id, kind: prop.kind, poi: prop.poi, x: prop.x, y: prop.y, angle, blocked });
  if (blocked) return;
  prop.hp -= dmg;
  if (prop.hp > 0) return;
  removeProp(world, prop);
  // бочка шипит и взрывается как граната из ящика: есть время отбежать
  if (prop.kind === 'barrel')
    world.grenades.push({ id: world.nextId++, x: prop.x, y: prop.y, fuse: cityJson.pois.barrels.fuse });
  world.events.push({ type: 'propBroken', id: prop.id, kind: prop.kind, poi: prop.poi, x: prop.x, y: prop.y });
}

/** Новая лужа слизи: растёт за grow с, стоит, за grow с до конца life высыхает */
export function addPuddle(world: World, x: number, y: number, r: number, life: number, mul: number, grow: number): void {
  const zone = { x, y, r: 0, mul };
  world.slowZones.push(zone);
  world.puddles.push({ zone, r, age: 0, life, grow });
}

/** Лужи растут и сохнут; высохшая уходит и из slowZones */
export function updatePuddles(world: World, dt: number): void {
  const ps = world.puddles;
  for (let i = ps.length - 1; i >= 0; i--) {
    const q = ps[i];
    q.age += dt;
    q.zone.r = q.r * Math.max(0, Math.min(1, q.age / q.grow, (q.life - q.age) / q.grow));
    if (q.age < q.life) continue;
    world.slowZones.splice(world.slowZones.indexOf(q.zone), 1);
    ps.splice(i, 1);
  }
}

/** Множитель скорости в точке: самая вязкая из луж, накрывающих её */
export function slowAt(world: World, x: number, y: number): number {
  let mul = 1;
  const zs = world.slowZones;
  for (let i = 0; i < zs.length; i++) {
    const z = zs[i];
    const dx = x - z.x;
    const dy = z.y - y;
    if (dx * dx + dy * dy <= z.r * z.r && z.mul < mul) mul = z.mul;
  }
  return mul;
}
