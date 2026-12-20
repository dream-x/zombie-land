import * as Phaser from 'phaser';
import { CELL, COLOR } from '../core/config';

export interface ArenaGrid {
  w: number;
  h: number;
  solid: Uint8Array;
}

export type Marking =
  | { type: 'hazard'; cx: number; cy: number; w: number; h: number }
  | { type: 'text'; x: number; y: number; text: string; angle?: number; size?: number };

export function makeGrid(w: number, h: number): ArenaGrid {
  const solid = new Uint8Array(w * h);
  for (let x = 0; x < w; x++) solid[x] = solid[(h - 1) * w + x] = 1;
  for (let y = 0; y < h; y++) solid[y * w] = solid[y * w + w - 1] = 1;
  return { w, h, solid };
}

/** Рисует арену один раз: пол, стены, жёлтую трафаретную разметку. Глубина 0–2. Возвращает созданное — снести при смене уровня. */
export function drawArena(scene: Phaser.Scene, grid: ArenaGrid, markings: Marking[] = []): Phaser.GameObjects.GameObject[] {
  const made: Phaser.GameObjects.GameObject[] = [];
  for (let y = 0; y < grid.h; y++)
    for (let x = 0; x < grid.w; x++) {
      const solid = grid.solid[y * grid.w + x] === 1;
      const key = solid ? 'tile-wall' : (x * 7 + y * 13) % 5 === 0 ? 'tile-floor2' : 'tile-floor';
      made.push(scene.add.image(x * CELL, y * CELL, key).setOrigin(0).setDepth(solid ? 2 : 0));
    }
  for (const m of markings) {
    if (m.type === 'hazard') {
      made.push(
        scene.add
          .tileSprite(m.cx * CELL, m.cy * CELL, m.w * CELL, m.h * CELL, 'tile-hazard')
          .setOrigin(0)
          .setAlpha(0.32)
          .setDepth(1),
      );
    } else {
      made.push(
        scene.add
          .text(m.x * CELL, m.y * CELL, m.text, {
            fontFamily: '"Russo One", sans-serif',
            fontSize: `${m.size ?? 8}px`,
            color: '#ffd21f',
          })
          .setAlpha(0.28)
          .setAngle(m.angle ?? 0)
          .setDepth(1),
      );
    }
  }
  return made;
}

/** Затемнение вдали от игрока: светлое пятно радиусом ~6 клеток. Вернуть и двигать за игроком. */
export function addDarkness(scene: Phaser.Scene): Phaser.GameObjects.Image {
  const key = 'darkness';
  if (!scene.textures.exists(key)) {
    const w = 900;
    const h = 600;
    const tex = scene.textures.createCanvas(key, w, h)!;
    const ctx = tex.getContext();
    const g = ctx.createRadialGradient(w / 2, h / 2, 6 * CELL * 0.7, w / 2, h / 2, 13 * CELL);
    g.addColorStop(0, 'rgba(13,10,20,0)');
    g.addColorStop(1, 'rgba(13,10,20,0.5)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    tex.refresh();
  }
  return scene.add.image(0, 0, key).setDepth(50);
}

export const voidColor = COLOR.void;
