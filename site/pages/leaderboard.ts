// Общая таблица рекордов: вкладки «Арена» и «Города» (стрелки, Home/End), ?mode= в адресе, своя строка подсвечена.
// Имена и meta — ввод игроков: всё экранируется.
import { loadAccount } from '../../src/core/account';
import { createApi, type Board, type ApiResult, type Mode, type ScoreRow } from '../api';
import type { SiteCtx } from '../ctx';
import type { Lang } from '../region';
import { esc, fmt, text } from '../text';

const api = createApi();
const MODES: Mode[] = ['arena', 'city'];

interface State {
  mode: Mode;
  boards: Partial<Record<Mode, ApiResult<Board> | 'loading'>>;
}
const state: State = { mode: 'arena', boards: {} };

export function modeFrom(search: string): Mode {
  return new URLSearchParams(search).get('mode') === 'city' ? 'city' : 'arena';
}

const nf = (lang: Lang, n: number): string => n.toLocaleString(lang === 'ru' ? 'ru-RU' : 'en-GB');

/** Где кончился поход: «город 4 · Нижнереченск» (название — из meta, если сервер его сохранил) */
function where(ctx: SiteCtx, mode: Mode, level: number, meta: Record<string, unknown>): string {
  const t = text(ctx.lang).board;
  if (mode === 'arena') return nf(ctx.lang, level);
  const city = typeof meta.city === 'string' && meta.city ? ` · ${esc(meta.city.slice(0, 32))}` : '';
  return `${fmt(t.cityCell, { n: level })}${city}`;
}

function row(ctx: SiteCtx, mode: Mode, r: Pick<ScoreRow, 'rank' | 'name' | 'score' | 'level' | 'meta' | 'me'>): string {
  const t = text(ctx.lang).board;
  return (
    `<tr${r.me ? ' class="me"' : ''}><td class="rank">${r.rank}</td>` +
    `<td class="name">${esc(r.name || t.noname)}${r.me ? `<span class="me-tag">${t.me}</span>` : ''}</td>` +
    `<td class="num">${nf(ctx.lang, r.score)}</td>` +
    `<td class="where where-col${mode === 'arena' ? ' num' : ''}">${where(ctx, mode, r.level, r.meta)}</td></tr>`
  );
}

export function renderTable(ctx: SiteCtx, mode: Mode, board: Board): string {
  const t = text(ctx.lang).board;
  if (!board.rows.length) return `<p class="board-state">${t.empty}</p>`;
  const mine = board.rows.some((r) => r.me);
  const extra =
    board.me && !mine
      ? `<tr class="gap" aria-hidden="true"><td colspan="4">⋯</td></tr>` +
        row(ctx, mode, { ...board.me, name: loadAccount()?.name ?? '', meta: {}, me: true })
      : '';
  return (
    `<table class="board-table"><caption class="visually-hidden">${t.tabs[mode]}</caption><thead><tr>` +
    `<th scope="col">${t.rank}</th><th scope="col">${t.name}</th><th scope="col" class="num">${t.score}</th>` +
    `<th scope="col" class="where-col${mode === 'arena' ? ' num' : ''}">${mode === 'arena' ? t.level : t.city}</th></tr></thead>` +
    `<tbody>${board.rows.map((r) => row(ctx, mode, r)).join('')}${extra}</tbody></table>`
  );
}

function panel(ctx: SiteCtx): string {
  const T = text(ctx.lang);
  const b = state.boards[state.mode];
  if (!b || b === 'loading') return `<p class="board-state" role="status">${T.board.loading}</p>`;
  if (!b.ok)
    return (
      `<p class="board-state" role="status">${b.code === 'unavailable' ? T.board.unavailable : T.errors.generic.replace('{message}', esc(b.message || b.code))}</p>` +
      `<button type="button" class="btn" data-retry>${T.board.retry}</button>`
    );
  return renderTable(ctx, state.mode, b.data);
}

export function renderLeaderboard(ctx: SiteCtx): string {
  const T = text(ctx.lang);
  const t = T.board;
  const tabs = MODES.map((m) => {
    const on = m === state.mode;
    return (
      `<button type="button" role="tab" class="tab" id="tab-${m}" data-mode="${m}" aria-controls="board-panel" ` +
      `aria-selected="${on}" tabindex="${on ? 0 : -1}">${t.tabs[m]}</button>`
    );
  }).join('');
  const join = loadAccount()
    ? ''
    : `<div class="board-join"><a class="btn btn-big" href="/login.html?next=/leaderboard.html">${t.join}</a></div>`;
  return (
    `<div class="wrap"><h1 class="page-title">${t.title}</h1><p class="lead">${t.lead}</p>` +
    `<section class="poster board-poster"><div class="tabs" role="tablist" aria-label="${esc(t.title)}">${tabs}</div>` +
    `<div class="board" id="board-panel" role="tabpanel" aria-labelledby="tab-${state.mode}" aria-live="polite">${panel(ctx)}</div></section>` +
    `${join}</div>`
  );
}

async function load(mode: Mode, draw: () => void): Promise<void> {
  state.boards[mode] = 'loading';
  draw();
  state.boards[mode] = await api.scores(mode, 50);
  if (state.mode === mode) draw();
}

export function mountLeaderboard(main: HTMLElement, ctx: SiteCtx): void {
  const drawPanel = (): void => {
    const p = main.querySelector<HTMLElement>('#board-panel');
    if (!p) return;
    p.setAttribute('aria-labelledby', `tab-${state.mode}`);
    p.innerHTML = panel(ctx);
    p.querySelector('[data-retry]')?.addEventListener('click', () => void load(state.mode, drawPanel));
  };
  const select = (mode: Mode, focus: boolean): void => {
    state.mode = mode;
    for (const b of main.querySelectorAll<HTMLButtonElement>('[role=tab]')) {
      const on = b.dataset.mode === mode;
      b.setAttribute('aria-selected', String(on));
      b.tabIndex = on ? 0 : -1;
      if (on && focus) b.focus();
    }
    const url = new URL(location.href);
    if (mode === 'arena') url.searchParams.delete('mode');
    else url.searchParams.set('mode', mode);
    history.replaceState(history.state, '', url);
    const b = state.boards[mode];
    if (!b || (b !== 'loading' && !b.ok)) void load(mode, drawPanel);
    else drawPanel();
  };
  const list = main.querySelector<HTMLElement>('[role=tablist]');
  list?.addEventListener('click', (e) => {
    const m = (e.target as HTMLElement).closest<HTMLElement>('[data-mode]')?.dataset.mode;
    if (m === 'arena' || m === 'city') select(m, false);
  });
  list?.addEventListener('keydown', (e) => {
    const i = MODES.indexOf(state.mode);
    const next: Record<string, number> = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: MODES.length - 1 };
    if (!(e.key in next)) return;
    e.preventDefault();
    select(MODES[(next[e.key] + MODES.length) % MODES.length], true);
  });
  main.querySelector('[data-retry]')?.addEventListener('click', () => void load(state.mode, drawPanel));
}

/** Один раз при открытии: вкладка из адреса и первая загрузка */
export async function initLeaderboard(get: () => { main: HTMLElement; ctx: SiteCtx }): Promise<void> {
  state.mode = modeFrom(location.search);
  const redraw = (): void => {
    const { main, ctx } = get();
    main.innerHTML = renderLeaderboard(ctx);
    mountLeaderboard(main, ctx);
  };
  await load(state.mode, redraw);
}
