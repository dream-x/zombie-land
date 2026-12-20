import type * as Phaser from 'phaser';
import { CELL, COLOR } from '../core/config';
import { salvageRoute } from '../systems/salvage';
import type { World } from '../systems/world';

/** Кусок розовой разметки у ног. Перестройка при смене клетки или открытии прохода. */
export class SalvageView {
  private readonly ink: Phaser.GameObjects.Graphics;
  private route: number[] = [];
  private revision = -1;

  constructor(scene: Phaser.Scene) {
    this.ink = scene.add.graphics().setDepth(4.5);
  }

  reset(): void {
    this.route = [];
    this.revision = -1;
    this.ink.clear();
  }

  target(w: World): { x: number; y: number } | null {
    const end = this.route.at(-1);
    return end === undefined
      ? null
      : { x: ((end % w.arena.w) + 0.5) * CELL, y: (Math.floor(end / w.arena.w) + 0.5) * CELL };
  }

  render(w: World, active: boolean): void {
    if (!active) {
      if (this.revision >= 0) this.reset();
      return;
    }
    const g = this.ink.clear();
    const flow = w.flow;
    if (flow.cell < 0) return;
    if (this.revision !== flow.revision) {
      this.route = salvageRoute(w);
      this.revision = flow.revision;
    }
    const width = w.arena.w;
    const steps = this.route.length - 1;
    for (let i = 1; i < steps && i <= 9; i++) {
      const c = this.route[i];
      const x = ((c % width) + 0.5) * CELL;
      const y = (Math.floor(c / width) + 0.5) * CELL;
      const delta = this.route[i + 1] - c;
      const dx = Math.abs(delta) === 1 ? delta : 0;
      const dy = dx ? 0 : Math.sign(delta);
      const pulse = 0.5 + 0.5 * Math.cos(i * 1.3 - w.time * 7);
      g.lineStyle(1.7, COLOR.loot, (0.55 + pulse * 0.45) * (1 - i / 12));
      g.beginPath()
        .moveTo(x - dx * 2 - dy * 3, y - dy * 2 + dx * 3)
        .lineTo(x + dx * 2, y + dy * 2)
        .lineTo(x - dx * 2 + dy * 3, y - dy * 2 - dx * 3)
        .strokePath();
    }
    if (steps < 1 || steps > 12) return;
    const at = this.target(w)!;
    const r = 11 + Math.sin(w.time * 6);
    g.lineStyle(1.5, COLOR.loot, 1);
    for (const sx of [-1, 1])
      for (const sy of [-1, 1]) {
        const x = at.x + sx * r;
        const y = at.y + sy * r;
        g.beginPath()
          .moveTo(x - sx * 5, y)
          .lineTo(x, y)
          .lineTo(x, y - sy * 5)
          .strokePath();
      }
  }
}
