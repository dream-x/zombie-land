import { playSound, setMusicPaused, setUserVolume } from '../core/audio';
import { consumePressed, touch } from '../core/input';
import { t } from '../core/i18n';
import { labCount, onLab } from '../core/lab';
import { settings } from '../core/settings';
import { DIFFICULTY, type DifficultyId } from '../systems/difficulty';
import './pause.css';
import { mountLabPanel, type LabPanel } from './lab';
import { arrowNav, focusables, mountSettingsPanel, type DiffNote } from './settingsPanel';
import { applySettings } from './soundPanel';

const STEP = 0.1;
/** мс: столько ждём второго нажатия R или M */
const CONFIRM_MS = 3000;
/** строки таблицы управления: controls.<id>.key — клавиша, controls.<id> — что делает */
const CONTROLS = ['move', 'aim', 'fire', 'weapons', 'use', 'pause', 'lab', 'labLive', 'music', 'volume', 'help'];
/** вкладки паузы: ` открывает лабораторию, Esc — сводку и настройки */
type Tab = 'lab' | 'settings';

/** Применить сохранённые настройки звука; зовётся один раз при запуске игры. */
export function applySoundSettings(): void {
  const s = settings();
  setUserVolume('music', s.music);
  setUserVolume('sfx', s.sfx);
  setMusicPaused(!s.musicOn);
}

export interface PauseStat {
  label: string;
  value: number;
  /** time — секунды как 4:05, mult — ×3 */
  kind?: 'time' | 'mult';
}

/** Что сцена показывает на паузе; спрашивается при каждом открытии */
export interface PauseInfo {
  /** режим и место: «Города · Город 3 · Новосёловск» */
  where: string;
  /** до четырёх чисел сводки */
  stats: PauseStat[];
  /** значки: улучшения с разрядами, сделки; пустые группы не показываются */
  chips: { label: string; items: { name: string; rank?: string }[] }[];
  /** сложность, с которой идёт текущий уровень или город */
  difficulty: DifficultyId;
  /** когда вступит новая сложность */
  next: 'city' | 'level' | 'restart';
}

export interface PauseHooks {
  city?: boolean;
  daily?: boolean;
  info(): PauseInfo;
  /** то же, что R после смерти: новый забег */
  restart(): void;
  /** в главное меню */
  menu(): void;
}

const fmt = (n: number): string => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
const clock = (sec: number): string => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * Пауза в две вкладки. ` (тильда, Ё) открывает «Лабораторию» — любые числа игры, рецепты (src/ui/lab.ts);
 * Esc и потеря фокуса окна — «Сводку и настройки»: сводка забега, сложность, темп, тряска, свет, звук, управление.
 * Внизу всегда «Продолжить», «Заново» и «В меню» (две последние — со вторым нажатием).
 * Мышь и клавиатура: Tab и стрелки ходят по кнопкам, Enter нажимает, ` на лаборатории и Esc — продолжить.
 * Клавиши 0 и − / = работают и во время игры. Сцена зовёт `gate()` в начале update.
 */
export function createPause(hooks: PauseHooks): { gate(): boolean; destroy(): void } {
  const root = document.getElementById('ui')!;
  const ov = document.createElement('div');
  ov.className = 'pause-ov';
  ov.hidden = true;
  const toast = document.createElement('div');
  toast.className = 'plate sound-toast';
  toast.hidden = true;
  root.append(ov, toast);
  const s = settings();
  let paused = false;
  let toastTimer = 0;
  let armed: 'restart' | 'menu' | null = null;
  let armTimer = 0;
  let info: PauseInfo | null = null;
  let tab: Tab = 'settings';
  let lab: LabPanel | null = null;
  const pct = (v: number): string => `${Math.round(v * 100)}%`;

  const keys = hooks.city ? [...CONTROLS, 'decoy'] : CONTROLS;
  const keyRows = keys.filter((k) => !touch.on || !['labLive', 'music', 'volume', 'help'].includes(k)).map(
    (k) => `<tr><th><kbd>${t(`controls.${k}.key`)}</kbd></th><td>${t(`controls.${k}`)}</td></tr>`,
  ).join('');
  ov.innerHTML =
    `<div class="plate pause" role="dialog" aria-modal="true" aria-label="${t('pause.title')}">` +
    `<div class="pause-head"><b>${t('pause.title')}</b><span class="pause-where"></span></div>` +
    `<div class="pause-tabs" role="tablist">` +
    `<button role="tab" data-tab="lab">${t('lab.title')}<i></i><kbd>${t('controls.lab.key')}</kbd></button>` +
    `<button role="tab" data-tab="settings">${t('pause.tab.settings')}<kbd>Esc</kbd></button></div>` +
    `<div class="pause-lab" data-pane="lab"></div>` +
    `<div class="pause-cols" data-pane="settings"><section>` +
    `<div class="hud-label">${t('pause.summary')}</div><div class="pause-stats"></div><div class="pause-chips"></div>` +
    `<div class="hud-label">${t('pause.controls')}</div><table class="pause-keys">${keyRows}</table></section>` +
    `<section><div class="hud-label">${t('settings.title')}</div><div></div></section></div>` +
    `<div class="pause-btns"><button data-a="resume"></button><button data-a="restart"></button><button data-a="menu"></button></div>` +
    `<div class="pause-hint"></div></div>`;
  const plate = ov.querySelector<HTMLElement>('.pause')!;
  const q = (sel: string): HTMLElement => plate.querySelector<HTMLElement>(sel)!;
  const btn = (a: string): HTMLButtonElement => plate.querySelector<HTMLButtonElement>(`[data-a="${a}"]`)!;
  const hint = q('.pause-hint');

  // строка под сложностью: где сменится, и красным — если выбрана не та, что действует сейчас
  const note: DiffNote = (sel) => {
    if (hooks.daily) return { text: t('daily.fixed'), pending: sel !== 'normal' || s.speed !== 1 };
    const now = info?.difficulty ?? sel;
    const when = t(`settings.diff.when.${info?.next ?? 'restart'}`);
    const name = (id: DifficultyId): string => t(`settings.diff.${id}`);
    return sel === now
      ? { text: t('settings.diff.score.when', { mul: DIFFICULTY[sel].score, when }), pending: false }
      : { text: t('settings.diff.pending', { now: name(now), next: name(sel), when }), pending: true };
  };
  const panel = mountSettingsPanel(q('.pause-cols section:last-child > div:last-child'), s, note);

  const renderBtns = (): void => {
    const label = (a: 'resume' | 'restart' | 'menu', key: string): string =>
      armed === a ? t('pause.sure', { key }) : `${t(`pause.${a}`)}<kbd>${key}</kbd>`;
    btn('resume').innerHTML = label('resume', 'Esc');
    btn('restart').innerHTML = label('restart', 'R');
    btn('menu').innerHTML = label('menu', 'M');
    btn('restart').classList.toggle('armed', armed === 'restart');
    btn('menu').classList.toggle('armed', armed === 'menu');
    // взведено — строка под кнопками объясняет, что будет
    hint.textContent = t(armed ? 'pause.sure.hint' : 'pause.keys');
    hint.classList.toggle('armed', armed !== null);
  };
  const disarm = (): void => {
    armed = null;
    window.clearTimeout(armTimer);
    renderBtns();
  };
  /** Первое нажатие спрашивает «точно?», второе — делает */
  const arm = (what: 'restart' | 'menu'): void => {
    if (armed === what) {
      disarm();
      if (what === 'menu') return hooks.menu();
      set(false);
      hooks.restart();
      return;
    }
    armed = what;
    renderBtns();
    btn(what).focus();
    playSound('empty');
    window.clearTimeout(armTimer);
    armTimer = window.setTimeout(disarm, CONFIRM_MS);
  };

  /** Вкладка: лаборатория рисуется при первом открытии */
  const showTab = (next: Tab): void => {
    tab = next;
    if (next === 'lab' && !lab) lab = mountLabPanel(q('.pause-lab'));
    else if (next === 'lab') lab!.render();
    for (const pane of plate.querySelectorAll<HTMLElement>('[data-pane]')) pane.hidden = pane.dataset.pane !== next;
    for (const b of plate.querySelectorAll<HTMLButtonElement>('[data-tab]')) {
      b.classList.toggle('on', b.dataset.tab === next);
      b.setAttribute('aria-selected', String(b.dataset.tab === next));
    }
    renderTabs();
  };
  /** на вкладке лаборатории — сколько чисел изменено */
  const renderTabs = (): void => {
    const n = labCount();
    q('[data-tab="lab"] i').textContent = n > 0 ? String(n) : '';
  };

  /** Сводка забега: место, числа, значки */
  const fill = (): void => {
    info = hooks.info();
    q('.pause-where').textContent = info.where;
    q('.pause-stats').innerHTML = info.stats
      .map((x) => {
        const v = x.kind === 'time' ? clock(x.value) : x.kind === 'mult' ? `×${x.value}` : fmt(x.value);
        return `<div class="pause-stat"><b>${v}</b><span>${x.label}</span></div>`;
      })
      .join('');
    q('.pause-chips').innerHTML = info.chips
      .filter((c) => c.items.length > 0)
      .map(
        (c) =>
          `<div><span>${c.label}</span>` +
          c.items.map((i) => `<i>${esc(i.name)}${i.rank ? `<b>${i.rank}</b>` : ''}</i>`).join('') +
          `</div>`,
      )
      .join('');
    panel.render();
    renderTabs();
  };

  const say = (text: string): void => {
    if (paused) return;
    toast.textContent = text;
    toast.hidden = false;
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => (toast.hidden = true), 1200);
  };
  const toggleMusic = (): void => {
    s.musicOn = !s.musicOn;
    applySettings(s);
    panel.render();
    say(t(s.musicOn ? 'pause.musicOn' : 'pause.musicOff'));
  };
  const nudgeMusic = (up: boolean): void => {
    s.music = Math.min(1, Math.max(0, Math.round((s.music + (up ? STEP : -STEP)) * 20) / 20));
    applySettings(s);
    panel.render();
    say(`${t('pause.music')}: ${pct(s.music)}`);
  };
  const set = (v: boolean, open: Tab = 'settings'): void => {
    if (v === paused) return;
    paused = v;
    ov.hidden = !v;
    disarm();
    if (v) {
      toast.hidden = true;
      fill();
      showTab(open);
      btn('resume').focus({ preventScroll: true });
    } else if (document.activeElement instanceof HTMLElement && ov.contains(document.activeElement))
      document.activeElement.blur();
  };
  /** Tab по кругу внутри плашки */
  const trap = (e: KeyboardEvent): void => {
    const list = focusables(plate);
    const i = list.indexOf(document.activeElement as HTMLElement);
    const to =
      i < 0
        ? e.shiftKey
          ? list.length - 1
          : 0
        : !e.shiftKey && i === list.length - 1
          ? 0
          : e.shiftKey && i === 0
            ? list.length - 1
            : -1;
    if (to < 0) return;
    e.preventDefault();
    list[to].focus();
  };

  // ловим раньше сцены и игрового ввода: на паузе ни одна клавиша до них не доходит
  const onKey = (e: KeyboardEvent): void => {
    const typing =
      e.target instanceof HTMLTextAreaElement || (e.target instanceof HTMLInputElement && e.target.type !== 'range');
    if (!typing && e.code === 'Digit0' && !e.repeat) toggleMusic();
    else if (!typing && (e.code === 'Minus' || e.code === 'Equal')) nudgeMusic(e.code === 'Equal');
    if (!paused) return;
    e.stopPropagation();
    // в поле поиска и рецепта Ё — буква; ` и ~ — по-прежнему лаборатория
    const tilde = e.code === 'Backquote' && (!typing || e.key === '`' || e.key === '~');
    if (tilde) {
      e.preventDefault();
      if (!e.repeat) {
        if (tab === 'lab') set(false);
        else showTab('lab');
      }
      return;
    }
    if (typing && e.code !== 'Escape' && e.code !== 'Tab') return; // буквы, стрелки и Enter — в поле
    switch (e.code) {
      case 'Escape':
        e.preventDefault();
        if (!e.repeat) set(false);
        break;
      case 'KeyR':
        if (!e.repeat) arm('restart');
        break;
      case 'KeyM':
        if (!e.repeat) arm('menu');
        break;
      case 'Tab':
        trap(e);
        break;
      case 'Enter':
      case 'NumpadEnter':
        // фокус вне плашки — Enter продолжает игру; на кнопке — нажимает её
        if (!plate.contains(document.activeElement)) {
          e.preventDefault();
          set(false);
        }
        break;
      default:
        if (arrowNav(plate, e)) e.preventDefault();
    }
  };
  for (const b of plate.querySelectorAll<HTMLButtonElement>('[data-tab]'))
    b.addEventListener('click', () => {
      showTab(b.dataset.tab as Tab);
      playSound('uiClick');
    });
  btn('resume').addEventListener('click', () => set(false));
  btn('restart').addEventListener('click', () => arm('restart'));
  btn('menu').addEventListener('click', () => arm('menu'));
  const portrait = window.matchMedia('(orientation: portrait)');
  const onBlur = (): void => set(true);
  window.addEventListener('blur', onBlur);
  window.addEventListener('keydown', onKey, true);
  const offLab = onLab(renderTabs);
  renderBtns();
  return {
    gate() {
      if (consumePressed('lab')) set(true, 'lab');
      if (consumePressed('pause')) set(!paused);
      // Пока поле закрыто экраном поворота, бой и таймеры стоят. Продолжение только вручную.
      if (touch.on && portrait.matches) set(true);
      return paused;
    },
    destroy() {
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('keydown', onKey, true);
      offLab();
      window.clearTimeout(toastTimer);
      window.clearTimeout(armTimer);
      lab?.destroy();
      ov.remove();
      toast.remove();
    },
  };
}
