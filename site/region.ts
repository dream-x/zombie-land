// Региональные версии сайта: регион задаётся при сборке (VITE_REGION=ru|intl) и сверяется с GET /api/config.
// Здесь только чистые функции и данные — их же вызывает сборка (vite.config.ts) и тесты.

export type Lang = 'ru' | 'en';
export type Region = 'ru' | 'intl';
export type DocId = 'terms' | 'privacy' | 'cookies' | 'consent';
/** Галочки формы входа; имена полей — как в теле POST /api/auth/request */
export type ConsentField = 'terms' | 'privacy' | 'pd';

export interface DocVersion {
  version: string;
  /** дата редакции, ISO */
  date: string;
}

/**
 * Версии документов. Совпадают с конфигом сервера (REGIONS[*].legal): сервер пишет их в журнал согласий.
 * Согласие на обработку ПД («consent») есть только в версии «Россия»; у сервера это legal.pdVersion.
 */
export const DOC_VERSIONS: Record<Region, Partial<Record<DocId, DocVersion>>> = {
  intl: {
    terms: { version: '2026-11-14', date: '2026-11-14' },
    privacy: { version: '2026-11-14', date: '2026-11-14' },
    cookies: { version: '2026-11-15', date: '2026-11-15' },
  },
  ru: {
    terms: { version: '2026-11-14', date: '2026-11-14' },
    privacy: { version: '2026-11-14', date: '2026-11-14' },
    cookies: { version: '2026-11-15', date: '2026-11-15' },
    consent: { version: '2026-11-14', date: '2026-11-14' },
  },
};

export const parseRegion = (v: unknown): Region => (v === 'ru' ? 'ru' : 'intl');

/** Документы версии в порядке подвала */
export function docsFor(region: Region): DocId[] {
  return region === 'ru' ? ['terms', 'privacy', 'consent', 'cookies'] : ['terms', 'privacy', 'cookies'];
}

export function docVersion(region: Region, doc: DocId): DocVersion | null {
  return DOC_VERSIONS[region][doc] ?? null;
}

/** Обязательные галочки при входе: в России — ещё отдельное согласие на обработку персональных данных */
export function requiredConsents(region: Region): ConsentField[] {
  return region === 'ru' ? ['terms', 'privacy', 'pd'] : ['terms', 'privacy'];
}

/** Язык по умолчанию: явный ?lang= → сохранённый в профиле → «Россия» всегда ru, зарубеж — по языку браузера */
export function pickLang(o: { query: string | null; saved: Lang | null; region: Region; browser: string }): Lang {
  if (o.query === 'ru' || o.query === 'en') return o.query;
  if (o.saved) return o.saved;
  if (o.region === 'ru') return 'ru';
  return o.browser.toLowerCase().startsWith('ru') ? 'ru' : 'en';
}

/** Язык статической вёрстки (то, что видят поисковики и соцсети без скриптов) */
export const staticLang = (region: Region): Lang => (region === 'ru' ? 'ru' : 'en');

/**
 * Регион сборки сверяется с сервером. Расхождение — ошибка выкладки; до исправления действуют правила сервера:
 * он решает, какие согласия обязательны (иначе вход ответит 400).
 */
export function resolveRegion(build: Region, server: unknown): { region: Region; mismatch: boolean } {
  if (server !== 'ru' && server !== 'intl') return { region: build, mismatch: false };
  return { region: server, mismatch: server !== build };
}

export interface ServerLegal {
  termsVersion?: unknown;
  privacyVersion?: unknown;
  cookiesVersion?: unknown;
  /** согласие на обработку ПД (только «Россия»); null — документа нет */
  pdVersion?: unknown;
}

/** Какие версии документов на сайте и на сервере расходятся */
export function versionMismatches(region: Region, legal: ServerLegal | null | undefined): string[] {
  if (!legal) return [];
  const pairs: [DocId, unknown][] = [
    ['terms', legal.termsVersion],
    ['privacy', legal.privacyVersion],
    ['cookies', legal.cookiesVersion],
    ['consent', legal.pdVersion],
  ];
  const out: string[] = [];
  for (const [doc, server] of pairs) {
    const site = docVersion(region, doc)?.version;
    if (typeof server === 'string' && site && server !== site) out.push(`${doc}: ${site} ≠ ${server}`);
  }
  return out;
}
