import { half } from './art';
import * as Phaser from 'phaser';
import { CELL, COLOR } from '../core/config';
import type { CityPlan } from '../systems/cityGen';
import type { CityPois, PoiState } from '../systems/cityPois';
import type { PropKind, World } from '../systems/world';
import { Sparks } from './fx';
import { C, Px } from './sprites';

const ADD = Phaser.BlendModes.ADD;
type Img = Phaser.GameObjects.Image;

// ------------------------------------------------------------------ спрайты

function barrel(): Px {
  const p = new Px(16, 16);
  p.ellipse(7.5, 7.5, 6.5, 6.5, C.red);
  p.ellipse(7.5, 7.5, 4.5, 4.5, '#a81d1d');
  p.rect(2, 7, 12, 2, C.yellow);
  // знак «огнеопасно»: чёрный язык пламени
  for (const [x, y] of [
    [7, 4],
    [7, 5],
    [8, 5],
    [6, 6],
    [7, 6],
    [8, 6],
    [7, 9],
    [8, 9],
    [6, 10],
    [7, 10],
    [8, 10],
    [9, 10],
    [7, 11],
    [8, 11],
  ])
    p.set(x, y, C.K);
  p.outline(C.K);
  return p;
}

function nest(): Px {
  const p = new Px(22, 22);
  p.ellipse(10.5, 11, 9, 8, C.greenDark);
  p.ellipse(7, 8, 4.5, 4, C.greenMid);
  p.ellipse(14, 9, 4, 3.5, C.greenMid);
  p.ellipse(10, 14, 5, 3.5, C.greenMid);
  p.ellipse(7, 7, 2, 2, C.green);
  p.ellipse(14, 8, 1.6, 1.6, C.green);
  p.ellipse(10, 14, 2.2, 1.6, C.green);
  // норы, из которых лезут
  p.ellipse(10.5, 10.5, 2, 1.6, C.K);
  p.rect(4, 12, 2, 2, C.K);
  p.rect(15, 13, 2, 2, C.K);
  p.outline(C.K);
  return p;
}

function fuse(): Px {
  const p = new Px(16, 16);
  p.rect(2, 2, 12, 12, C.yellow);
  p.rect(3, 3, 10, 10, '#c9a316');
  p.rect(3, 3, 10, 2, C.yellow);
  // молния
  for (const [x, y] of [
    [9, 4],
    [8, 5],
    [7, 6],
    [6, 7],
    [7, 7],
    [8, 7],
    [9, 7],
    [8, 8],
    [7, 9],
    [6, 10],
    [5, 11],
  ])
    p.set(x, y, C.K);
  p.rect(11, 10, 2, 2, C.red);
  p.outline(C.K);
  return p;
}

function cage(): Px {
  const p = new Px(16, 16);
  for (let x = 1; x < 16; x += 4) p.rect(x, 0, 2, 16, C.metal);
  p.rect(0, 0, 16, 2, C.metal);
  p.rect(0, 14, 16, 2, C.metal);
  for (let x = 1; x < 16; x += 4) p.rect(x, 2, 1, 12, C.paper);
  return p;
}

function gate(): Px {
  const p = new Px(16, 16);
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) p.set(x, y, (x + y) % 8 < 4 ? C.yellow : C.K);
  p.rect(0, 0, 16, 2, C.metal);
  p.rect(0, 14, 16, 2, C.metal);
  p.rect(0, 0, 1, 16, C.K);
  p.rect(15, 0, 1, 16, C.K);
  return p;
}

/** засов: видно, с какой стороны ворота открываются */
function latch(): Px {
  const p = new Px(12, 7);
  p.rect(0, 2, 12, 3, C.paper);
  p.rect(8, 0, 3, 7, C.metal);
  p.rect(1, 3, 6, 1, C.paperDark);
  p.outline(C.K);
  return p;
}

function slot(): Px {
  const p = new Px(16, 22);
  p.rect(1, 1, 12, 20, C.paper);
  p.rect(1, 1, 12, 4, C.red);
  p.rect(2, 7, 10, 6, C.K);
  // три окна барабана
  for (const x of [3, 6, 9]) {
    p.rect(x, 8, 2, 4, C.yellow);
    p.set(x, 8, C.red);
    p.set(x + 1, 11, C.red);
  }
  p.rect(3, 15, 8, 2, C.paperDark);
  p.rect(5, 18, 4, 2, C.K);
  // рычаг
  p.rect(14, 6, 1, 8, C.metal);
  p.rect(13, 4, 3, 3, C.red);
  p.outline(C.pink);
  return p;
}

function sirenBox(): Px {
  const p = new Px(16, 16);
  p.rect(2, 5, 12, 9, C.metal);
  p.rect(3, 6, 10, 7, '#5e5873');
  p.rect(4, 8, 8, 1, C.K);
  p.rect(4, 10, 8, 1, C.K);
  p.ellipse(7.5, 4, 3.5, 3, C.red);
  p.set(6, 3, C.paper);
  p.outline(C.K);
  return p;
}

/** рубильник цели «три рубильника»: щиток, рычаг вниз и красная лампа; включён — рычаг вверх, лампа зелёная */
function breaker(on: boolean): Px {
  const p = new Px(16, 16);
  p.rect(2, 1, 12, 14, C.metal);
  p.rect(3, 2, 10, 12, '#5e5873');
  for (let x = 3; x < 13; x++) p.set(x, 13, x % 4 < 2 ? C.yellow : C.K);
  p.rect(7, 4, 2, 8, C.K);
  p.rect(5, on ? 3 : 9, 6, 2, on ? C.green : C.pink);
  p.rect(11, 3, 2, 2, on ? C.green : C.red);
  p.outline(C.K);
  return p;
}

function mine(): Px {
  const p = new Px(9, 9);
  p.ellipse(4, 4, 3.4, 3.4, '#4a3a5e');
  p.ellipse(4, 4, 1.6, 1.6, C.red);
  for (const [x, y] of [
    [4, 0],
    [0, 4],
    [8, 4],
    [4, 8],
  ])
    p.set(x, y, C.metal);
  p.outline(C.K);
  return p;
}

function lantern(): Px {
  const p = new Px(10, 14);
  p.rect(3, 0, 4, 2, C.pinkDark);
  p.rect(1, 2, 8, 2, C.pink);
  p.rect(2, 4, 6, 6, C.paper);
  p.rect(4, 5, 2, 4, C.yellow);
  p.rect(1, 10, 8, 2, C.pink);
  p.outline(C.K);
  return p;
}

/** посылка на спине курьера: розовая — её можно забрать */
function parcel(): Px {
  const p = new Px(9, 9);
  p.rect(1, 1, 7, 7, C.pink);
  p.rect(4, 1, 1, 7, C.paper);
  p.rect(1, 4, 7, 1, C.paper);
  p.outline(C.K);
  return p;
}

/** фуражка вахтёра, вид сверху: козырёк вперёд (вправо) */
function cap(): Px {
  const p = new Px(12, 12);
  p.ellipse(5, 5.5, 4.5, 4.5, C.paper);
  p.ellipse(5, 5.5, 3, 3, C.paperDark);
  p.rect(8, 3, 3, 6, C.K);
  p.rect(4, 5, 2, 2, C.red);
  p.outline(C.K);
  return p;
}

function skull(): Px {
  const p = new Px(9, 10);
  p.ellipse(4, 3.5, 4, 3.5, C.red);
  p.rect(2, 6, 5, 3, C.red);
  for (const [x, y] of [
    [2, 3],
    [2, 4],
    [6, 3],
    [6, 4],
    [4, 5],
    [3, 8],
    [5, 8],
  ])
    p.set(x, y, null);
  return p;
}

const PROP_TEX: Record<PropKind, string> = {
  barrel: 'prop-barrel',
  nest: 'prop-nest',
  fuse: 'prop-fuse',
  cage: 'prop-cage',
  gate: 'prop-gate',
  slot: 'prop-slot',
  siren: 'prop-siren',
  switch: 'prop-switch',
};
const DEBRIS: Record<PropKind, number> = {
  barrel: COLOR.red,
  nest: COLOR.zombie,
  fuse: COLOR.yellow,
  cage: COLOR.paper,
  gate: COLOR.yellow,
  slot: COLOR.paper,
  siren: COLOR.red,
  switch: COLOR.yellow,
};

interface PropImg {
  img: Img;
  halo: Img | null;
  shake: number;
  angle: number;
  seen: boolean;
}

/** Вид мест интереса: тела, лужи, мины, провода, темнота. Читает план и состояние мест, ничего не решает. */
export class PoiView {
  private readonly scene: Phaser.Scene;
  private readonly sparks: Sparks;
  private statics: Phaser.GameObjects.GameObject[] = [];
  private texKeys: string[] = [];
  private readonly props = new Map<number, PropImg>();
  /** по местам: спрайты, которые прячутся по состоянию */
  private mines: Img[][] = [];
  private lamps: { img: Img; halo: Img }[][] = [];
  private shutters: Img[][] = [];
  private wires: Phaser.GameObjects.GameObject[][] = [];
  private previews: Img[][] = [];
  private latches: Img[][] = [];
  private readonly riders = new Map<number, { img: Img; halo: Img | null }>();
  private readonly gloom: Img;
  private readonly alarm: Phaser.GameObjects.Rectangle;
  private readonly eyes: Img[] = [];
  private gloomAlpha = 0;
  private builds = 0;
  private time = 0;

  constructor(scene: Phaser.Scene) {
    this.scene = scene;
    barrel().toTexture(scene, 'prop-barrel');
    nest().toTexture(scene, 'prop-nest');
    fuse().toTexture(scene, 'prop-fuse');
    cage().toTexture(scene, 'prop-cage');
    gate().toTexture(scene, 'prop-gate');
    slot().toTexture(scene, 'prop-slot');
    sirenBox().toTexture(scene, 'prop-siren');
    breaker(false).toTexture(scene, 'prop-switch');
    breaker(true).toTexture(scene, 'prop-switch-on');
    mine().toTexture(scene, 'poi-mine');
    lantern().toTexture(scene, 'poi-lantern');
    parcel().toTexture(scene, 'poi-parcel');
    cap().toTexture(scene, 'poi-cap');
    latch().toTexture(scene, 'poi-latch');
    skull().toTexture(scene, 'poi-skull');
    if (!scene.textures.exists('poi-gloom')) {
      // темнота квартала без света: дыра вокруг игрока, дальше — почти чёрное
      const w = 900;
      const h = 600;
      const tex = scene.textures.createCanvas('poi-gloom', w, h)!;
      const g = tex.getContext();
      const grad = g.createRadialGradient(w / 2, h / 2, 26, w / 2, h / 2, 62);
      grad.addColorStop(0, 'rgba(13,10,20,0)');
      grad.addColorStop(1, 'rgba(13,10,20,0.97)');
      g.fillStyle = grad;
      g.fillRect(0, 0, w, h);
      tex.refresh();
    }
    this.sparks = new Sparks(scene, 60, 14);
    this.gloom = scene.add.image(0, 0, 'poi-gloom').setDepth(40).setAlpha(0);
    this.alarm = scene.add.rectangle(0, 0, 900, 600, COLOR.red).setDepth(45).setAlpha(0).setBlendMode(ADD);
  }

  /** Статичная часть мест города: рисуется один раз */
  build(plan: CityPlan): void {
    this.clear();
    const scene = this.scene;
    const keep = <T extends Phaser.GameObjects.GameObject>(o: T): T => {
      this.statics.push(o);
      return o;
    };
    const id = this.builds++;
    for (const poi of plan.pois) {
      const d = poi.data;
      const mines: Img[] = [];
      const lamps: { img: Img; halo: Img }[] = [];
      const shutters: Img[] = [];
      const wires: Phaser.GameObjects.GameObject[] = [];
      const previews: Img[] = [];
      const latches: Img[] = [];
      const r = poi.rect;
      switch (poi.kind) {
        case 'slime': {
          // лужа — одна текстура: круги сливаются, по стенам слизь не течёт
          const pad = 2;
          const x0 = r.cx * CELL;
          const y0 = r.cy * CELL;
          const key = `poi-slime-${id}-${poi.id}`;
          const tex = scene.textures.createCanvas(key, r.w * CELL, r.h * CELL)!;
          const g = tex.getContext();
          const inside = (x: number, y: number, grow: number): boolean =>
            d.blobs!.some((b) => (x - b.x) ** 2 + (y - b.y) ** 2 <= (b.r + grow) ** 2) &&
            !plan.arena.solid[Math.floor(y / CELL) * plan.arena.w + Math.floor(x / CELL)];
          for (let y = 0; y < r.h * CELL; y += pad)
            for (let x = 0; x < r.w * CELL; x += pad) {
              const wx = x0 + x + 1;
              const wy = y0 + y + 1;
              if (!inside(wx, wy, 0)) continue;
              const edge = !inside(wx, wy, -3);
              const bubble = (Math.floor(wx / 2) * 7 + Math.floor(wy / 2) * 13) % 37 === 0;
              g.fillStyle = edge ? C.greenDark : bubble ? C.green : C.greenMid;
              g.fillRect(x, y, pad, pad);
            }
          tex.refresh();
          this.texKeys.push(key);
          keep(scene.add.image(x0, y0, key).setOrigin(0).setAlpha(0.6).setDepth(1));
          break;
        }
        case 'mines': {
          // красная рамка поля и черепа с обоих концов: телеграф до первого шага
          const box = keep(scene.add.graphics().setDepth(1));
          box.lineStyle(1, COLOR.red, 0.7);
          for (let x = r.cx * CELL; x < (r.cx + r.w) * CELL; x += 8) {
            box.lineBetween(x, r.cy * CELL, x + 4, r.cy * CELL);
            box.lineBetween(x, (r.cy + r.h) * CELL, x + 4, (r.cy + r.h) * CELL);
          }
          for (let y = r.cy * CELL; y < (r.cy + r.h) * CELL; y += 8) {
            box.lineBetween(r.cx * CELL, y, r.cx * CELL, y + 4);
            box.lineBetween((r.cx + r.w) * CELL, y, (r.cx + r.w) * CELL, y + 4);
          }
          const wide = r.w >= r.h;
          for (const side of [-1, 1])
            keep(
              scene.add
                .image(
                  (r.cx + r.w / 2) * CELL + (wide ? side * (r.w / 2 + 1) * CELL : 0),
                  (r.cy + r.h / 2) * CELL + (wide ? 0 : side * (r.h / 2 + 1) * CELL),
                  'poi-skull',
                )
                .setScale(1.4)
                .setAlpha(0.85)
                .setDepth(1),
            );
          for (const m of d.spots!) mines.push(keep(scene.add.image(m.x, m.y, 'poi-mine').setDepth(2)));
          break;
        }
        case 'vault': {
          // провода от предохранителей к решётке: показывают, что бить
          const cx = (d.cells![0].cx + 1) * CELL;
          const cy = (d.cells![0].cy + 1) * CELL;
          const wire = keep(scene.add.graphics().setDepth(1));
          wire.fillStyle(COLOR.yellow, 0.55);
          for (const f of d.spots!) {
            const n = Math.floor(Math.hypot(f.x - cx, f.y - cy) / 5);
            for (let i = 1; i < n; i++)
              wire.fillRect(cx + ((f.x - cx) * i) / n - 1, cy + ((f.y - cy) * i) / n - 1, 2, 2);
          }
          for (const l of d.loot!) {
            keep(scene.add.image(l.x, l.y, 'halo-pink').setBlendMode(ADD).setScale(0.7).setAlpha(0.6).setDepth(2));
            previews.push(keep(half(scene.add.image(l.x, l.y, `p-${l.kind}`)).setDepth(2)));
          }
          break;
        }
        case 'ambush':
          for (const c of d.cells!) {
            // порог размечен: дверь тут есть, просто пока открыта
            keep(
              scene.add
                .tileSprite(c.cx * CELL, c.cy * CELL, CELL, CELL, 'tile-hazard')
                .setOrigin(0)
                .setAlpha(0.5)
                .setDepth(1),
            );
            shutters.push(
              keep(
                scene.add
                  .image(c.cx * CELL, c.cy * CELL, 'city-door')
                  .setOrigin(0)
                  .setDepth(4)
                  .setVisible(false),
              ),
            );
          }
          break;
        case 'siren':
          for (const c of d.cells!) {
            const wide = r.w > r.h;
            const line = scene.add
              .rectangle((c.cx + 0.5) * CELL, (c.cy + 0.5) * CELL, wide ? CELL : 1, wide ? 1 : CELL, COLOR.red)
              .setDepth(2);
            wires.push(keep(line));
          }
          break;
        case 'dark':
          for (const q of d.spots!)
            lamps.push({
              halo: keep(scene.add.image(q.x, q.y, 'halo-pink').setBlendMode(ADD).setDepth(41)),
              img: keep(scene.add.image(q.x, q.y, 'poi-lantern').setDepth(42)),
            });
          break;
        case 'shortcut':
          for (const c of d.cells!)
            latches.push(
              keep(
                scene.add
                  .image((c.cx + 0.5 + d.nx! * 0.62) * CELL, (c.cy + 0.5 + d.ny! * 0.62) * CELL, 'poi-latch')
                  .setRotation(d.nx! !== 0 ? Math.PI / 2 : 0)
                  .setDepth(4),
              ),
            );
          break;
      }
      this.mines[poi.id] = mines;
      this.lamps[poi.id] = lamps;
      this.shutters[poi.id] = shutters;
      this.wires[poi.id] = wires;
      this.previews[poi.id] = previews;
      this.latches[poi.id] = latches;
    }
  }

  /** Отклик на удары по телам мест: рывок, искры, обломки */
  onEvents(world: World): void {
    for (const e of world.events) {
      if (e.type === 'propHit') {
        const p = this.props.get(e.id);
        if (p) {
          p.shake = 0.12;
          p.angle = e.angle;
        }
        this.sparks.burst(e.x, e.y, e.blocked ? 3 : 5, {
          color: e.blocked ? COLOR.paper : DEBRIS[e.kind],
          angle: e.angle + Math.PI,
          spread: 1.8,
          speed: [40, 140],
          life: [0.1, 0.25],
        });
      } else if (e.type === 'propBroken')
        this.sparks.burst(e.x, e.y, 18, { color: DEBRIS[e.kind], speed: [50, 220], life: [0.2, 0.5], size: 2.4 });
    }
  }

  update(world: World, pois: CityPois, dt: number): void {
    this.time += dt;
    this.sparks.update(dt);
    const pulse = 0.75 + 0.25 * Math.sin(this.time * Math.PI * 4);
    const blink = Math.sin(this.time * Math.PI * 5) > 0;

    // тела: спрайт на тело, пропавшее тело — спрайт убран
    for (const p of this.props.values()) p.seen = false;
    for (const prop of world.props) {
      let p = this.props.get(prop.id);
      if (!p) {
        const tall = prop.kind === 'slot';
        const img = this.scene.add.image(0, 0, PROP_TEX[prop.kind]).setDepth(prop.kind === 'cage' ? 4 : 3);
        if (tall) img.setOrigin(0.5, 1);
        const glow =
          prop.kind === 'nest' ? 'halo-green' : prop.kind === 'slot' || prop.kind === 'switch' ? 'halo-pink' : null;
        const halo = glow ? this.scene.add.image(prop.x, prop.y, glow).setBlendMode(ADD).setDepth(2) : null;
        p = { img, halo, shake: 0, angle: 0, seen: true };
        this.props.set(prop.id, p);
      }
      p.seen = true;
      if (p.shake > 0) p.shake -= dt;
      const k = Math.max(0, p.shake / 0.12);
      const tall = prop.kind === 'slot';
      const s = pois.list[prop.poi];
      const spinning = tall && s.state === 'active';
      p.img
        .setPosition(
          prop.x + Math.cos(p.angle) * k * 2 + (spinning ? Math.sin(this.time * 70) : 0),
          prop.y + Math.sin(p.angle) * k * 2 + (tall ? CELL / 2 : 0),
        )
        .setScale(prop.kind === 'nest' ? 1 + 0.06 * Math.sin(this.time * 6) + 0.1 * k : 1 + 0.1 * k);
      if (prop.kind === 'switch') {
        // включённый рубильник гаснет: цель выполнена, внимание — к остальным
        p.img.setTexture(prop.on ? 'prop-switch-on' : 'prop-switch');
        p.halo?.setPosition(prop.x, prop.y).setVisible(!prop.on);
      }
      if (prop.kind === 'siren') {
        if (s.state === 'active' && blink) p.img.setTint(COLOR.red);
        else p.img.clearTint();
      }
      p.halo
        ?.setAlpha(prop.kind === 'slot' ? (s.state === 'done' ? 0 : 0.7 * pulse) : 0.5 * pulse)
        .setScale(tall ? 1.2 : 1.5);
    }
    for (const [id, p] of this.props)
      if (!p.seen) {
        p.img.destroy();
        p.halo?.destroy();
        this.props.delete(id);
      }

    let siren = false;
    for (const s of pois.list) {
      const id = s.poi.id;
      switch (s.poi.kind) {
        case 'mines':
          this.mines[id].forEach((m, k) =>
            m
              .setVisible(!s.gone[k])
              .setScale(blink ? 1.25 : 1)
              .setAlpha(blink ? 1 : 0.8),
          );
          break;
        case 'dark':
          this.lamps[id].forEach((l, k) => {
            l.img.setVisible(!s.gone[k]).setScale(1 + 0.1 * Math.sin(this.time * 6));
            l.halo
              .setVisible(!s.gone[k])
              .setScale(1.2 + 0.3 * pulse)
              .setAlpha(0.9 * pulse);
          });
          break;
        case 'ambush':
          for (const sh of this.shutters[id]) sh.setVisible(s.state === 'active');
          break;
        case 'siren':
          siren ||= s.state === 'active';
          for (const w of this.wires[id])
            (w as Phaser.GameObjects.Rectangle).setVisible(s.state === 'idle').setAlpha(0.55 + 0.45 * pulse);
          break;
        case 'vault':
          for (const img of this.previews[id]) img.setVisible(s.state !== 'done');
          break;
        case 'shortcut':
          for (const l of this.latches[id]) l.setVisible(s.state !== 'done');
          break;
        case 'courier':
        case 'warden':
          this.rider(world, s);
          break;
      }
    }

    // сирена: красные всполохи по всему экрану
    const p = world.player;
    this.alarm.setPosition(p.x, p.y).setAlpha(siren ? 0.07 + 0.07 * Math.sin(this.time * Math.PI * 3) : 0);

    // темнота: дыра вокруг игрока; зомби видны только ореолами
    this.gloomAlpha += ((pois.dark ? 1 : 0) - this.gloomAlpha) * Math.min(1, dt * 5);
    this.gloom.setPosition(p.x, p.y).setAlpha(this.gloomAlpha);
    let n = 0;
    if (this.gloomAlpha > 0.05)
      for (const z of world.zombies) {
        if (Math.abs(z.x - p.x) > 260 || Math.abs(z.y - p.y) > 160) continue;
        let eye = this.eyes[n];
        if (!eye) eye = this.eyes[n] = this.scene.add.image(0, 0, 'halo-green').setBlendMode(ADD).setDepth(41);
        eye
          .setPosition(z.x, z.y)
          .setScale(z.r / 9)
          .setAlpha(0.75 * this.gloomAlpha)
          .setVisible(true);
        n++;
      }
    for (let i = n; i < this.eyes.length && this.eyes[i].visible; i++) this.eyes[i].setVisible(false);
  }

  /** Посылка на спине курьера и фуражка вахтёра: едут на зомби, пока он жив */
  private rider(world: World, s: PoiState): void {
    const id = s.poi.id;
    const z = s.state === 'active' ? world.zombies.find((q) => q.id === s.ids[0]) : undefined;
    let r = this.riders.get(id);
    if (!z) {
      r?.img.setVisible(false);
      r?.halo?.setVisible(false);
      return;
    }
    const courier = s.poi.kind === 'courier';
    if (!r) {
      r = {
        img: this.scene.add.image(0, 0, courier ? 'poi-parcel' : 'poi-cap').setDepth(courier ? 9.5 : 9.6),
        halo: courier ? this.scene.add.image(0, 0, 'halo-pink').setBlendMode(ADD).setDepth(8) : null,
      };
      this.riders.set(id, r);
    }
    // посылка — за спиной, фуражка — на голове
    const off = courier ? -4 : 5;
    const x = z.x + Math.cos(z.angle) * off;
    const y = z.y + Math.sin(z.angle) * off;
    r.img.setPosition(x, y).setRotation(z.angle).setVisible(true);
    r.halo
      ?.setPosition(x, y)
      .setScale(0.9)
      .setAlpha(0.6 + 0.3 * Math.sin(this.time * 8))
      .setVisible(true);
  }

  private clear(): void {
    for (const o of this.statics) o.destroy();
    for (const k of this.texKeys) this.scene.textures.remove(k);
    for (const p of this.props.values()) {
      p.img.destroy();
      p.halo?.destroy();
    }
    for (const r of this.riders.values()) {
      r.img.destroy();
      r.halo?.destroy();
    }
    this.props.clear();
    this.riders.clear();
    this.statics = [];
    this.texKeys = [];
    this.mines = [];
    this.lamps = [];
    this.shutters = [];
    this.wires = [];
    this.previews = [];
    this.latches = [];
    this.gloomAlpha = 0;
  }

  destroy(): void {
    this.clear();
  }
}
