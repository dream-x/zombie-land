// Страница документа: плашка «черновик», заголовок, редакция и дата, содержание, текст, другие документы.
import { PAGE_PATH, type SiteCtx } from '../ctx';
import { legalDoc } from '../legal/docs';
import { docsFor, docVersion, type DocId } from '../region';
import { fmt, text } from '../text';

export function docDate(iso: string, lang: SiteCtx['lang']): string {
  const d = new Date(`${iso}T00:00:00Z`);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleDateString(lang === 'ru' ? 'ru-RU' : 'en-GB', { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' });
}

export const renderLegal =
  (doc: DocId) =>
  (ctx: SiteCtx): string => {
    const T = text(ctx.lang);
    const L = T.legal;
    const d = legalDoc(doc, ctx.lang, ctx.region, ctx.op);
    const others = docsFor(ctx.region).filter((x) => x !== doc);
    const otherNav =
      `<nav class="doc-others" aria-labelledby="doc-others"><h2 id="doc-others">${L.other}</h2><ul>` +
      others.map((x) => `<li><a href="${PAGE_PATH[x]}">${L.names[x]}</a></li>`).join('') +
      `</ul></nav>`;
    // документа нет в этой версии сайта (согласие на обработку ПД — только «Россия»)
    if (!d) return `<div class="wrap"><h1 class="page-title">${L.names[doc]}</h1><p class="lead">${T.notfound.text}</p>${otherNav}</div>`;
    const v = docVersion(ctx.region, doc);
    return (
      `<div class="wrap"><article class="poster doc" aria-labelledby="doc-title">` +
      (ctx.draft ? `<div class="draft" role="note"><p>${L.draft}</p></div>` : '') +
      `<h1 id="doc-title" class="band doc-title">${d.title}</h1>` +
      `<div class="doc-meta"><p><b>${v ? fmt(L.version, { v: v.version, d: docDate(v.date, ctx.lang) }) : ''}</b></p><p>${L.edition[ctx.region]}</p></div>` +
      `<p class="doc-lead">${d.lead}</p>` +
      `<nav class="toc" aria-labelledby="toc-title"><h2 id="toc-title">${L.contents}</h2><ol>` +
      d.sections.map((s) => `<li><a href="#${s.id}">${s.h}</a></li>`).join('') +
      `</ol></nav><div class="doc-body">` +
      d.sections.map((s) => `<section aria-labelledby="${s.id}"><h2 id="${s.id}">${s.h}</h2>${s.html}</section>`).join('') +
      `</div></article>${otherNav}</div>`
    );
  };
