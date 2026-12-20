import * as Phaser from 'phaser';
import type { BossSpec, BossWeapon, Chassis } from '../systems/world';
import { artPixels } from './art';
import { C, Px } from './sprites';

// Спрайт босса собирается из частей по спецификации: тело по шасси, насадки по оружию, знак модификатора.
// Зомби-части зелёные, машинные — тёмный металл с жёлтой казённой маркировкой. Смотрит вправо, центр — середина холста.
const SIZE = 64;
const M = SIZE / 2;
const METAL = C.wallLight;
const METAL_DARK = C.wall;
const METAL_LIGHT = C.metal;

/** Габариты тела от центра: нос, корма, полуширина — к ним крепятся насадки */
interface Hull {
  front: number;
  back: number;
  side: number;
}

const HULL: Record<Chassis, Hull> = {
  brute: { front: 13, back: -13, side: 17 },
  crawler: { front: 19, back: -18, side: 8 },
  truck: { front: 21, back: -20, side: 11 },
  cyborg: { front: 10, back: -10, side: 16 },
};

/** Громила: плечи шире роста, кулаки с голову обычного зомби, обрывки сигнального жилета */
function brute(p: Px, f: number): void {
  p.ellipse(M - 3, M, 10, 17, C.greenDark);
  p.ellipse(M - 1, M, 7, 13, C.greenMid);
  for (const y of [-10, -5, 0, 5, 10]) p.rect(M - 13, M + y, 2, 2, C.green); // гребень на хребте
  p.rect(M - 7, M - 13, 6, 2, C.yellow);
  p.rect(M - 7, M + 12, 6, 2, C.yellow);
  const sw = f ? 2 : -2;
  p.rect(M + 1, M - 17, 10 + sw, 6, C.greenMid);
  p.ellipse(M + 12 + sw, M - 14, 4.5, 4.5, C.green);
  p.rect(M + 1, M + 12, 10 - sw, 6, C.greenMid);
  p.ellipse(M + 12 - sw, M + 14, 4.5, 4.5, C.green);
  p.ellipse(M + 6, M, 6, 6.5, C.green);
  p.rect(M + 8, M - 4, 2, 2, C.K);
  p.rect(M + 8, M + 3, 2, 2, C.K);
  p.rect(M + 11, M - 1, 1, 3, C.K);
}

/** Многоножка: три сегмента, восемь ломаных ног, жвалы и россыпь глаз */
function crawler(p: Px, f: number): void {
  [-13, -5, 3, 11].forEach((x, i) => {
    const ph = (i + f) % 2 ? 3 : -2;
    for (const s of [-1, 1]) {
      p.line(M + x, M + s * 5, M + x - 2 + ph, M + s * 11, C.greenMid, 2);
      p.line(M + x - 2 + ph, M + s * 11, M + x + 3 + ph, M + s * 16, C.green, 2);
    }
  });
  p.ellipse(M - 12, M, 7, 6, C.greenDark);
  p.ellipse(M - 2, M, 7, 7.5, C.greenDark);
  p.ellipse(M + 8, M, 6, 6, C.greenDark);
  p.ellipse(M - 12, M, 4, 3, C.greenMid);
  p.ellipse(M - 2, M, 4, 4.5, C.greenMid);
  p.ellipse(M + 8, M, 3.5, 3.5, C.greenMid);
  p.ellipse(M + 15, M, 4, 4.5, C.green);
  for (const s of [-1, 1]) {
    p.line(M + 17, M + s * 3, M + 21, M + s * 5, C.green, 1);
    p.line(M + 21, M + s * 5, M + 22, M + s * 2, C.green, 1);
    p.set(M + 16, M + s * 2, C.K);
    p.set(M + 14, M + s * 3, C.K);
    p.set(M + 17, M + s * 1, C.K);
  }
}

/** Зомби-грузовик: кабина с горящими глазами за стеклом, кузов в казённых полосах, из кузова лезет зелёное */
function truck(p: Px, f: number): void {
  for (const x of [-17, 8])
    for (const s of [-1, 1]) {
      const y = s < 0 ? M - 14 : M + 10;
      p.rect(M + x, y, 9, 5, C.K);
      for (let i = f; i < 9; i += 3) p.rect(M + x + i, y + (s < 0 ? 0 : 4), 1, 1, METAL_LIGHT); // протектор
    }
  p.rect(M - 20, M - 10, 26, 21, METAL_LIGHT);
  p.rect(M - 19, M - 9, 24, 19, METAL);
  p.rect(M - 17, M - 7, 20, 15, METAL_DARK);
  const stripe = (i: number): string => (Math.floor(i / 3) % 2 ? C.K : C.yellow);
  for (let y = -10; y <= 10; y++) p.rect(M - 20, M + y, 2, 1, stripe(y + 10));
  for (let x = -17; x <= 4; x++) {
    p.set(M + x, M - 10, stripe(x + 17));
    p.set(M + x, M + 10, stripe(x + 17));
  }
  p.rect(M + 6, M - 9, 13, 19, METAL_LIGHT);
  p.rect(M + 7, M - 8, 4, 17, METAL);
  p.rect(M + 12, M - 7, 4, 15, C.K);
  p.rect(M + 13, M - 4, 2, 2, C.green);
  p.rect(M + 13, M + 3, 2, 2, C.green);
  for (let y = -10; y <= 10; y++) p.rect(M + 19, M + y, 2, 1, stripe(y + 11));
  p.ellipse(M - 8, M - 1, 7, 5.5, C.greenDark);
  p.ellipse(M - 10, M + 3, 4.5, 3.5, C.greenMid);
  p.ellipse(M - 5, M - 3, 2.5, 2.5, C.green);
  p.rect(M - 6, M - 14 - f, 2, 5 + f, C.green); // руки свисают через борта
  p.rect(M - 13, M + 10, 2, 5 + f, C.green);
  p.rect(M - 1, M + 10, 2, 3, C.greenMid);
}

/** Киборг: по оси пополам — бумажный человек и тёмный металл с красным глазом и стволом */
function cyborg(p: Px, f: number): void {
  const half = (x: number, y: number, rx: number, ry: number, human: string, machine: string): void => {
    p.ellipse(x, y, rx, ry, human);
    for (let j = M; j <= y + ry + 1; j++)
      for (let i = Math.floor(x - rx) - 1; i <= x + rx + 1; i++) if (p.get(i, j) === human) p.set(i, j, machine);
  };
  p.ellipse(M - 10, M + 6, 4.5, 5.5, METAL_DARK); // бак на спине с зелёной жижей
  p.rect(M - 12, M + 4, 3, 4, C.green);
  p.line(M - 7, M + 2, M - 2, M + 8, C.greenMid, 2);
  half(M - 1, M, 7, 15.5, C.paper, METAL);
  p.ellipse(M - 2, M - 8, 3, 5, C.paperDark);
  p.ellipse(M - 2, M + 9, 3, 5, METAL_DARK);
  const sw = f ? 1 : 0;
  p.rect(M + 3, M - 16, 9 + sw, 4, C.paper);
  p.rect(M + 12 + sw, M - 16, 3, 4, C.paperDark);
  p.rect(M + 3, M + 11, 12, 6, METAL);
  p.rect(M + 7, M + 11, 2, 6, C.yellow);
  p.rect(M + 11, M + 11, 2, 6, C.yellow);
  p.rect(M + 15, M + 12, 8 - sw, 4, METAL_LIGHT);
  p.rect(M + 22 - sw, M + 12, 1, 4, C.K);
  half(M + 1, M, 6.5, 7, C.paper, METAL_LIGHT);
  p.rect(M + 4, M - 4, 2, 2, C.K);
  p.rect(M + 4, M + 2, 3, 3, C.red);
  for (let x = -8; x <= 7; x += 2) p.set(M + x, M, C.K);
}

const BODY: Record<Chassis, (p: Px, f: number) => void> = { brute, crawler, truck, cyborg };

function modBack(p: Px, spec: BossSpec, h: Hull): void {
  if (spec.mod === 'enrage') {
    // красные прожилки по телу
    p.line(M + h.back + 4, M - 6, M - 2, M - 2, C.red, 1);
    p.line(M - 2, M - 2, M + 3, M - 8, C.red, 1);
    p.line(M + h.back + 3, M + 4, M - 1, M + 8, C.red, 1);
    p.line(M - 1, M + 8, M + 4, M + 4, C.red, 1);
    p.line(M - 6, M - 1, M - 3, M + 3, C.red, 1);
  } else if (spec.mod === 'split') {
    // шов пополам: чёрная строчка с жёлтыми стежками поперёк
    for (let x = h.back + 1; x < h.front; x++) {
      p.set(M + x, M, C.K);
      if (x % 3 === 0) {
        p.set(M + x, M - 1, C.yellow);
        p.set(M + x, M + 1, C.yellow);
      }
    }
  } else if (spec.mod === 'regen') {
    // нарост на загривке; пульсирует ореолом во view
    const g = regenOffset(spec.chassis);
    p.ellipse(M + g.x, M + g.y, 4.5, 4.5, C.green);
    p.ellipse(M + g.x - 1, M + g.y - 1, 2, 2, C.paper);
    p.set(M + g.x + 2, M + g.y + 2, C.greenDark);
    p.set(M + g.x - 3, M + g.y + 1, C.greenDark);
  }
}

/** Где на спрайте нарост regen, от центра: по нему view ставит пульсирующий ореол */
export function regenOffset(chassis: Chassis): { x: number; y: number } {
  const h = HULL[chassis];
  return { x: h.back + 5, y: -h.side + 4 };
}

function attachments(p: Px, spec: BossSpec, h: Hull): void {
  const has = (w: BossWeapon): boolean => spec.weapons.includes(w);
  const fx = M + h.front;
  const bx = M + h.back;
  if (has('mines')) {
    // ранец с минами: ремень поперёк кормы и два подсумка с красными запалами
    p.rect(bx + 1, M - h.side + 2, 2, h.side * 2 - 3, METAL_LIGHT);
    for (const s of [-1, 1]) {
      p.ellipse(bx + 2, M + s * (h.side - 2), 3.5, 3.5, C.greenDark);
      p.rect(bx + 1, M + s * (h.side - 2) - 1, 2, 2, C.red);
    }
  }
  if (has('summon')) {
    // клетка на корме, внутри — головы зомби
    p.rect(bx - 9, M - 7, 11, 15, C.K);
    for (const [x, y] of [
      [-6, -4],
      [-3, 0],
      [-6, 4],
      [-2, -4],
      [-2, 4],
    ])
      p.rect(bx + x - 1, M + y - 1, 2, 2, C.green);
    for (let x = -9; x <= 1; x += 3) p.rect(bx + x, M - 7, 1, 15, METAL_LIGHT);
    p.rect(bx - 9, M - 7, 11, 1, METAL_LIGHT);
    p.rect(bx - 9, M + 7, 11, 1, METAL_LIGHT);
  }
  if (has('shockwave')) {
    // колокол-ударник: жёлтый обод, тёмная чаша, язык
    const x = bx + (spec.chassis === 'cyborg' ? 1 : 7);
    p.ellipse(x, M, 5.5, 5.5, C.yellow);
    p.ellipse(x, M, 3.8, 3.8, METAL_DARK);
    p.ellipse(x, M, 1.5, 1.5, METAL_LIGHT);
  }
  if (has('flame')) {
    // сопло: бак на борту, труба вдоль тела, жёлтый раструб с каплей
    const y = M + h.side - 2;
    p.ellipse(M - 3, y, 4.5, 3, METAL);
    p.rect(M - 5, y - 1, 2, 2, C.yellow);
    p.rect(M, y - 1, h.front + 6, 2, METAL_LIGHT);
    p.rect(fx + 6, y - 3, 2, 6, C.yellow);
    p.rect(fx + 8, y - 1, 2, 2, C.green);
  }
  if (has('barrage')) {
    // плевательные трубы на плечах: спаренные зелёные стволы с чёрными жерлами
    for (const s of [-1, 1]) {
      const y = M + s * (h.side - 1);
      p.rect(fx - 6, y - 2, 11, 5, C.greenDark);
      p.rect(fx + 3, y - 2, 2, 5, C.green);
      p.rect(fx - 6, y, 9, 1, C.greenMid);
      p.set(fx + 5, y - 1, C.K);
      p.set(fx + 5, y + 1, C.K);
    }
  }
  if (spec.mod === 'armored') {
    // броневой щит во весь лоб, с заклёпками и жёлтыми метками
    const top = M - h.side - 1;
    const tall = h.side * 2 + 3;
    p.rect(fx + 1, top, 4, tall, METAL_LIGHT);
    p.rect(fx + 1, top, 1, tall, METAL);
    for (let y = 2; y < tall - 1; y += 5) {
      p.set(fx + 3, top + y, C.K);
      p.rect(fx + 4, top + y + 2, 1, 2, C.yellow);
    }
  }
  if (has('charge')) {
    // таран: клин в чёрно-жёлтую полосу на стальной плите
    const x0 = fx + (spec.mod === 'armored' ? 5 : 0);
    p.rect(x0 - 1, M - 8, 2, 17, METAL);
    for (let i = 0; i < 8; i++) p.rect(x0 + 1 + i, M - 7 + i, 1, 15 - i * 2, Math.floor(i / 2) % 2 ? C.K : C.yellow);
  }
}

function drawBoss(spec: BossSpec, f: number): Px {
  const p = new Px(SIZE, SIZE);
  const h = HULL[spec.chassis];
  // тело — рисованное, если картинка загрузилась; насадки и знаки оружия по-прежнему собираются поверх кодом
  const art = artPixels(`boss-${spec.chassis}`);
  if (art) {
    const ox = Math.round(M - art.w / 2);
    const oy = Math.round(M - art.h / 2) + (f % 2);
    for (let y = 0; y < art.h; y++)
      for (let x = 0; x < art.w; x++) {
        const c = art.data[y * art.w + x];
        if (c) p.set(ox + x, oy + y, c);
      }
  } else BODY[spec.chassis](p, f);
  modBack(p, spec, h);
  attachments(p, spec, h);
  p.outline(C.K);
  return p;
}

function mine(): Px {
  const p = new Px(13, 13);
  p.ellipse(6, 6, 4, 4, C.greenDark);
  for (const [x, y] of [
    [6, 0],
    [6, 12],
    [0, 6],
    [12, 6],
    [2, 2],
    [10, 2],
    [2, 10],
    [10, 10],
  ])
    p.set(x, y, C.green);
  p.ellipse(6, 6, 2, 2, C.greenMid);
  p.rect(5, 5, 2, 2, C.red);
  p.outline(C.K);
  return p;
}

/** Кадров ходьбы у каждого босса */
export const BOSS_FRAMES = 2;

/** Создаёт (один раз на состав) текстуры босса и возвращает ключ без номера кадра: `${key}-0`, `${key}-1` */
export function ensureBossTextures(scene: Phaser.Scene, spec: BossSpec): string {
  mine().toTexture(scene, 'boss-mine');
  const key = `boss-${spec.chassis}-${spec.weapons.join('.')}-${spec.mod ?? 'none'}`;
  for (let f = 0; f < BOSS_FRAMES; f++) drawBoss(spec, f).toTexture(scene, `${key}-${f}`);
  return key;
}
