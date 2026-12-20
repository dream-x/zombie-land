// Аккаунт: имя в таблице, согласия (новые редакции документов, письма), выгрузка данных, выход, удаление.
import { clearAccount, saveAccount } from '../../src/core/account';
import { NAME_MAX, randomNickname } from '../../src/core/nickname';
import { createApi, consentField, type ConsentUpdate, type SiteConfig, type User } from '../api';
import { openCookieCenter } from '../boot';
import type { SiteCtx } from '../ctx';
import { requiredConsents, resolveRegion } from '../region';
import { errorText, esc, fmt, text } from '../text';

const api = createApi();

interface State {
  phase: 'loading' | 'out' | 'down' | 'in' | 'deleted';
  user: User | null;
  config: SiteConfig | null;
  busy: string;
  /** сообщения по блокам: name, consent, data, delete */
  ok: Record<string, string>;
  err: Record<string, string>;
  focus: string;
  /** ник в поле, ещё не сохранённый («Другой ник» или ввод); null — показывать сохранённый */
  draft: string | null;
}
const state: State = { phase: 'loading', user: null, config: null, busy: '', ok: {}, err: {}, focus: '', draft: null };

const msg = (cls: string, html: string | undefined, role = 'status', id = ''): string =>
  html ? `<p class="msg ${cls}" role="${role}"${id ? ` id="${id}"` : ''}>${html}</p>` : '';

export function renderAccount(ctx: SiteCtx): string {
  const T = text(ctx.lang);
  const t = T.account;
  const head = `<div class="wrap"><h1 class="page-title" tabindex="-1" data-focus="title">${t.title}</h1>`;
  if (state.phase === 'loading') return `${head}<p class="lead" role="status">${t.loading}</p></div>`;
  if (state.phase === 'down') return `${head}${msg('msg-error', T.errors.unavailable, 'alert')}<p class="lead">${t.local}</p></div>`;
  if (state.phase === 'deleted')
    return `${head}<div class="poster sheet"><div class="sheet-body">${msg('msg-ok', t.deleted)}<div class="actions"><a class="btn" href="/">${T.notfound.home}</a><a class="btn btn-big" href="/play.html?lang=${ctx.lang}">${T.nav.play}</a></div></div></div></div>`;
  if (state.phase === 'out' || !state.user)
    return `${head}<div class="poster sheet"><div class="sheet-body"><p>${t.signedOut}</p><div class="actions"><a class="btn btn-big" href="/login.html?next=/account.html">${T.nav.login}</a></div></div></div></div>`;

  const u = state.user;
  const nameMax = state.config?.features?.nameMax ?? NAME_MAX;
  const busy = (k: string) => (state.busy === k ? ' disabled aria-busy="true"' : state.busy ? ' disabled' : '');
  const region = resolveRegion(ctx.region, state.config?.region).region;
  const fromServer = (state.config?.features?.requiredConsents ?? []).map(consentField).filter((f) => f !== null);
  const required = fromServer.length ? [...new Set(fromServer)] : requiredConsents(region);
  const L = T.login;

  const consentBlock = u.needsConsent
    ? `<section class="poster" aria-labelledby="acc-consent"><h2 id="acc-consent" class="band">${t.consentTitle}</h2><form class="sheet-body" data-form="consent" novalidate>` +
      `<p>${t.consentText}</p>${msg('msg-error', state.err.consent, 'alert')}<fieldset class="checks"><legend class="visually-hidden">${t.consentTitle}</legend>` +
      required.map((f) => `<label class="check"><input type="checkbox" name="${f}" required /><span>${L[f]}</span></label>`).join('') +
      `</fieldset><button type="submit" class="btn"${busy('consent')}>${t.consentSave}</button></form></section>`
    : '';
  const marketingBlock =
    state.config?.features?.marketingConsent === true
      ? `<section class="poster" aria-labelledby="acc-mail"><h2 id="acc-mail" class="band band-ink">${t.marketingTitle}</h2><div class="sheet-body">` +
        `${msg('msg-ok', state.ok.marketing)}${msg('msg-error', state.err.marketing, 'alert')}` +
        `<label class="check"><input type="checkbox" data-marketing${u.marketing ? ' checked' : ''}${busy('marketing')} /><span>${t.marketing}</span></label></div></section>`
      : '';

  return (
    `${head}<div class="split"><div class="stack">` +
    // имя
    `<section class="poster" aria-labelledby="acc-name"><h2 id="acc-name" class="band">${esc(u.name || T.board.noname)}</h2>` +
    `<form class="sheet-body" data-name-form novalidate>` +
    `<div class="field"><span class="field-label">${t.email}</span><p class="acc-email">${esc(u.email)}</p></div>` +
    `${msg('msg-ok', state.ok.name)}${msg('msg-error', state.err.name, 'alert', 'name-error')}` +
    `<div class="field"><label class="field-label" for="acc-name-input">${t.name}</label>` +
    `<div class="name-row"><input class="input" id="acc-name-input" name="name" maxlength="${nameMax}" value="${esc(state.draft ?? u.name)}" autocomplete="nickname" spellcheck="false" required aria-describedby="acc-name-hint${state.err.name ? ' name-error' : ''}" />` +
    `<button type="button" class="btn btn-ghost btn-small" data-reroll${busy('reroll')}>${t.reroll}</button></div>` +
    `<span class="muted" id="acc-name-hint">${fmt(t.nameHint, { max: nameMax })}</span></div>` +
    `<div class="actions"><button type="submit" class="btn"${busy('name')}>${t.saveName}</button>` +
    `<button type="button" class="btn btn-ghost" data-logout${busy('logout')}>${t.logout}</button></div>` +
    `${msg('msg-error', state.err.logout, 'alert')}</form></section>` +
    consentBlock +
    marketingBlock +
    `</div><div class="stack">` +
    // данные
    `<section class="poster" aria-labelledby="acc-data"><h2 id="acc-data" class="band band-ink">${t.dataTitle}</h2><div class="sheet-body">` +
    `<p>${t.dataText}</p>${msg('msg-ok', state.ok.data)}${msg('msg-error', state.err.data, 'alert')}` +
    `<div class="actions"><button type="button" class="btn" data-export${busy('export')}>${t.export}</button>` +
    `<button type="button" class="btn btn-ghost" data-acc-cookies>${t.cookies}</button></div>` +
    `<p class="muted">${t.local}</p></div></section>` +
    // удаление
    `<section class="poster danger" aria-labelledby="acc-delete"><h2 id="acc-delete" class="band">${t.deleteTitle}</h2>` +
    `<form class="sheet-body" data-form="delete" novalidate><p>${t.deleteText}</p>${msg('msg-error', state.err.delete, 'alert', 'delete-error')}` +
    `<div class="field"><label class="field-label" for="acc-delete-email">${t.deleteEmail}</label>` +
    `<input class="input" id="acc-delete-email" type="email" name="email" autocomplete="off" required${state.err.delete ? ' aria-invalid="true" aria-describedby="delete-error"' : ''} /></div>` +
    `<button type="submit" class="btn btn-big"${busy('delete')}>${state.busy === 'delete' ? t.deleting : t.delete}</button></form></section>` +
    `</div></div>` +
    `<p class="doc-others"><a href="/leaderboard.html">${T.landing.joinBoard}</a> · <a href="/legal/privacy.html">${T.legal.names.privacy}</a></p></div>`
  );
}

function download(name: string, data: unknown): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export function mountAccount(main: HTMLElement, ctx: SiteCtx): void {
  const T = text(ctx.lang);
  const redraw = (focus = ''): void => {
    main.innerHTML = renderAccount(ctx);
    state.focus = focus;
    mountAccount(main, ctx);
  };
  if (state.focus) {
    main.querySelector<HTMLElement>(state.focus)?.focus();
    state.focus = '';
  }
  const clear = (): void => {
    state.ok = {};
    state.err = {};
  };
  const lost = (code: string): boolean => {
    if (code !== 'unauthorized') return false;
    clearAccount();
    state.phase = 'out';
    redraw('[data-focus=title]');
    return true;
  };

  main.querySelector<HTMLFormElement>('[data-name-form]')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (state.busy) return;
    clear();
    const name = (main.querySelector<HTMLInputElement>('#acc-name-input')?.value ?? '').trim();
    state.busy = 'name';
    redraw();
    const r = await api.rename(name);
    state.busy = '';
    if (r.ok) {
      state.user = { ...state.user!, ...r.data.user };
      state.draft = null;
      saveAccount({ id: state.user.id, name: state.user.name }); // игра и шапка покажут новый ник
      const link = document.querySelector<HTMLAnchorElement>('[data-account]');
      if (link) link.textContent = state.user.name;
      state.ok.name = T.account.nameSaved;
    } else if (lost(r.code)) return;
    else state.err.name = errorText(ctx.lang, r.code, r.message, r.extra);
    redraw('#acc-name-input');
  });
  const nameInput = main.querySelector<HTMLInputElement>('#acc-name-input');
  nameInput?.addEventListener('input', () => (state.draft = nameInput.value));
  // «Другой ник»: новый случайный ник в поле; сохраняется обычной кнопкой — свой ник случайно не потеряется
  main.querySelector('[data-reroll]')?.addEventListener('click', () => {
    if (state.busy) return;
    clear();
    const max = state.config?.features?.nameMax ?? NAME_MAX;
    let next = randomNickname(ctx.lang, undefined, max);
    for (let i = 0; i < 5 && next === (nameInput?.value ?? ''); i++) next = randomNickname(ctx.lang, undefined, max);
    state.draft = next;
    state.ok.name = T.account.rerolled;
    redraw('#acc-name-input');
  });

  const consent = async (body: ConsentUpdate, key: string, okText: string): Promise<void> => {
    if (state.busy) return;
    clear();
    state.busy = key;
    redraw();
    const r = await api.consent(body);
    state.busy = '';
    if (r.ok) {
      state.user = { ...state.user!, ...r.data.user };
      state.ok[key] = okText;
    } else if (lost(r.code)) return;
    else state.err[key] = errorText(ctx.lang, r.code, r.message, r.extra);
    redraw('[data-focus=title]');
  };
  main.querySelector<HTMLFormElement>('[data-form=consent]')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const boxes = [...main.querySelectorAll<HTMLInputElement>('[data-form=consent] input[type=checkbox]')];
    if (boxes.some((b) => !b.checked)) {
      state.err.consent = errorText(ctx.lang, 'consent_required');
      return redraw('[data-form=consent] input');
    }
    const body: ConsentUpdate = {};
    for (const b of boxes) if (b.name === 'terms' || b.name === 'privacy' || b.name === 'pd') body[b.name] = true;
    void consent(body, 'consent', T.account.consentSaved);
  });
  main.querySelector<HTMLInputElement>('[data-marketing]')?.addEventListener('change', (e) => {
    void consent({ marketing: (e.target as HTMLInputElement).checked }, 'marketing', T.account.marketingSaved);
  });

  main.querySelector('[data-export]')?.addEventListener('click', async () => {
    if (state.busy) return;
    clear();
    state.busy = 'export';
    redraw();
    const r = await api.exportData();
    state.busy = '';
    if (r.ok) {
      download(`zombie-land-data-${new Date().toISOString().slice(0, 10)}.json`, r.data);
      state.ok.data = T.account.exported;
    } else if (lost(r.code)) return;
    else state.err.data = errorText(ctx.lang, r.code, r.message, r.extra);
    redraw('[data-export]');
  });
  main.querySelector('[data-acc-cookies]')?.addEventListener('click', () => openCookieCenter(ctx));
  main.querySelector('[data-logout]')?.addEventListener('click', async () => {
    if (state.busy) return;
    clear();
    state.busy = 'logout';
    redraw();
    const result = await api.logout();
    state.busy = '';
    if (!result.ok && result.code !== 'unauthorized') {
      state.err.logout = T.account.logoutFailed;
      redraw('[data-logout]');
      return;
    }
    clearAccount();
    location.assign('/');
  });

  main.querySelector<HTMLFormElement>('[data-form=delete]')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (state.busy) return;
    clear();
    const email = (main.querySelector<HTMLInputElement>('#acc-delete-email')?.value ?? '').trim();
    if (!email || email.toLowerCase() !== state.user?.email.toLowerCase()) {
      state.err.delete = errorText(ctx.lang, 'confirm_mismatch');
      return redraw('#acc-delete-email');
    }
    state.busy = 'delete';
    redraw();
    const r = await api.deleteAccount(email);
    state.busy = '';
    if (r.ok) {
      clearAccount();
      state.phase = 'deleted';
      state.user = null;
      return redraw('[data-focus=title]');
    }
    if (lost(r.code)) return;
    state.err.delete = errorText(ctx.lang, r.code, r.message, r.extra);
    redraw('#acc-delete-email');
  });
}

/** Один раз при открытии: кто вошёл и какие правила у сервера. get() — текущие <main> и язык (их меняет переключатель языка) */
export async function initAccount(get: () => { main: HTMLElement; ctx: SiteCtx }): Promise<void> {
  const [me, cfg] = await Promise.all([api.me(), api.config()]);
  const { main, ctx } = get();
  if (cfg.ok) state.config = cfg.data;
  if (!me.ok) state.phase = me.code === 'unavailable' ? 'down' : 'out';
  else if (!me.data.user) {
    clearAccount();
    state.phase = 'out';
  } else {
    state.user = me.data.user;
    state.phase = 'in';
    saveAccount({ id: me.data.user.id, name: me.data.user.name });
  }
  main.innerHTML = renderAccount(ctx);
  mountAccount(main, ctx);
  // шапка: имя вошедшего или «Войти»
  const link = document.querySelector<HTMLAnchorElement>('[data-account]');
  if (link) {
    link.textContent = state.user?.name || text(ctx.lang).nav[state.user ? 'account' : 'login'];
    link.href = state.user ? '/account.html' : '/login.html';
  }
}
