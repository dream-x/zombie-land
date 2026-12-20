import './upgradePlate.css';
import { getLang, t } from '../core/i18n';

export interface UpgradeCard {
  id: string;
  /** уровень после выбора и предел */
  next: number;
  max: number;
  /** числа для подписи: {a}, {b} */
  vars: Record<string, number>;
}

export interface UpgradePlate {
  /** плакат выбора; onPick — индекс выбранной карточки (клик мышью) */
  show(cards: UpgradeCard[], onPick: (i: number) => void): void;
  /** выбор сделан: штамп на карточке; плакат прячет сцена через hide() */
  stamp(i: number): void;
  hide(): void;
  destroy(): void;
}

const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V'];
export const roman = (n: number): string => ROMAN[n] ?? String(n);

/** 0.15 → «0,15» по-русски */
function fmt(vars: Record<string, number>): Record<string, string> {
  const nf = new Intl.NumberFormat(getLang());
  return Object.fromEntries(Object.entries(vars).map(([k, v]) => [k, nf.format(v)]));
}

/** Курсы повышения квалификации: три карточки, клавиши 1/2/3 или мышь. Только показывает и сообщает выбор. */
export function createUpgradePlate(): UpgradePlate {
  const el = document.createElement('div');
  el.className = 'plate up-plate';
  el.hidden = true;
  document.getElementById('ui')!.append(el);
  let pick: ((i: number) => void) | null = null;
  el.addEventListener('click', (e) => {
    const card = (e.target as HTMLElement).closest<HTMLElement>('.up-card');
    if (card && pick) pick(Number(card.dataset.i));
  });

  return {
    show(cards, onPick) {
      pick = onPick;
      el.classList.remove('picked');
      el.innerHTML =
        `<div class="up-title">${t('up.title')}</div>` +
        `<div class="up-sub">${t('up.subtitle')}</div>` +
        `<div class="up-cards">` +
        cards
          .map(
            (c, i) =>
              `<button class="up-card" data-i="${i}"><b>${i + 1}</b>` +
              `<em>${t(`up.${c.id}.name`)}</em>` +
              `<span>${t(`up.${c.id}.desc`, fmt(c.vars))}</span>` +
              `<i>${t('up.rank', { n: roman(c.next), max: roman(c.max) })}` +
              `<s>${'■'.repeat(c.next)}${'□'.repeat(c.max - c.next)}</s></i>` +
              `<u>${t('up.stamp')}</u></button>`,
          )
          .join('') +
        `</div><div class="up-keys">${t('up.keys')}</div>`;
      el.hidden = false;
      void el.offsetWidth;
      el.classList.add('pop');
    },
    stamp(i) {
      pick = null;
      el.classList.add('picked');
      el.querySelectorAll('.up-card').forEach((c, k) => c.classList.toggle('chosen', k === i));
    },
    hide() {
      pick = null;
      el.hidden = true;
      el.classList.remove('pop');
    },
    destroy() {
      el.remove();
    },
  };
}
