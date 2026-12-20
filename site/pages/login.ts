// Вход по email в два шага: адрес и галочки согласий → код из письма. Защита от двойной отправки,
// таймер повторной отправки (по retryAfter сервера), понятные ошибки на языке страницы.
import { clearAccount, loadAccount, saveAccount } from '../../src/core/account';
import { cleanCode, consentField, createApi, isCode, isEmail, type Consent, type SiteConfig } from '../api';
import type { SiteCtx } from '../ctx';
import { requiredConsents, resolveRegion, versionMismatches, type ConsentField } from '../region';
import { errorText, esc, fmt, text } from '../text';

const api = createApi();
const RESEND_SEC = 60;

interface State {
  step: 'email' | 'code' | 'already';
  email: string;
  /** введённый код остаётся в поле после ошибки: опечатку в одной цифре проще поправить */
  code: string;
  boxes: Record<ConsentField | 'marketing', boolean>;
  busy: boolean;
  error: string;
  /** галочки, которые сервер или форма отметили как пропущенные */
  invalid: string[];
  info: string;
  resendAt: number;
  config: SiteConfig | null;
  notes: string[];
  name: string;
  focus: string;
}
const state: State = {
  step: 'email',
  email: '',
  code: '',
  boxes: { terms: false, privacy: false, pd: false, marketing: false },
  busy: false,
  error: '',
  invalid: [],
  info: '',
  resendAt: 0,
  config: null,
  notes: [],
  name: '',
  focus: '',
};

/** Обязательные галочки: как скажет сервер, иначе — по региону сборки */
function fields(ctx: SiteCtx): ConsentField[] {
  const fromServer = state.config?.features?.requiredConsents;
  if (Array.isArray(fromServer)) {
    const mapped = fromServer.map(consentField).filter((f): f is ConsentField => f !== null);
    if (mapped.length) return [...new Set(mapped)];
  }
  return requiredConsents(resolveRegion(ctx.region, state.config?.region).region);
}
const codeLength = (): number => state.config?.features?.codeLength ?? 6;
const codeMinutes = (): number => Math.round((state.config?.features?.codeTtlSec ?? 600) / 60);
const marketingOn = (): boolean => state.config?.features?.marketingConsent === true;

/** Куда вернуться после входа: только свои пути (не //host и не javascript:) */
export function safeNext(raw: string | null): string {
  return raw && /^\/(?!\/)[\w\-./?=&%]*$/.test(raw) ? raw : '/account.html';
}

const msg = (cls: string, html: string, role = 'status'): string => (html ? `<p class="msg ${cls}" role="${role}">${html}</p>` : '');

export function renderLogin(ctx: SiteCtx): string {
  const t = text(ctx.lang).login;
  const notes = state.notes.map((n) => msg('msg-info', esc(n))).join('');
  let body: string;
  if (state.step === 'already') {
    body =
      `<h2 class="band band-ink" tabindex="-1" data-focus="title">${t.title}</h2><div class="sheet-body">` +
      msg('msg-ok', fmt(t.already, { name: esc(state.name) })) +
      `<div class="actions"><a class="btn" href="/account.html">${t.toAccount}</a>` +
      `<a class="btn btn-big" href="/play.html?lang=${ctx.lang}">${t.toPlay}</a></div></div>`;
  } else if (state.step === 'email') {
    const box = (f: ConsentField | 'marketing', label: string, required: boolean) => {
      const bad = state.invalid.includes(f);
      return (
        `<label class="check"><input type="checkbox" name="${f}"${state.boxes[f] ? ' checked' : ''}${required ? ' required aria-required="true"' : ''}` +
        `${bad ? ' aria-invalid="true" aria-describedby="login-error"' : ''} />` +
        `<span>${label}${required ? ` <span class="req">(${t.required})</span>` : ''}</span></label>`
      );
    };
    body =
      `<h2 class="band" tabindex="-1" data-focus="title">${t.title}</h2><form class="sheet-body" novalidate data-form="email">` +
      `<p>${t.lead}</p>${notes}` +
      msg('msg-error', state.error, 'alert').replace('<p ', '<p id="login-error" ') +
      `<div class="field"><label class="field-label" for="login-email">${t.email}</label>` +
      `<input class="input" id="login-email" type="email" name="email" autocomplete="email" inputmode="email" required ` +
      `placeholder="${esc(t.emailPh)}" value="${esc(state.email)}"${state.invalid.includes('email') ? ' aria-invalid="true" aria-describedby="login-error"' : ''} /></div>` +
      `<fieldset class="checks"><legend class="visually-hidden">${t.title}</legend>` +
      fields(ctx)
        .map((f) => box(f, t[f], true))
        .join('') +
      (marketingOn() ? box('marketing', t.marketing, false) : '') +
      `</fieldset><div class="actions"><button type="submit" class="btn btn-big"${state.busy ? ' disabled aria-busy="true"' : ''}>` +
      `${state.busy ? t.sending : t.send}</button></div></form>`;
  } else {
    const n = codeLength();
    body =
      `<h2 class="band band-ink" tabindex="-1" data-focus="title">${t.codeTitle}</h2><form class="sheet-body" novalidate data-form="code">` +
      `<p>${fmt(t.codeText, { email: esc(state.email), min: codeMinutes() })}</p>${notes}` +
      msg('msg-error', state.error, 'alert').replace('<p ', '<p id="login-error" ') +
      msg('msg-ok', state.info) +
      `<div class="field"><label class="field-label" for="login-code">${fmt(t.code, { n })}</label>` +
      `<input class="input code-input" id="login-code" name="code" inputmode="numeric" autocomplete="one-time-code" ` +
      `pattern="[0-9]*" maxlength="${n + 2}" value="${esc(state.code)}" required${state.error ? ' aria-invalid="true" aria-describedby="login-error"' : ''} /></div>` +
      `<div class="actions"><button type="submit" class="btn btn-big"${state.busy ? ' disabled aria-busy="true"' : ''}>` +
      `${state.busy ? t.verifying : t.verify}</button>` +
      `<button type="button" class="btn btn-ghost" data-resend disabled>${t.resend}</button></div>` +
      `<p class="muted"><button type="button" class="linklike" data-change>${t.changeEmail}</button></p></form>`;
  }
  return `<div class="wrap"><section class="poster sheet" aria-live="polite">${body}</section></div>`;
}

let timer = 0;

export function mountLogin(main: HTMLElement, ctx: SiteCtx): void {
  const t = text(ctx.lang).login;
  const redraw = (focus = ''): void => {
    state.focus = focus;
    main.innerHTML = renderLogin(ctx);
    mountLogin(main, ctx);
  };

  // фокус после смены шага или ошибки: заголовок шага, поле с ошибкой или поле кода
  if (state.focus) {
    const target =
      state.focus === 'title' ? main.querySelector<HTMLElement>('[data-focus=title]') : main.querySelector<HTMLElement>(state.focus);
    target?.focus();
    if (target instanceof HTMLInputElement && target.name === 'code') target.select(); // новый ввод заменит старый код
    state.focus = '';
  }

  const resend = main.querySelector<HTMLButtonElement>('[data-resend]');
  window.clearInterval(timer);
  if (resend) {
    const tick = (): void => {
      const left = Math.ceil((state.resendAt - Date.now()) / 1000);
      resend.disabled = left > 0 || state.busy;
      resend.textContent = left > 0 ? fmt(t.resendIn, { s: left }) : t.resend;
      if (left <= 0) window.clearInterval(timer);
    };
    tick();
    timer = window.setInterval(tick, 1000);
  }

  const form = main.querySelector<HTMLFormElement>('form[data-form]');
  form?.addEventListener('change', (e) => {
    const el = e.target as HTMLInputElement;
    if (el.type === 'checkbox' && el.name in state.boxes) state.boxes[el.name as keyof State['boxes']] = el.checked;
  });
  form?.addEventListener('input', (e) => {
    const el = e.target as HTMLInputElement;
    if (el.name === 'email') state.email = el.value.trim();
    if (el.name === 'code') state.code = el.value;
  });

  const send = async (): Promise<void> => {
    const consent: Consent = { terms: true, privacy: true };
    if (fields(ctx).includes('pd')) consent.pd = true;
    if (marketingOn()) consent.marketing = state.boxes.marketing;
    state.busy = true;
    redraw();
    const r = await api.requestCode(state.email, ctx.lang, consent);
    state.busy = false;
    if (r.ok) {
      state.step = 'code';
      state.code = '';
      state.error = '';
      state.invalid = [];
      state.resendAt = Date.now() + RESEND_SEC * 1000;
      return redraw('#login-code');
    }
    const retry = typeof r.extra.retryAfter === 'number' ? r.extra.retryAfter : 0;
    if (r.code === 'rate_limited' && state.step === 'code') state.resendAt = Date.now() + Math.max(retry, 5) * 1000;
    state.error = errorText(ctx.lang, r.code, r.message, r.extra);
    state.info = '';
    state.invalid =
      r.code === 'invalid_email'
        ? ['email']
        : r.code === 'consent_required' && Array.isArray(r.extra.missing)
          ? (r.extra.missing as string[]).map((m) => consentField(m) ?? m)
          : [];
    redraw(state.step === 'code' ? '#login-code' : state.invalid.includes('email') ? '#login-email' : '#login-error');
  };

  if (form?.dataset.form === 'email')
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (state.busy) return; // двойная отправка
      const missing = fields(ctx).filter((f) => !state.boxes[f]);
      const badEmail = !isEmail(state.email);
      if (badEmail || missing.length) {
        state.error = errorText(ctx.lang, badEmail ? 'invalid_email' : 'consent_required');
        state.invalid = [...(badEmail ? ['email'] : []), ...missing];
        return redraw(badEmail ? '#login-email' : '#login-error');
      }
      void send();
    });

  if (form?.dataset.form === 'code') {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (state.busy) return;
      const code = cleanCode(main.querySelector<HTMLInputElement>('#login-code')?.value ?? '');
      if (!isCode(code, codeLength())) {
        state.error = fmt(text(ctx.lang).errors.code_format, { n: codeLength() });
        state.info = '';
        return redraw('#login-code');
      }
      state.busy = true;
      redraw();
      const r = await api.verify(state.email, code);
      state.busy = false;
      if (r.ok) {
        saveAccount({ id: r.data.user.id, name: r.data.user.name });
        location.assign(safeNext(new URLSearchParams(location.search).get('next')));
        return;
      }
      state.error = errorText(ctx.lang, r.code, r.message, r.extra);
      state.info = '';
      redraw('#login-code');
    });
    resend?.addEventListener('click', () => {
      if (state.busy || Date.now() < state.resendAt) return;
      state.info = t.resent;
      state.error = '';
      void send();
    });
    main.querySelector('[data-change]')?.addEventListener('click', () => {
      state.step = 'email';
      state.error = '';
      state.info = '';
      redraw('#login-email');
    });
  }
}

/** Один раз при открытии страницы: уже вошёл? какие правила у сервера? */
export async function initLogin(get: () => { main: HTMLElement; ctx: SiteCtx }): Promise<void> {
  const [cfg, me] = await Promise.all([api.config(), loadAccount() ? api.me() : Promise.resolve(null)]);
  const { main, ctx } = get();
  const t = text(ctx.lang).login;
  if (cfg.ok) {
    state.config = cfg.data;
    // расхождения сборки и сервера видны только в черновой сборке: посетителю релиза они ничего не дают
    if (ctx.draft) {
      const reg = resolveRegion(ctx.region, cfg.data.region);
      if (reg.mismatch) state.notes.push(fmt(t.regionNote, { build: ctx.region, server: String(cfg.data.region) }));
      const diff = versionMismatches(ctx.region, cfg.data.legal);
      if (diff.length) state.notes.push(fmt(t.versionNote, { list: diff.join('; ') }));
    }
  }
  if (me?.ok && me.data.user) {
    state.step = 'already';
    state.name = me.data.user.name;
    saveAccount({ id: me.data.user.id, name: me.data.user.name });
  } else if (me?.ok) clearAccount();
  if (cfg.ok || me) {
    main.innerHTML = renderLogin(ctx);
    mountLogin(main, ctx);
  }
}
