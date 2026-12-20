import { execSync } from 'node:child_process';
import { defineConfig, loadEnv, type Connect, type Plugin } from 'vite';
import pkg from './package.json';
import { NOINDEX, operatorFor, pageOf, PAGE_PATH, siteOrigin, unfilled, type SiteCtx } from './site/ctx';
import { createMockApi } from './site/mock/api';
import { parseRegion, staticLang, type Region } from './site/region';
import { renderStatic, sitePages } from './site/render';

// Сайт (лендинг, вход, аккаунт, рекорды, документы) и игра на /play.html — одна многостраничная сборка.
// VITE_REGION=ru|intl — региональная версия (по умолчанию intl); VITE_RELEASE=1 — релиз: без заполненных
// реквизитов оператора сборка падает; VITE_MOCK_API=1 — мок API вместо прокси на сервер :8787.

function gitCommit(): string {
  try {
    return execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
  } catch {
    return 'local';
  }
}

/** Мок API: те же пути, что у сервера; тело и cookie разбираются здесь, ответ — из site/mock/api.ts */
function mockMiddleware(region: Region): Connect.NextHandleFunction {
  const api = createMockApi({ region, log: (s) => console.log(s) });
  return (req, res) => {
    const url = new URL(req.url ?? '/', 'http://mock.local');
    const cookies = Object.fromEntries(
      (req.headers.cookie ?? '')
        .split(';')
        .map((c) => c.trim().split('='))
        .filter((p) => p[0])
        .map(([k, ...v]) => [k, decodeURIComponent(v.join('='))]),
    );
    let raw = '';
    req.on('data', (chunk) => (raw += chunk));
    req.on('end', () => {
      let body: unknown = null;
      try {
        body = raw ? JSON.parse(raw) : null;
      } catch {
        body = null;
      }
      const out = api.handle({ method: req.method ?? 'GET', path: url.pathname, query: url.searchParams, body, cookies });
      const headers: Record<string, string> = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
      if (out.setCookie) headers['Set-Cookie'] = out.setCookie;
      res.writeHead(out.status, headers);
      res.end(JSON.stringify(out.json));
    });
  };
}

function sitePlugin(o: { region: Region; ctx: SiteCtx; mock: boolean }): Plugin {
  const origin = siteOrigin(o.ctx.op);
  return {
    name: 'zombie-land-site',
    // Статическая вёрстка страниц сайта на языке региона: заголовки, Open Graph, содержимое
    transformIndexHtml: {
      order: 'pre',
      handler(html, hctx) {
        const page = pageOf(hctx.path);
        if (!page || !html.includes('<!--zl:body-->')) return html;
        const { head, body } = renderStatic(page, o.ctx);
        return html
          .replace(/<html lang="[^"]*">/, `<html lang="${o.ctx.lang}">`)
          .replace('<!--zl:head-->', head)
          .replace('<!--zl:body-->', body);
      },
    },
    configureServer(server) {
      if (o.mock) server.middlewares.use('/api', mockMiddleware(o.region));
    },
    configurePreviewServer(server) {
      if (o.mock) server.middlewares.use('/api', mockMiddleware(o.region));
    },
    // robots.txt и sitemap.xml под страницы региона; пока адрес сайта не заполнен — плейсхолдер [[DOMAIN]]
    generateBundle() {
      const pages = sitePages(o.region)
        .map(([p]) => p)
        .filter((p) => !NOINDEX.includes(p));
      const urls = pages
        .map((p) => {
          const loc = origin + PAGE_PATH[p];
          return (
            `  <url><loc>${loc}</loc>` +
            `<xhtml:link rel="alternate" hreflang="ru" href="${loc}?lang=ru"/>` +
            `<xhtml:link rel="alternate" hreflang="en" href="${loc}?lang=en"/></url>`
          );
        })
        .join('\n');
      this.emitFile({
        type: 'asset',
        fileName: 'sitemap.xml',
        source:
          `<?xml version="1.0" encoding="UTF-8"?>\n` +
          `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${urls}\n</urlset>\n`,
      });
      this.emitFile({
        type: 'asset',
        fileName: 'robots.txt',
        source: `User-agent: *\nDisallow: /api/\nDisallow: /account.html\n\nSitemap: ${origin}/sitemap.xml\n`,
      });
    },
  };
}

export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, '.', 'VITE_');
  const region = parseRegion(env.VITE_REGION);
  const release = env.VITE_RELEASE === '1';
  const mock = env.VITE_MOCK_API === '1';
  const op = operatorFor(region);

  // Релиз без реквизитов оператора — не собирается: документы с плейсхолдерами нельзя публиковать
  const missing = unfilled(op);
  if (command === 'build' && release && missing.length)
    throw new Error(
      `\n\nVITE_RELEASE=1: реквизиты оператора не заполнены в site/legal/operator.${region}.json:\n  ${missing.join(', ')}\n` +
        `Заполните плейсхолдеры [[ОПЕРАТОР: …]] (см. site/LEGAL-CHECKLIST.md) или соберите без VITE_RELEASE.\n` +
        `Release build refused: fill in the operator details first.\n`,
    );

  const build = { version: pkg.version, commit: gitCommit(), date: new Date().toISOString().slice(0, 10) };
  const ctx: SiteCtx = { lang: staticLang(region), region, op, draft: !release || missing.length > 0, build };
  const pages = sitePages(region);
  const files = [...pages.map(([, f]) => f), 'play.html'];
  const input = Object.fromEntries(files.map((f) => [f.replace(/\.html$/, '').replace(/\//g, '-'), f]));
  const proxy = mock ? undefined : { '/api': 'http://127.0.0.1:8787' };

  return {
    appType: 'mpa',
    define: {
      'import.meta.env.VITE_BUILD_VERSION': JSON.stringify(build.version),
      'import.meta.env.VITE_BUILD_COMMIT': JSON.stringify(build.commit),
      'import.meta.env.VITE_BUILD_DATE': JSON.stringify(build.date),
    },
    server: {
      // Рабочие копии субагентов и служебные папки не должны перезагружать страницу и сбивать кэш зависимостей
      watch: { ignored: ['**/.claude/**', '**/.studioigor/**', '**/dist/**', '**/dist-*/**'] },
      proxy,
    },
    preview: { proxy },
    optimizeDeps: { entries: files },
    build: { rolldownOptions: { input } },
    plugins: [sitePlugin({ region, ctx, mock })],
  };
});
