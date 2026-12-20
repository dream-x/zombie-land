import { t } from '../core/i18n';
import { keyHint } from './touch';

export interface DealPlate {
  /** id сделки, у автомата которой стоит игрок; null — отошёл (или предлагать нечего) */
  set(id: string | null): void;
  /** сделка взята: штамп поверх плашки, потом она сама прячется */
  stamp(seconds: number): void;
  destroy(): void;
}

/** Бумажная плашка сделки: бонус и подвох одним кеглем. Только показывает. */
export function createDealPlate(): DealPlate {
  const el = document.createElement('div');
  el.className = 'plate deal-plate';
  el.hidden = true;
  document.getElementById('ui')!.append(el);
  let shown: string | null = null;
  let stampTimer = 0;

  return {
    set(id) {
      if (stampTimer !== 0 || id === shown) return;
      shown = id;
      el.hidden = id === null;
      if (id === null) return;
      el.classList.remove('stamped', 'pop');
      el.innerHTML =
        `<div class="deal-title">${t('deal.title')}</div>` +
        `<div class="deal-name">${t(`deal.${id}.name`)}</div>` +
        `<div class="deal-line"><b>+</b><span>${t(`deal.${id}.bonus`)}</span></div>` +
        `<div class="deal-line curse"><b>−</b><span>${t(`deal.${id}.curse`)}</span></div>` +
        `<div class="deal-take">${keyHint(t('deal.take'))}</div>` +
        `<div class="deal-stamp">${t('deal.stamp')}</div>`;
      void el.offsetWidth;
      el.classList.add('pop');
    },
    stamp(seconds) {
      el.classList.add('stamped');
      window.clearTimeout(stampTimer);
      stampTimer = window.setTimeout(() => {
        stampTimer = 0;
        shown = null;
        el.hidden = true;
      }, seconds * 1000);
    },
    destroy() {
      window.clearTimeout(stampTimer);
      el.remove();
    },
  };
}
