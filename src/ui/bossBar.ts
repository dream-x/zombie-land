import './bossBar.css';
import { t } from '../core/i18n';
import type { World } from '../systems/world';

export interface BossBar {
  /** Имя босса приходит извне (сюжет); null — «boss.default» */
  setName(name: string | null): void;
  /** Строка под именем: состав босса в тире, подзаголовок в городе */
  setSubtitle(text: string): void;
  update(world: World): void;
  destroy(): void;
}

/** Плакатная полоса здоровья босса сверху экрана. Только читает world.bosses; без боссов скрыта. */
export function createBossBar(): BossBar {
  const el = document.createElement('div');
  el.className = 'plate boss-bar';
  el.hidden = true;
  el.innerHTML =
    `<div class="boss-name"></div><div class="boss-hp"><div class="boss-hp-fill"></div><i></i><i></i></div>` +
    `<div class="boss-sub"></div>`;
  document.getElementById('ui')!.append(el);
  const name = el.querySelector<HTMLDivElement>('.boss-name')!;
  const sub = el.querySelector<HTMLDivElement>('.boss-sub')!;
  const fill = el.querySelector<HTMLDivElement>('.boss-hp-fill')!;
  const marks = [...el.querySelectorAll<HTMLElement>('.boss-hp i')];
  name.textContent = t('boss.default');
  return {
    setName(text) {
      name.textContent = text ?? t('boss.default');
    },
    setSubtitle(text) {
      sub.textContent = text;
    },
    update(world) {
      const bs = world.bosses;
      el.hidden = bs.length === 0;
      if (bs.length === 0) return;
      let cur = 0;
      let max = 0;
      for (const b of bs) {
        cur += Math.max(0, b.hp);
        max += b.maxHp;
      }
      const frac = max > 0 ? cur / max : 0;
      fill.style.width = `${frac * 100}%`;
      // засечки фаз — только у целого босса, осколкам они не нужны
      const whole = bs.length === 1 && !bs[0].mini;
      const C = world.tuning.boss.common;
      [C.phase1, C.phase2].forEach((at, i) => {
        marks[i].hidden = !whole;
        marks[i].style.left = `${at * 100}%`;
      });
    },
    destroy() {
      el.remove();
    },
  };
}
