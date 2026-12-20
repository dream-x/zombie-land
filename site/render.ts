// Статическая вёрстка страниц для сборки (vite.config.ts): то, что видят поисковики, превью соцсетей и посетители
// без скриптов. Тот же код рисует страницы в браузере, так что статика и живая страница не расходятся.
import { fileOf, pagesFor, type PageId, type SiteCtx } from './ctx';
import { renderAccount } from './pages/account';
import { renderLanding } from './pages/landing';
import { renderChangelog } from './pages/changelog';
import { renderLeaderboard } from './pages/leaderboard';
import { renderLegal } from './pages/legal';
import { renderLogin } from './pages/login';
import { renderNotFound } from './pages/notfound';
import type { Region } from './region';
import { renderHead, renderShell } from './shell';

const RENDER: Partial<Record<PageId, (ctx: SiteCtx) => string>> = {
  landing: renderLanding,
  login: renderLogin,
  account: renderAccount,
  leaderboard: renderLeaderboard,
  changelog: renderChangelog,
  terms: renderLegal('terms'),
  privacy: renderLegal('privacy'),
  cookies: renderLegal('cookies'),
  consent: renderLegal('consent'),
  notfound: renderNotFound,
};

/** Страницы, которые собираются для региона: [страница, html-файл] */
export function sitePages(region: Region): [PageId, string][] {
  return pagesFor(region)
    .filter((p) => RENDER[p])
    .map((p) => [p, fileOf(p)]);
}

export function renderStatic(page: PageId, ctx: SiteCtx): { head: string; body: string } {
  const render = RENDER[page];
  const main = render ? render(ctx) : '';
  return {
    head: renderHead(ctx, page),
    body: `<div id="site" data-lang="${ctx.lang}" data-page="${page}">${renderShell(ctx, page, main)}</div>`,
  };
}
