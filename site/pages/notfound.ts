// 404: «акт о пропаже страницы». Адрес берётся из строки браузера; в статической версии — заглушка.
import type { SiteCtx } from '../ctx';
import { esc, fmt, text } from '../text';

export function renderNotFound(ctx: SiteCtx): string {
  const t = text(ctx.lang).notfound;
  const path = typeof location === 'undefined' ? '—' : location.pathname;
  return (
    `<div class="wrap"><section class="poster nf" aria-labelledby="nf-title"><h1 id="nf-title" class="band">${t.title}</h1>` +
    `<dl>${t.report.map(([k, v]) => `<dt>${k}</dt><dd>${fmt(v, { path: esc(path) })}</dd>`).join('')}</dl>` +
    `<p>${t.text}</p><div class="actions"><a class="btn" href="/">${t.home}</a>` +
    `<a class="btn btn-big" href="/play.html?lang=${ctx.lang}">${t.play}</a></div></section></div>`
  );
}
