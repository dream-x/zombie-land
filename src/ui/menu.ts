import { dailyButton } from './daily';
import { refreshTouchText } from './touch';
import { stampBook } from './contractSlip';
import { version } from '../../package.json';
import { loadAccount, refreshAccount } from '../core/account';
import { loadCityScores } from '../core/cityScores';
import { setLang, t } from '../core/i18n';
import type { Lang } from '../core/params';
import { mobileGuide } from '../core/mobileGuide';
import { loadProfile, saveProfile, type GameMode } from '../core/profile';
import { playMusic, playSound } from '../core/audio';
import { consumePressed, touch } from '../core/input';
import { loadScores, NAME_MAX } from '../core/save';
import { settings } from '../core/settings';
import level from '../data/tuning/level.json';
import streak from '../data/tuning/streak.json';
import { artImage } from '../view/art';
import './menu.css';
import { createLabBadge, mountLabPanel, type LabPanel } from './lab';
import { CAST, startMenuLive } from './menuLive';
import { arrowNav, mountSettingsPanel } from './settingsPanel';

const fmt = (n: number): string => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const MODES: GameMode[] = ['arena', 'city'];
/** смена режима; из поля имени наружу проходят только те, что не нужны для набора текста */
const MODE_KEYS = ['Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];
const PASS_KEYS = ['Enter', 'Tab', 'ArrowUp', 'ArrowDown'];
/** сетка управления под кнопками: controls.<id>.key — клавиша, controls.<id> — что делает; lab — тильда */
const KEYS = ['move', 'aim', 'fire', 'weapons', 'use', 'lab', 'pause', 'music'];
/** правая колонка: доска почёта, настройки или лаборатория */
type Side = 'board' | 'settings' | 'lab';
/** «Как играть»: три колонки, в колонке — разделы: заголовок и строки [название, текст] */
const HOWTO: { title: string; rows: [string, string][] }[][] = [
  [
    {
      title: 'howto.goal',
      rows: [
        ['menu.mode.arena', 'howto.arena'],
        ['menu.mode.city', 'howto.city'],
      ],
    },
    {
      title: 'howto.zombies',
      rows: [
        ['menu.who.fatty', 'howto.fatty'],
        ['menu.who.spitter', 'howto.spitter'],
      ],
    },
  ],
  [
    {
      title: 'howto.weapons',
      rows: [
        ['weapon.crowbar', 'howto.crowbar'],
        ['weapon.shotgun', 'howto.shotgun'],
        ['weapon.uzi', 'howto.uzi'],
        ['howto.light.name', 'howto.light'],
      ],
    },
  ],
  [
    {
      title: 'howto.more',
      rows: [
        ['hud.streak', 'howto.streak'],
        ['howto.upgrades.name', 'howto.upgrades'],
        ['howto.deals.name', 'howto.deals'],
        ['howto.crates.name', 'howto.crates'],
      ],
    },
  ],
];
/** картинка у строки «Как играть» */
const ICONS: Record<string, string> = {
  'weapon.crowbar': 'w-crowbar',
  'weapon.shotgun': 'w-shotgun',
  'weapon.uzi': 'w-uzi',
  'menu.who.fatty': 'z-fatty',
  'menu.who.spitter': 'z-spitter',
  'howto.deals.name': 'deal',
  'howto.crates.name': 'crate',
};

/**
 * Стартовый плакат поверх живой размытой сцены: заголовок, ряд живых портретов, имя игрока, выбор режима,
 * личный рекорд, плашка «Лаборатория включена» (если числа изменены), «Играть», «Как играть», «Настройки»,
 * «Лаборатория» (` / Ё), язык, сетка управления; справа — доска почёта выбранного режима и статистика профиля,
 * а вместо неё — настройки (сложность, темп, тряска, свет и звук, как на паузе) или лаборатория чисел игры.
 * «Как играть» заменяет плакат памяткой. Резолвится выбранным режимом, когда игрок нажал «Играть».
 */
export function showMenu(lang: Lang): Promise<GameMode | 'daily'> {
  const root = document.getElementById('ui')!;
  const ov = document.createElement('div');
  ov.className = 'menu-ov';
  ov.innerHTML = `<canvas class="menu-bg" aria-hidden="true"></canvas><div class="plate menu"></div>`;
  root.append(ov);
  const el = ov.querySelector<HTMLElement>('.menu')!;
  const live = startMenuLive(ov.querySelector('canvas')!);
  const profile = loadProfile();
  const query = new URLSearchParams(location.search);
  const requestedLang = query.get('lang');
  let current: Lang = requestedLang === 'ru' || requestedLang === 'en' ? requestedLang : profile.lang ?? lang;
  let name = profile.name;
  const requested = query.get('mode');
  let mode: GameMode = requested === 'city' || requested === 'arena' ? requested : profile.mode;
  // вошёл на сайте — имя берётся из аккаунта (его меняют на странице аккаунта), результаты уходят в общую таблицу
  let account = loadAccount();
  const opts = settings();
  /** что в правой колонке */
  let side: Side = 'board';
  let lab: LabPanel | null = null;
  // плашка живёт между перерисовками меню: её подписка на лабораторию одна
  const badge = createLabBadge('menu');
  /** открыта памятка «Как играть»: вместо всего плаката */
  let howto = false;
  const LINK = 'style="color: inherit; font-weight: 700"';

  return new Promise((resolve) => {
    const accountLine = (): string =>
      account
        ? `${t('menu.account.in', { name: esc(account.name || t('menu.noname')) })} ` +
          `<a href="/account.html" ${LINK}>${t('menu.account.link')}</a> · <a href="/leaderboard.html" ${LINK}>${t('menu.account.board')}</a>`
        : `<a href="/login.html?next=/play.html" ${LINK}>${t('menu.account.out')}</a>`;
    const board = (): string => {
      if (mode === 'arena') {
        const rows = loadScores()
          .map(
            (r, i) =>
              `<li><b>${i + 1}</b><em>${esc(r.name || t('menu.noname'))}</em><span>${fmt(r.score)}</span><i>${t('level.dead.level')} ${r.level}</i></li>`,
          )
          .join('');
        return rows ? `<ol>${rows}</ol>` : `<div class="menu-empty">${t('menu.empty')}</div>`;
      }
      const rows = loadCityScores()
        .map(
          (r, i) =>
            `<li><b>${i + 1}</b><em>${esc(r.name || t('menu.noname'))}</em><span>${fmt(r.score)}</span>` +
            `<i>${t('city.board.row', { cities: r.cities })} · ${esc(r.city)}</i></li>`,
        )
        .join('');
      return rows ? `<ol class="city">${rows}</ol>` : `<div class="menu-empty">${t('menu.city.empty')}</div>`;
    };
    /** личный рекорд выбранного режима из профиля */
    const best = (): string => {
      const score = mode === 'arena' ? profile.bestScore : profile.bestCityScore;
      const more =
        mode === 'arena'
          ? t('menu.best.arena', { level: profile.bestLevel })
          : t('menu.best.city', { cities: profile.bestCity });
      return (
        `<div class="menu-best"><span>${t('menu.best')}</span>` +
        (score > 0 ? `<b>${fmt(score)}</b><i>${more}</i>` : `<i>${t('menu.best.none')}</i>`) +
        `</div>`
      );
    };
    const head = (): string =>
      `<div class="menu-head"><div class="menu-kicker">${t('menu.kicker')}</div>` +
      `<h1 class="menu-title">ZOMBIE LAND<a class="menu-beta" href="/changelog.html?lang=${current}" title="${current === 'ru' ? 'История обновлений' : 'Changelog'}">${t('menu.beta')} ${version}</a></h1><div class="menu-sub">${t('menu.tagline')}</div></div>`;
    const cast = (): string =>
      `<div class="menu-cast">` +
      CAST.map(
        (w) => `<figure><canvas data-who="${w}"></canvas><figcaption>${t(`menu.who.${w}`)}</figcaption></figure>`,
      ).join('') +
      `</div>`;
    const keys = (): string =>
      `<div class="menu-keys">` +
      KEYS.filter((k) => !touch.on || k !== 'music').map(
        (k) =>
          `<div${k === 'lab' ? ' class="hot"' : ''}><kbd>${t(`controls.${k}.key`)}</kbd>${t(`controls.${k}`)}</div>`,
      ).join('') +
      `</div>`;
    const main = (): string => {
      const stats =
        mode === 'arena'
          ? t('menu.stats', { runs: profile.runs, kills: fmt(profile.kills), level: profile.bestLevel })
          : t('menu.city.stats', { runs: profile.runs, kills: fmt(profile.kills), cities: profile.bestCity });
      return (
        cast() +
        `<div class="menu-cols"><section>` +
        `<label class="menu-name"><span class="hud-label">${t('menu.name')}</span>` +
        `<input maxlength="${NAME_MAX}" value="${esc(account ? account.name : name)}" placeholder="${t('menu.noname')}" spellcheck="false"${account ? ' readonly' : ''} /></label>` +
        `<div class="menu-modes">` +
        MODES.map(
          (m) =>
            `<button class="menu-mode${m === mode ? ' on' : ''}" data-mode="${m}"><b>${t(`menu.mode.${m}`)}</b>` +
            `<span>${t(`menu.mode.${m}.desc`)}</span></button>`,
        ).join('') +
        `</div>` +
        best() +
        `<div class="menu-badge-slot"></div>` +
        `<button class="menu-play">${t('menu.play')}<kbd>Enter</kbd></button>` +
        `<div class="menu-row"><button class="menu-btn menu-howto-btn">${t('menu.howto')}</button>` +
        `<button class="menu-btn menu-side-btn${side === 'settings' ? ' on' : ''}" data-side="settings" aria-pressed="${side === 'settings'}">${t('menu.settings')}</button>` +
        `<button class="menu-btn menu-side-btn menu-lab-btn${side === 'lab' ? ' on' : ''}" data-side="lab" aria-pressed="${side === 'lab'}">${t('lab.title')}<kbd>${t('controls.lab.key')}</kbd></button>` +
        `<button class="menu-btn menu-lang-btn">${current === 'ru' ? 'EN' : 'RU'}</button></div>` +
        `<div class="hud-label">${t('pause.controls')}</div>` +
        keys() +
        `</section><section>` +
        (side === 'settings'
          ? `<div class="hud-label">${t('settings.title')}</div><div class="menu-settings menu-side"></div>`
          : side === 'lab'
            ? `<div class="menu-lab menu-side"></div>`
            : `<div class="hud-label">${t(mode === 'arena' ? 'level.banked.records' : 'city.board.title')}</div>` +
            board() +
            `<div class="menu-stats">${stats}</div>` +
            (mode === 'city' ? dailyButton(profile.daily) + stampBook(profile.stamps) : '')) +
        `</section></div>` +
        `<div class="menu-foot"><span>${t('menu.hint')}</span><span class="menu-account">${accountLine()}</span></div>`
      );
    };
    const guide = (): string => {
      const phone = mobileGuide[current];
      const touchGuide = touch.on
        ? `<div class="phone-help"><div class="hud-label">${phone.title}</div><p>${phone.intro}</p>` +
          phone.controls.map(([name, desc]) => `<p><b>${name}</b>${desc}</p>`).join('') + '</div>'
        : '';
      const vars = { window: streak.window, max: streak.max };
      const row = ([title, text]: [string, string]): string => {
        const src = ICONS[title] ? artImage(ICONS[title])?.src : undefined;
        return src
          ? `<p class="ico"><img src="${src}" alt="" /><b>${t(title)}</b> ${t(text, vars)}</p>`
          : `<p><b>${t(title)}</b> ${t(text, vars)}</p>`;
      };
      return (
        `<div class="howto"><div class="howto-body">${touchGuide}<div class="howto-cols">` +
        HOWTO.map(
          (col) =>
            `<section>` +
            col.map((g) => `<div class="hud-label">${t(g.title)}</div>${g.rows.map(row).join('')}`).join('') +
            `</section>`,
        ).join('') +
        `</div><div class="howto-tilde"><kbd>\`</kbd><kbd>${t('howto.tilde.alt')}</kbd><span>${t('howto.tilde')}</span></div>` +
        `</div><button class="menu-play howto-back">${t('howto.back')}<kbd>Esc</kbd></button></div>`
      );
    };

    const render = (): void => {
      setLang(current);
      refreshTouchText();
      lab?.destroy();
      lab = null;
      el.classList.toggle('menu-howto', howto);
      el.innerHTML = head() + (howto ? guide() : main());
      live.minis([...el.querySelectorAll('canvas')]);
      if (howto) {
        const back = el.querySelector<HTMLButtonElement>('.howto-back')!;
        back.addEventListener('click', () => openHowto(false));
        back.focus({ preventScroll: true });
        el.scrollTop = 0;
        return;
      }
      const input = el.querySelector('input')!;
      input.addEventListener('input', () => (name = input.value));
      // ввод имени не должен доходить до игровых клавиш; ` в английской раскладке — настройки (Ё в русской — буква)
      input.addEventListener('keydown', (e) => {
        if (e.code === 'Backquote' && (e.key === '`' || e.key === '~')) e.preventDefault();
        else if (!PASS_KEYS.includes(e.code)) e.stopPropagation();
      });
      el.querySelector('.menu-play')!.addEventListener('click', () => play());
      el.querySelector('.daily-button')?.addEventListener('click', () => play(true));
      el.querySelector('.menu-badge-slot')!.replaceWith(badge.el);
      const box = el.querySelector<HTMLElement>('.menu-side');
      if (box) {
        if (side === 'settings') mountSettingsPanel(box, opts);
        else lab = mountLabPanel(box);
        box.addEventListener('keydown', (e) => {
          const typing =
            e.target instanceof HTMLTextAreaElement || (e.target instanceof HTMLInputElement && e.target.type !== 'range');
          if (!typing && arrowNav(box, e)) e.preventDefault();
        });
      }
      for (const b of el.querySelectorAll<HTMLButtonElement>('.menu-side-btn'))
        b.addEventListener('click', () => toggleSide(b.dataset.side as Side));
      el.querySelector('.menu-howto-btn')!.addEventListener('click', () => openHowto(true));
      el.querySelector('.menu-lang-btn')!.addEventListener('click', () => {
        current = current === 'ru' ? 'en' : 'ru';
        playSound('uiClick');
        render();
      });
      for (const b of el.querySelectorAll<HTMLButtonElement>('.menu-mode'))
        b.addEventListener('click', () => {
          mode = b.dataset.mode as GameMode;
          playSound('uiClick');
          render();
        });
      if (!name && !account && side === 'board') input.focus();
    };
    /** Правая колонка: та же кнопка ещё раз — назад к доске почёта */
    const toggleSide = (next: Side): void => {
      const was = side;
      side = side === next ? 'board' : next;
      playSound('uiClick');
      render();
      // музыка играет уже в меню, чтобы громкость настраивалась на слух
      if (side === 'settings') playMusic('main', { volume: level.musicVolume });
      // клавиатура продолжает с первой строки открытой колонки или с кнопки, которой её закрыли
      const focus =
        side === 'settings' ? '.menu-settings .seg .on' : side === 'lab' ? '.menu-lab .lab-preset' : `[data-side="${was}"]`;
      el.querySelector<HTMLElement>(focus)?.focus();
    };
    const openHowto = (open: boolean): void => {
      howto = open;
      playSound('uiClick');
      render();
    };
    const play = (daily = false): void => {
      // Enter на кнопке «Играть» приходит и нажатием, и через окно
      if (!ov.isConnected) return;
      if (account?.name) name = account.name;
      saveProfile({ ...loadProfile(), name: name.trim().slice(0, NAME_MAX), lang: current, mode });
      // Esc или `, нажатые в меню, не должны открыть паузу в первом же кадре игры
      consumePressed('pause');
      consumePressed('lab');
      window.removeEventListener('keydown', onKey);
      live.destroy();
      lab?.destroy();
      badge.destroy();
      ov.remove();
      resolve(daily ? 'daily' : mode);
    };
    const onKey = (e: KeyboardEvent): void => {
      const target = e.target as HTMLElement | null;
      if (e.code === 'Enter' && target?.closest?.('a')) return; // Enter на ссылке — переход
      if (howto) {
        // памятка закрывается любой «назад»-клавишей; Enter на ней не запускает игру
        if (['Escape', 'Enter', 'NumpadEnter', 'Backquote', 'Backspace'].includes(e.code)) {
          e.preventDefault();
          if (!e.repeat) openHowto(false);
        }
        return;
      }
      // ` (тильда, Ё) — лаборатория, как в игре; Esc закрывает открытую колонку
      if (e.code === 'Backquote' || (e.code === 'Escape' && side !== 'board')) {
        e.preventDefault();
        if (!e.repeat) toggleSide(e.code === 'Escape' ? side : 'lab');
        return;
      }
      // колонка открыта: Tab, стрелки и Enter ходят по её кнопкам и кнопкам под доской
      if (side !== 'board' && target?.closest?.('.menu-side, .menu-row')) return;
      // «Выключить» на плашке лаборатории нажимается Enter, а не запускает игру
      if (target?.closest?.('.lab-badge')) return;
      if (e.code === 'Enter' && target?.closest?.('.daily-button')) return;
      if (e.code === 'KeyD' && mode === 'city' && side === 'board' && !e.repeat) play(true);
      else if (e.code === 'Enter') play();
      else if (MODE_KEYS.includes(e.code)) {
        mode = mode === 'arena' ? 'city' : 'arena';
        e.preventDefault();
        render();
      }
    };
    window.addEventListener('keydown', onKey);
    render();
    // сервер мог завершить сессию или имя сменили на сайте: обновить строку, пока меню открыто
    if (account)
      void refreshAccount().then((fresh) => {
        if (!el.isConnected || (fresh?.id === account?.id && fresh?.name === account?.name)) return;
        account = fresh;
        render();
      });
  });
}
