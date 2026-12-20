// Контекст страницы: язык, регион, сборка, реквизиты оператора. Чистые данные — их собирает и браузер (boot.ts),
// и сборка (vite.config.ts) для статической вёрстки, которую видят поисковики и превью соцсетей.
import opIntl from './legal/operator.intl.json';
import opRu from './legal/operator.ru.json';
import type { Lang, Region } from './region';

export type Operator = Record<string, string> & { name: string; email: string; siteUrl: string };
export interface BuildInfo {
  version: string;
  commit: string;
  date: string;
}
export interface SiteCtx {
  lang: Lang;
  region: Region;
  build: BuildInfo;
  op: Operator;
  /** реквизиты не заполнены или сборка не релизная: на документах — плашка «черновик» */
  draft: boolean;
}

export type PageId =
  'landing' | 'login' | 'account' | 'leaderboard' | 'changelog' | 'terms' | 'privacy' | 'cookies' | 'consent' | 'notfound';

export const PAGE_PATH: Record<PageId, string> = {
  landing: '/',
  login: '/login.html',
  account: '/account.html',
  leaderboard: '/leaderboard.html',
  changelog: '/changelog.html',
  terms: '/legal/terms.html',
  privacy: '/legal/privacy.html',
  cookies: '/legal/cookies.html',
  consent: '/legal/consent.html',
  notfound: '/404.html',
};

/** HTML-файлы сборки по региону: согласие на обработку ПД — отдельный документ только версии «Россия» */
export function pagesFor(region: Region): PageId[] {
  const all = Object.keys(PAGE_PATH) as PageId[];
  return region === 'ru' ? all : all.filter((p) => p !== 'consent');
}

export const fileOf = (page: PageId): string => (page === 'landing' ? 'index.html' : PAGE_PATH[page].slice(1));

/** Путь запроса или файла → страница; play.html и прочее — null (не страница сайта) */
export function pageOf(path: string): PageId | null {
  const clean = path.split(/[?#]/)[0].replace(/^\/+/, '/');
  const p = clean === '/' || clean === '/index.html' ? '/' : clean.startsWith('/') ? clean : `/${clean}`;
  for (const [id, href] of Object.entries(PAGE_PATH)) if (href === p) return id as PageId;
  return null;
}

/** Страницы, которые не нужны поисковикам */
export const NOINDEX: PageId[] = ['account', 'notfound'];

export const operatorFor = (region: Region): Operator => (region === 'ru' ? opRu : opIntl) as Operator;

const PLACEHOLDER = /\[\[[^\]]*\]\]/;
function parseOrigin(value: string): string | null {
  try {
    const url = new URL(value);
    if (
      !['http:', 'https:'].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.pathname !== '/' ||
      url.search ||
      url.hash
    )
      return null;
    return url.origin;
  } catch {
    return null;
  }
}

/** Не пропускаем в релиз пустые реквизиты и некорректный адрес для sitemap. */
export function unfilled(op: Operator): string[] {
  return Object.entries(op)
    .filter(
      ([k, v]) => typeof v !== 'string' || PLACEHOLDER.test(v) || !v.trim() || (k === 'siteUrl' && !parseOrigin(v)),
    )
    .map(([k]) => k);
}

/** Адрес сайта для canonical, hreflang, Open Graph и sitemap; пока не заполнен — заметный плейсхолдер */
export function siteOrigin(op: Operator): string {
  return parseOrigin(op.siteUrl) ?? 'https://[[DOMAIN]]';
}
