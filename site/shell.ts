import { AUTHOR_EMAIL } from '../src/core/contact';
import { version } from '../package.json';
// Общая оболочка страниц: <head>-метаданные, шапка, подвал, баннер и центр настроек cookie. Только строки — без DOM.
import { NOINDEX, PAGE_PATH, siteOrigin, unfilled, type PageId, type SiteCtx } from './ctx';
import { STORAGE } from './legal/kit';
import { docsFor, type DocId } from './region';
import { esc, fmt, text } from './text';

type MetaKey = keyof ReturnType<typeof text>['meta'];
const metaKey = (page: PageId): MetaKey => page as MetaKey;

export function pageTitle(ctx: SiteCtx, page: PageId): { title: string; desc: string } {
  return text(ctx.lang).meta[metaKey(page)];
}

/** Метаданные для статической вёрстки: заголовок, описание, canonical, hreflang, Open Graph */
export function renderHead(ctx: SiteCtx, page: PageId): string {
  const { title, desc } = pageTitle(ctx, page);
  const origin = siteOrigin(ctx.op);
  const path = PAGE_PATH[page];
  const url = origin + path;
  const og = `${origin}/site/og-${ctx.lang}.jpg`;
  const tags = [
    `<title>${esc(title)}</title>`,
    `<meta name="description" content="${esc(desc)}" />`,
    `<meta name="theme-color" content="#0d0a14" />`,
    `<link rel="icon" type="image/svg+xml" href="/favicon.svg" />`,
    `<link rel="apple-touch-icon" href="/site/apple-touch-icon.png" />`,
  ];
  if (NOINDEX.includes(page)) tags.push(`<meta name="robots" content="noindex" />`);
  else
    tags.push(
      `<link rel="canonical" href="${esc(url)}" />`,
      `<link rel="alternate" hreflang="ru" href="${esc(url)}?lang=ru" />`,
      `<link rel="alternate" hreflang="en" href="${esc(url)}?lang=en" />`,
      `<link rel="alternate" hreflang="x-default" href="${esc(url)}" />`,
    );
  tags.push(
    `<meta property="og:type" content="website" />`,
    `<meta property="og:site_name" content="Zombie Land" />`,
    `<meta property="og:title" content="${esc(title)}" />`,
    `<meta property="og:description" content="${esc(desc)}" />`,
    `<meta property="og:url" content="${esc(url)}" />`,
    `<meta property="og:image" content="${esc(og)}" />`,
    `<meta property="og:image:width" content="1200" />`,
    `<meta property="og:image:height" content="630" />`,
    `<meta property="og:locale" content="${ctx.lang === 'ru' ? 'ru_RU' : 'en_US'}" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
  );
  return tags.join('\n    ');
}

export function docHref(doc: DocId): string {
  return PAGE_PATH[doc];
}

function header(ctx: SiteCtx, page: PageId): string {
  const t = text(ctx.lang).nav;
  const cur = (p: PageId) => (p === page ? ' aria-current="page"' : '');
  return (
    `<a class="skip" href="#main">${t.skip}</a>` +
    `<header class="top"><div class="wrap top-row">` +
    `<a class="logo" href="/" aria-label="${esc(t.home)}"${cur('landing')}><span>Zombie</span><span>Land</span></a>` +
    `<a class="beta" href="/changelog.html?lang=${ctx.lang}" aria-label="${t.changes} ${version}" title="${ctx.lang === 'ru' ? 'Игра в разработке: возможны ошибки и сброс рекордов' : 'Work in progress: expect bugs and score resets'}">${ctx.lang === 'ru' ? 'Бета' : 'Beta'} ${version}</a>` +
    `<nav class="nav" aria-label="${esc(t.menu)}">` +
    `<a class="nav-play" href="/play.html?lang=${ctx.lang}">${t.play}</a>` +
    `<a href="/leaderboard.html"${cur('leaderboard')}>${t.scores}</a>` +
    `<a href="/changelog.html?lang=${ctx.lang}"${cur('changelog')}>${t.changes}</a>` +
    `<a href="/login.html" data-account${cur('login')}${cur('account')}>${t.login}</a>` +
    `<button type="button" class="nav-lang" data-lang aria-label="${esc(t.langLabel)}" lang="${ctx.lang === 'ru' ? 'en' : 'ru'}">${t.langSwitch}</button>` +
    `</nav></div></header>`
  );
}

function footer(ctx: SiteCtx): string {
  const t = text(ctx.lang);
  const f = t.footer;
  const docs = docsFor(ctx.region)
    .map((d) => `<li><a href="${docHref(d)}">${t.legal.names[d]}</a></li>`)
    .join('');
  const date = ctx.build.date ? new Date(ctx.build.date).toLocaleDateString(ctx.lang === 'ru' ? 'ru-RU' : 'en-GB') : '';
  return (
    `<footer class="foot"><div class="wrap foot-grid">` +
    `<div class="foot-logo" aria-hidden="true">Zombie Land</div>` +
    `<nav class="foot-docs" aria-label="${esc(f.docs)}"><ul>${docs}` +
    `<li><button type="button" class="linklike" data-cookie-settings>${f.cookieSettings}</button></li></ul></nav>` +
    `<div class="foot-notes">` +
    `<p class="foot-author"><a href="mailto:${AUTHOR_EMAIL}">${t.nav.contact} · ${AUTHOR_EMAIL}</a></p>` +
    `<p>${f.made} ${f.age}</p>` +
    `<p>${f.music} ${f.fonts}</p>` +
    (unfilled(ctx.op).length ? '' : `<p>${fmt(f.operator, { name: esc(ctx.op.name) })}</p>`) +
    `<p class="foot-build"><a href="/changelog.html?lang=${ctx.lang}">${t.nav.changes}</a> · ${fmt(f.build, { v: esc(ctx.build.version), c: esc(ctx.build.commit), d: date })}</p>` +
    `</div></div></footer>`
  );
}

/** Вся видимая страница: шапка, <main> с содержимым страницы, подвал */
export function renderShell(ctx: SiteCtx, page: PageId, main: string): string {
  return `${header(ctx, page)}<main id="main" class="page-${page}" tabindex="-1">${main}</main>${footer(ctx)}`;
}

/** Две равноценные кнопки ответа — одинаковые в баннере и в окне настроек */
function answerButtons(ctx: SiteCtx, current: boolean | null, type: 'button' | 'submit'): string {
  const c = text(ctx.lang).cookie;
  const on = (all: boolean) =>
    current === all ? ' aria-pressed="true"' : current === null ? '' : ' aria-pressed="false"';
  return (
    `<button type="${type}" class="btn" value="all" data-cookie="all"${on(true)}>${c.accept}</button>` +
    `<button type="${type}" class="btn" value="necessary" data-cookie="necessary"${on(false)}>${c.necessaryOnly}</button>`
  );
}

/** Баннер: «Согласен» и «Только необходимые» — равноценные, ссылка на политику и на настройки. Одинаковый в обеих версиях */
export function renderBanner(ctx: SiteCtx): string {
  const c = text(ctx.lang).cookie;
  return (
    `<section class="cookie-banner" role="region" aria-labelledby="cookie-title">` +
    `<h2 id="cookie-title">${c.title}</h2>` +
    `<p>${c.text}</p>` +
    `<div class="cookie-actions">${answerButtons(ctx, null, 'button')}` +
    `<button type="button" class="linklike" data-cookie="settings">${c.settings}</button></div></section>`
  );
}

/** Окно «Настройки cookie»: текущий ответ, что хранится в каждой категории, те же две кнопки */
export function renderCookieCenter(ctx: SiteCtx, choice: { all: boolean; at: string } | null): string {
  const c = text(ctx.lang).cookie;
  const date = choice?.at
    ? new Date(choice.at).toLocaleString(ctx.lang === 'ru' ? 'ru-RU' : 'en-GB', {
        dateStyle: 'medium',
        timeStyle: 'short',
      })
    : '';
  const status = choice
    ? fmt(c.current, { choice: choice.all ? c.accept : c.necessaryOnly, date: esc(date) })
    : c.noChoice;
  const keys = STORAGE.map((r) => `<li><code>${r.key}</code> — ${r.short[ctx.lang]}</li>`).join('');
  return (
    `<dialog class="cookie-center" aria-labelledby="cc-title">` +
    `<form method="dialog" class="cc-form">` +
    `<h2 id="cc-title" class="band">${c.centerTitle}</h2>` +
    `<p class="cc-status" role="status">${status}</p>` +
    `<div class="cc-row"><div><h3>${c.necessary}</h3><p>${c.necessaryText}</p><ul class="cc-keys">${keys}</ul></div>` +
    `<span class="cc-always">${c.necessaryOn}</span></div>` +
    `<div class="cc-row"><div><h3>${c.optional}</h3><p>${c.optionalText}</p></div>` +
    `<span class="cc-always cc-optional">${choice?.all ? c.optionalOn : c.optionalOff}</span></div>` +
    `<p class="cc-policy">${c.policy}</p>` +
    `<div class="cc-actions">${answerButtons(ctx, choice ? choice.all : null, 'submit')}` +
    `<button type="submit" class="btn btn-ghost" value="close">${c.close}</button></div>` +
    `</form></dialog>`
  );
}
