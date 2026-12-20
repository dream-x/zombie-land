import { CELL } from '../core/config';
import { logEvent } from '../core/metrics';
import { bfs, tracePath } from '../systems/cityGen/paths';
import { doorSpot, setDoor, type CityRun, type CityStage } from '../systems/cityRun';
import { isSolidAt, type Input } from '../systems/world';

/** Команды тестовой сцены и бота привязаны к одному городу. */
export class CityDebug {
  private readonly run: CityRun;
  private readonly stage: CityStage;
  private readonly resetCamera: (x: number, y: number) => void;
  /** отладочный бот для кадров: идёт к точке в обход стен; aim — куда целиться и бить */
  private bot: { x: number; y: number; aim: { x: number; y: number } | null } | null = null;

  constructor(run: CityRun, stage: CityStage, resetCamera: (x: number, y: number) => void) {
    this.run = run;
    this.stage = stage;
    this.resetCamera = resetCamera;
  }

  // бот: bot(x, y) — идти к точке; bot(x, y, ax, ay) — идти и бить в сторону (ax, ay); bot(null) — отпустить
  setBot(x: number | null, y = 0, ax?: number, ay?: number): void {
    this.bot = x === null ? null : { x, y, aim: ax === undefined || ay === undefined ? null : { x: ax, y: ay } };
  }
  // подойти вплотную к телу в точке (x, y) и бить по нему
  botHit(x: number, y: number): void {
    const { arena } = this.stage.plan;
    const p = this.stage.world.player;
    let best: { x: number; y: number } | null = null;
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      const q = { x: x + dx * CELL, y: y + dy * CELL };
      if (isSolidAt(arena, q.x, q.y)) continue;
      if (!best || Math.hypot(q.x - p.x, q.y - p.y) < Math.hypot(best.x - p.x, best.y - p.y)) best = q;
    }
    if (best) this.bot = { x: best.x, y: best.y, aim: { x, y } };
  }

  giveKey(): void {
    if (this.run.hasKey) return;
    this.run.hasKey = this.run.doorOpen = true;
    setDoor(this.stage.world, this.stage.plan, true);
  }

  fullAmmo(): void {
    const p = this.stage.world.player;
    p.ammo.shells = this.stage.world.tuning.weapons.shotgun.maxAmmo;
    p.ammo.uzi = this.stage.world.tuning.weapons.uzi.maxAmmo;
    p.weapon = 'shotgun';
  }

  /** Следующая часть цели: ключ, несобранная половинка, носитель (или его ключ), невключённый рубильник */
  goalSpot(): { x: number; y: number } {
    const { plan, world } = this.stage;
    const g = this.run.goal;
    if (g.kind === 'carrier') return g.drop ?? world.zombies.find((z) => z.id === g.carrier) ?? plan.parts[0];
    return plan.parts.find((_, i) => !g.done[i]) ?? plan.key;
  }

  /** Игрок переносится к цели: в трёх клетках от следующей части цели, перед дверью или за порог зала */
  jump(to: 'goal' | 'door' | 'hall'): void {
    const { plan, world } = this.stage;
    const { arena } = plan;
    let spot: { x: number; y: number };
    if (to === 'goal') {
      const at = this.goalSpot();
      const cell = (x: number, y: number): number => Math.floor(y / CELL) * arena.w + Math.floor(x / CELL);
      // рубильник — тело: путь считается по клеткам без тел мест интереса и ящиков, от старта
      const dist = bfs(arena.solid, arena.w, [cell(plan.playerStart.x, plan.playerStart.y)]);
      let from = cell(at.x, at.y);
      if (dist[from] < 0) from = [from + 1, from - 1, from + arena.w, from - arena.w].find((n) => dist[n] >= 0) ?? from;
      const c = tracePath(dist, arena.w, from, 3).pop()!;
      spot = { x: ((c % arena.w) + 0.5) * CELL, y: (Math.floor(c / arena.w) + 0.5) * CELL };
    } else {
      spot = doorSpot(plan, to === 'door' ? 3 : -3);
      if (isSolidAt(arena, spot.x, spot.y)) spot = doorSpot(plan, to === 'door' ? 1 : -2);
    }
    world.player.x = spot.x;
    world.player.y = spot.y;
    world.zombies.length = 0;
    this.resetCamera(spot.x, spot.y);
  }

  /** Игрок переносится к месту интереса вида kind (null — к первому); false — в этом городе такого нет */
  jumpToPoi(kind: string | null): boolean {
    const { plan, world } = this.stage;
    const poi = plan.pois.find((p) => kind === null || p.kind === kind);
    logEvent(`poi:jump:${poi ? poi.kind : 'none'}`);
    if (!poi) return false;
    world.player.x = poi.approach.x;
    world.player.y = poi.approach.y;
    world.zombies.length = 0;
    this.resetCamera(poi.approach.x, poi.approach.y);
    return true;
  }

  /** Ввод бота поверх ввода игрока: шаг по кратчайшему пути к точке, прицел и огонь — если задан aim */
  driveBot(input: Input): void {
    const b = this.bot;
    if (!b) return;
    const { arena } = this.stage.plan;
    const p = this.stage.world.player;
    const cell = (x: number, y: number): number => Math.floor(y / CELL) * arena.w + Math.floor(x / CELL);
    const dist = bfs(arena.solid, arena.w, [cell(b.x, b.y)]);
    const here = cell(p.x, p.y);
    let tx = b.x;
    let ty = b.y;
    if (dist[here] > 0) {
      const next = tracePath(dist, arena.w, here, 2).pop()!;
      tx = ((next % arena.w) + 0.5) * CELL;
      ty = (Math.floor(next / arena.w) + 0.5) * CELL;
    }
    const d = Math.hypot(tx - p.x, ty - p.y);
    input.moveX = d > 2 ? (tx - p.x) / d : 0;
    input.moveY = d > 2 ? (ty - p.y) / d : 0;
    if (b.aim) {
      input.aimX = b.aim.x;
      input.aimY = b.aim.y;
      input.fire = true;
    }
  }

  /** Свободная клетка, ближайшая к середине квартала */
  jumpToDistrict(i: number): void {
    const { plan, world } = this.stage;
    const d = plan.districts[Math.max(0, Math.min(plan.districts.length - 1, Math.floor(i)))];
    const mx = (d.rect.cx + d.rect.w / 2) * CELL;
    const my = (d.rect.cy + d.rect.h / 2) * CELL;
    let best = Infinity;
    for (let cy = d.rect.cy; cy < d.rect.cy + d.rect.h; cy++)
      for (let cx = d.rect.cx; cx < d.rect.cx + d.rect.w; cx++) {
        const x = (cx + 0.5) * CELL;
        const y = (cy + 0.5) * CELL;
        const dist = Math.hypot(x - mx, y - my);
        if (dist >= best || isSolidAt(plan.arena, x, y)) continue;
        best = dist;
        world.player.x = x;
        world.player.y = y;
      }
    world.zombies.length = 0;
    this.resetCamera(world.player.x, world.player.y);
  }
}
