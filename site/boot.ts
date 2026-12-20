// Запуск страницы в браузере: язык, отрисовка, шапка с аккаунтом, переключатель языка, баннер cookie.
// Статическая вёрстка (из сборки) уже на языке региона; если язык посетителя другой — страница перерисовывается.
import { loadAccount } from '../src/core/account';
import { loadProfile, saveProfile } from '../src/core/profile';
import { createChoiceSync } from './consentSync';
import { browserStore, readChoice, saveChoice } from './consent';
import { operatorFor, unfilled, type PageId, type SiteCtx } from './ctx';
import { parseRegion, pickLang, type Lang } from './region';
import { pageTitle, renderBanner, renderCookieCenter, renderShell } from './shell';
import { text } from './text';

export interface PageDef {
  id: PageId;
  render(ctx: SiteCtx): string;
  mount?(main: HTMLElement, ctx: SiteCtx): void;
  /** страница с состоянием, которое не хранится в разметке: всегда перерисовывать при запуске */
  dynamic?: boolean;
  /** один раз после первой отрисовки (запросы к серверу); get() — текущие <main> и ctx: язык мог смениться */
  init?(get: () => { main: HTMLElement; ctx: SiteCtx }): Promise<void>;
}

const env = import.meta.env as Record<string, string | boolean | undefined>;

export function clientCtx(lang?: Lang): SiteCtx {
  const region = parseRegion(env.VITE_REGION);
  const op = operatorFor(region);
  const q = new URLSearchParams(location.search).get('lang');
  return {
    lang: lang ?? pickLang({ query: q, saved: loadProfile().lang, region, browser: navigator.language ?? '' }),
    region,
    op,
    draft: env.VITE_RELEASE !== '1' || unfilled(op).length > 0,
    build: {
      version: String(env.VITE_BUILD_VERSION ?? 'dev'),
      commit: String(env.VITE_BUILD_COMMIT ?? 'dev'),
      date: String(env.VITE_BUILD_DATE ?? ''),
    },
  };
}

function setMeta(ctx: SiteCtx, page: PageId): void {
  const { title, desc } = pageTitle(ctx, page);
  document.documentElement.lang = ctx.lang;
  document.title = title;
  document.querySelector('meta[name="description"]')?.setAttribute('content', desc);
}

/** Шапка: «Войти» → имя вошедшего; язык — переключатель с перерисовкой */
function mountShell(root: HTMLElement, ctx: SiteCtx, rerender: (lang: Lang) => void): void {
  const acc = loadAccount();
  const link = root.querySelector<HTMLAnchorElement>('[data-account]');
  if (link && acc) {
    link.href = '/account.html';
    link.textContent = acc.name || text(ctx.lang).nav.account;
    link.title = text(ctx.lang).nav.account;
  }
  root.querySelector('[data-lang]')?.addEventListener('click', () => {
    const lang: Lang = ctx.lang === 'ru' ? 'en' : 'ru';
    // язык — необходимая настройка: тот же профиль, что читает игра
    saveProfile({ ...loadProfile(), lang });
    const url = new URL(location.href);
    url.searchParams.set('lang', lang);
    history.replaceState(history.state, '', url);
    rerender(lang);
    root.querySelector<HTMLButtonElement>('[data-lang]')?.focus();
  });
  for (const b of root.querySelectorAll('[data-cookie-settings]')) b.addEventListener('click', () => openCookieCenter(ctx));
}

let bannerEl: HTMLElement | null = null;

/** Баннер прикреплён к низу экрана: под ним оставляем столько же места, чтобы он не закрывал конец формы или подвал */
function hideBanner(): void {
  window.removeEventListener('resize', reserveBannerSpace);
  bannerEl?.remove();
  bannerEl = null;
  document.body.style.removeProperty('padding-bottom');
}

function reserveBannerSpace(): void {
  if (bannerEl) document.body.style.paddingBottom = `${bannerEl.offsetHeight + 32}px`;
}

function showBanner(ctx: SiteCtx): void {
  hideBanner();
  const store = browserStore();
  if (readChoice(store, ctx.region)) return;
  const wrap = document.createElement('div');
  wrap.innerHTML = renderBanner(ctx);
  const el = wrap.firstElementChild as HTMLElement;
  document.body.append(el);
  bannerEl = el;
  reserveBannerSpace();
  window.addEventListener('resize', reserveBannerSpace);
  el.addEventListener('click', (e) => {
    const action = (e.target as HTMLElement).closest<HTMLElement>('[data-cookie]')?.dataset.cookie;
    if (action === 'settings') return openCookieCenter(ctx);
    if (action !== 'all' && action !== 'necessary') return;
    answer(ctx, action === 'all');
  });
}

/** Ответ запоминается в браузере, баннер уходит; вошедшему — ещё и в журнал согласий на сервере */
function answer(ctx: SiteCtx, all: boolean): void {
  saveChoice(browserStore(), ctx.region, all);
  hideBanner();
  void syncChoice(ctx.region);
}

const syncChoice = createChoiceSync();

export function openCookieCenter(ctx: SiteCtx): void {
  const current = readChoice(browserStore(), ctx.region);
  document.querySelector('.cookie-center')?.remove();
  const wrap = document.createElement('div');
  wrap.innerHTML = renderCookieCenter(ctx, current);
  const dlg = wrap.firstElementChild as HTMLDialogElement;
  document.body.append(dlg);
  dlg.addEventListener('close', () => {
    if (dlg.returnValue === 'all' || dlg.returnValue === 'necessary') answer(ctx, dlg.returnValue === 'all');
    dlg.remove();
  });
  if (typeof dlg.showModal === 'function') dlg.showModal();
  else dlg.setAttribute('open', '');
}

export function boot(page: PageDef): void {
  const root = document.getElementById('site');
  if (!root) return;
  let cur: { main: HTMLElement; ctx: SiteCtx } | null = null;
  const draw = (ctx: SiteCtx, force: boolean): void => {
    setMeta(ctx, page.id);
    if (force) root.innerHTML = renderShell(ctx, page.id, page.render(ctx));
    root.dataset.lang = ctx.lang;
    mountShell(root, ctx, (lang) => draw(clientCtx(lang), true));
    const main = root.querySelector<HTMLElement>('main');
    if (main) {
      cur = { main, ctx };
      page.mount?.(main, ctx);
    }
    showBanner(ctx);
  };
  const ctx = clientCtx();
  // язык из ссылки (?lang=) запоминается, как и выбранный переключателем: иначе следующая страница или переход
  // после входа вернутся к языку браузера. Это та же необходимая настройка профиля, что читает игра.
  const q = new URLSearchParams(location.search).get('lang');
  if ((q === 'ru' || q === 'en') && loadProfile().lang !== q) saveProfile({ ...loadProfile(), lang: q });
  // статика уже на нужном языке — не трогаем разметку (картинки не перезагружаются); в разработке — всегда свежая
  draw(ctx, page.dynamic === true || import.meta.env.DEV || root.dataset.lang !== ctx.lang || !root.firstElementChild);
  if (cur && page.init) void page.init(() => cur!);
  void syncChoice(ctx.region);
}

