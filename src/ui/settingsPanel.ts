import { playSound } from '../core/audio';
import { t } from '../core/i18n';
import { saveSettings, SPEEDS, type Settings } from '../core/settings';
import { DIFFICULTY, DIFFICULTY_IDS, type DifficultyId } from '../systems/difficulty';
import './pause.css';
import { mountSoundPanel } from './soundPanel';

/** Строка под сложностью; pending — выбранная ещё не действует (красным) */
export type DiffNote = (selected: DifficultyId) => { text: string; pending: boolean };

const scoreNote: DiffNote = (id) => ({ text: t('settings.diff.score', { mul: DIFFICULTY[id].score }), pending: false });

/**
 * Общие настройки для паузы и главного меню: сложность и темп (сегменты), тряска камеры и свет (тумблеры),
 * под ними — панель звука. Правит объект настроек на месте и сразу сохраняет его.
 */
export function mountSettingsPanel(host: HTMLElement, s: Settings, diffNote: DiffNote = scoreNote): { render(): void } {
  const seg = (k: 'difficulty' | 'speed', values: (string | number)[], label: (v: string) => string): string =>
    `<div class="set-row"><span>${t(`settings.${k}`)}</span><div class="seg" role="radiogroup" aria-label="${t(`settings.${k}`)}" data-k="${k}">` +
    values.map((v) => `<button role="radio" data-v="${v}">${label(String(v))}</button>`).join('') +
    `</div></div>`;
  const tgl = (k: 'shake' | 'light'): string =>
    `<div class="set-row"><span>${t(`settings.${k}`)}</span><button class="tgl" data-k="${k}"></button></div>`;
  host.classList.add('settings');
  host.innerHTML =
    seg('difficulty', DIFFICULTY_IDS, (v) => t(`settings.diff.${v}`)) +
    `<div class="set-note"></div>` +
    seg('speed', SPEEDS, (v) => `×${v}`) +
    tgl('shake') +
    tgl('light') +
    `<div class="hud-label set-sub">${t('settings.sound')}</div><div></div>`;
  const note = host.querySelector<HTMLElement>('.set-note')!;
  const sound = mountSoundPanel(host.lastElementChild as HTMLElement, s);

  const sync = (): void => {
    for (const g of host.querySelectorAll<HTMLElement>('.seg')) {
      const cur = String(s[g.dataset.k as 'difficulty' | 'speed']);
      for (const b of g.querySelectorAll('button')) {
        b.classList.toggle('on', b.dataset.v === cur);
        b.setAttribute('aria-checked', String(b.dataset.v === cur));
      }
    }
    for (const b of host.querySelectorAll<HTMLButtonElement>('.tgl')) {
      const on = s[b.dataset.k as 'shake' | 'light'];
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
      b.textContent = t(on ? 'settings.on' : 'settings.off');
    }
    const n = diffNote(s.difficulty);
    note.textContent = n.text;
    note.classList.toggle('pending', n.pending);
  };
  const changed = (): void => {
    saveSettings(s);
    playSound('uiClick');
    sync();
  };
  for (const g of host.querySelectorAll<HTMLElement>('.seg'))
    for (const b of g.querySelectorAll<HTMLButtonElement>('button'))
      b.addEventListener('click', () => {
        if (g.dataset.k === 'speed') s.speed = Number(b.dataset.v);
        else s.difficulty = b.dataset.v as DifficultyId;
        changed();
      });
  for (const b of host.querySelectorAll<HTMLButtonElement>('.tgl'))
    b.addEventListener('click', () => {
      const k = b.dataset.k as 'shake' | 'light';
      s[k] = !s[k];
      changed();
    });
  sync();
  return {
    // звук могли поменять клавишами 0 и − / =
    render() {
      sync();
      sound.render();
    },
  };
}

/** Кнопки и ползунки внутри root, которые сейчас видны и доступны */
export function focusables(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>('button, input, textarea')].filter(
    (el) => el.offsetParent !== null && !(el as HTMLButtonElement).disabled,
  );
}

/** ряды кнопок, по которым ходят влево-вправо; вверх-вниз весь ряд — одна строка */
const ROWS = ['seg', 'sound-row', 'pause-btns', 'pause-tabs', 'lab-presets', 'lab-tools', 'lab-row'];
const rowOf = (el: HTMLElement): HTMLElement =>
  ROWS.some((c) => el.parentElement!.classList.contains(c)) ? el.parentElement! : el;

/**
 * Стрелки внутри root: вверх-вниз — к соседней строке по кругу (в сегмент попадаем на выбранное значение,
 * в ряд кнопок — на первую), влево-вправо в сегменте — выбрать соседнее значение, в ряду кнопок — соседняя кнопка.
 * Ползунок влево-вправо двигается сам. true — клавиша обработана.
 */
export function arrowNav(root: HTMLElement, e: KeyboardEvent): boolean {
  const el =
    document.activeElement instanceof HTMLElement && root.contains(document.activeElement)
      ? document.activeElement
      : null;
  const vertical = e.code === 'ArrowUp' || e.code === 'ArrowDown';
  const horizontal = e.code === 'ArrowLeft' || e.code === 'ArrowRight';
  if (!vertical && !horizontal) return false;
  const dir = e.code === 'ArrowUp' || e.code === 'ArrowLeft' ? -1 : 1;
  if (horizontal) {
    if (!el || el instanceof HTMLInputElement) return false;
    const row = [...(el.parentElement?.children ?? [])].filter(
      (c): c is HTMLButtonElement => c instanceof HTMLButtonElement,
    );
    const next = row[row.indexOf(el as HTMLButtonElement) + dir];
    if (!next) return true;
    next.focus();
    if (el.parentElement!.classList.contains('seg')) next.click();
    return true;
  }
  const all = focusables(root);
  const rows: HTMLElement[] = [];
  for (const b of all) if (!rows.includes(rowOf(b))) rows.push(rowOf(b));
  if (!rows.length) return true;
  const at = el ? rows.indexOf(rowOf(el)) : -1;
  const row = rows[at < 0 ? (dir > 0 ? 0 : rows.length - 1) : (at + dir + rows.length) % rows.length];
  const into = all.filter((b) => rowOf(b) === row);
  (into.find((b) => b.classList.contains('on')) ?? into[0]).focus();
  return true;
}
