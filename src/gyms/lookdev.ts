import { half } from '../view/art';
import * as Phaser from 'phaser';
import { CELL, COLOR, ZOOM } from '../core/config';
import { t } from '../core/i18n';
import { addDarkness, drawArena, makeGrid } from '../view/arenaView';
import { BLOT_VARIANTS, buildTextures } from '../view/sprites';
import { createHud } from '../ui/hud';

// Сцена «так будет выглядеть игра»: статичная постановка боя из геймплейной камеры.
export class LookdevScene extends Phaser.Scene {
  private pulse: Phaser.GameObjects.Image[] = [];

  constructor() {
    super('lookdev');
  }

  create(): void {
    buildTextures(this);
    const grid = makeGrid(30, 17);
    const block = (x: number, y: number, w: number, h: number): void => {
      for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) grid.solid[(y + j) * grid.w + x + i] = 1;
    };
    block(8, 4, 2, 3);
    block(19, 9, 3, 2);
    block(13, 12, 1, 3);
    grid.solid[8 * grid.w + 29] = 0; // выход в правой стене
    grid.solid[9 * grid.w + 29] = 0;
    drawArena(this, grid, [
      { type: 'hazard', cx: 27, cy: 7, w: 2, h: 4 },
      { type: 'hazard', cx: 1, cy: 1, w: 6, h: 1 },
      { type: 'text', x: 10.5, y: 2.2, text: t('floor.warn1'), size: 8 },
      { type: 'text', x: 24.2, y: 6.1, text: t('floor.warn2'), size: 8 },
      { type: 'text', x: 3.4, y: 13.6, text: t('floor.warn3'), size: 6, angle: -8 },
    ]);

    const px = 14 * CELL;
    const py = 8.5 * CELL;

    // кляксы убитых — копятся на полу
    const blots: [number, number][] = [
      [16, 7],
      [17, 9],
      [18.5, 8],
      [15.5, 10],
      [20, 6.5],
      [12, 6],
      [17.5, 11.5],
      [21, 8.5],
      [16.5, 8.2],
      [10.5, 10],
    ];
    blots.forEach(([x, y], i) =>
      this.add
        .image(x * CELL, y * CELL, `blot-${i % BLOT_VARIANTS}`)
        .setAngle(i * 47)
        .setAlpha(0.75)
        .setDepth(3),
    );

    // выход: розовый = можно забрать
    this.add
      .image(29.5 * CELL, 9 * CELL, 'halo-pink')
      .setScale(2.2, 2.6)
      .setBlendMode(Phaser.BlendModes.ADD)
      .setDepth(4);
    this.add.rectangle(29.5 * CELL, 9 * CELL, 6, 2 * CELL, COLOR.loot).setDepth(5);

    // лут
    const loot: [string, number, number][] = [
      ['p-shells', 11, 8],
      ['p-medkit', 22.5, 12.5],
      ['p-uziAmmo', 17, 5],
    ];
    for (const [key, x, y] of loot) {
      this.add
        .image(x * CELL, y * CELL, 'halo-pink')
        .setScale(0.7)
        .setBlendMode(Phaser.BlendModes.ADD)
        .setDepth(6);
      this.pulse.push(half(this.add.image(x * CELL, y * CELL, key)).setDepth(7));
    }
    this.add
      .image(5 * CELL, 9 * CELL, 'halo-pink')
      .setScale(0.9)
      .setBlendMode(Phaser.BlendModes.ADD)
      .setDepth(6);
    half(this.add.image(5 * CELL, 9 * CELL, 'crate')).setDepth(7);
    this.add
      .image(24 * CELL, 3 * CELL, 'halo-pink')
      .setScale(1)
      .setBlendMode(Phaser.BlendModes.ADD)
      .setDepth(6);
    half(this.add.image(24 * CELL, 3 * CELL - 3, 'deal')).setDepth(7);

    // орда: силуэт = тип
    const horde: [string, number, number][] = [
      ['shambler', 18, 8],
      ['shambler', 19.3, 9.4],
      ['shambler', 20.5, 7.4],
      ['shambler', 17.2, 10.6],
      ['shambler', 22, 8.6],
      ['runner', 16.4, 6.6],
      ['runner', 16.9, 9.2],
      ['runner', 23.4, 10.4],
      ['fatty', 21.5, 11.6],
      ['spitter', 23.5, 6.2],
      ['spitter', 12.5, 13.2],
      ['shambler', 10.5, 5.2],
      ['runner', 9, 11.5],
    ];
    for (const [kind, x, y] of horde) {
      const zx = x * CELL;
      const zy = y * CELL;
      const a = Math.atan2(py - zy, px - zx);
      this.add
        .image(zx, zy, 'halo-green')
        .setScale(kind === 'fatty' ? 1.3 : 0.75)
        .setBlendMode(Phaser.BlendModes.ADD)
        .setDepth(8);
      half(this.add.image(zx, zy, `z-${kind}`), 0.42).setRotation(a).setDepth(9);
    }
    // плевок
    this.add
      .image(19 * CELL, 7 * CELL, 'halo-green')
      .setScale(0.35)
      .setBlendMode(Phaser.BlendModes.ADD)
      .setDepth(10);
    this.add.circle(19 * CELL, 7 * CELL, 2, COLOR.zombie).setDepth(10);

    // игрок стреляет из шотгана в орду
    const aim = Math.atan2(8 * CELL - py, 18 * CELL - px);
    this.add.image(px, py, 'halo-paper').setScale(1.1).setAlpha(0.14).setBlendMode(Phaser.BlendModes.ADD).setDepth(10);
    const armed = this.textures.exists('player-shotgun');
    if (!armed)
      half(this.add.image(px + Math.cos(aim) * 7, py + Math.sin(aim) * 7, 'w-shotgun'))
        .setRotation(aim)
        .setDepth(11);
    half(this.add.image(px, py, armed ? 'player-shotgun' : 'player'), armed ? 0.26 : 0.38)
      .setOrigin(armed ? 0.26 : 0.38, armed ? 0.55 : 0.5)
      .setRotation(aim)
      .setDepth(12);
    const mx = px + Math.cos(aim) * 17;
    const my = py + Math.sin(aim) * 17;
    this.add.image(mx, my, 'halo-paper').setScale(0.4).setAlpha(0.8).setBlendMode(Phaser.BlendModes.ADD).setDepth(13);
    for (let i = 0; i < 6; i++) {
      const a = aim + ((i - 2.5) / 6) * 0.5;
      const d = 22 + ((i * 37) % 30);
      this.add
        .rectangle(mx + Math.cos(a) * d, my + Math.sin(a) * d, 5, 1, COLOR.paper)
        .setRotation(a)
        .setDepth(13);
    }

    const dark = addDarkness(this);
    dark.setPosition(px, py);

    this.cameras.main.setZoom(ZOOM);
    this.cameras.main.setBounds(-CELL * 4, -CELL * 3, grid.w * CELL + CELL * 8, grid.h * CELL + CELL * 6);
    this.cameras.main.centerOn(px + 3.5 * CELL, py);

    const hud = createHud();
    hud.update({
      hp: 62,
      maxHp: 100,
      weapon: 'shotgun',
      shells: 5,
      uzi: 84,
      score: 1240,
      mult: 4,
      level: 3,
      wave: 3,
      waves: 3,
      exitSeconds: 7,
    });
    window.__GAME__.ready = true;
    window.__metrics.completed = true;
  }

  update(time: number): void {
    const s = 1 + Math.sin(time / 180) * 0.12;
    for (const p of this.pulse) p.setScale(s);
  }
}
