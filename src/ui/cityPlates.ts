import './cityPlates.css';
import type { CityScore } from '../core/cityScores';
import { t } from '../core/i18n';
import { payRows, type PayInfo } from './runPlates';
import type { DailyRoute } from '../systems/daily';
import type { DailyResult } from '../core/runResults';
import { dailyReceipt, dailyTicket } from './daily';
import { contractSlips } from './contractSlip';
import type { Offer } from '../systems/contracts';
import { touch } from '../core/input';
import { keyHint } from './touch';

export interface CityPlates {
  /** плакат-накладная перед городом: груз, получатель, адрес; игра стоит, пока его не закроют */
  briefing(s: {
    level: number;
    city: string;
    title: string;
    waybill: { cargo: string; to: string; address: string };
    lines: string[];
    objective: string;
    offers: Offer[];
    daily: DailyRoute | null;
    chain: number;
  }): void;
  /** строка цели сверху; null — спрятать */
  /** steps — подписи шагов пути, step — номер текущего (с нуля) */
  objective(text: string | null, steps?: string[], step?: number): void;
  /** короткая всплывающая строка; label — мелкий красный заголовок над ней */
  toast(text: string, seconds: number, kind?: 'note' | 'warn' | 'good', label?: string): void;
  /** строка-подсказка внизу (автомат удачи, таймеры мест); null — спрятать */
  hint(text: string | null): void;
  /** представление босса; null — убрать */
  bossIntro(b: { name: string; title: string; line: string } | null): void;
  /** груз вручён: расчёт оплаты и всего выплачено за маршрут */
  cleared(s: {
    level: number;
    city: string;
    title: string;
    lines: string[];
    pay: PayInfo;
    receipt?: { success: boolean; text: string };
    score: number;
    kills: number;
  }): void;
  daily(result: DailyResult, score: number, stamp: boolean): void;
  closed(s: {
    city: string;
    cities: number;
    score: number;
    kills: number;
    seconds: number;
    completed: number;
    bonuses: number;
    practice: boolean;
  }): void;
  /** акт о смерти: груз утерян, к оплате сгорело; score — выплачено за маршрут (рекорд) */
  dead(s: {
    title: string;
    lines: string[];
    city: string;
    level: number;
    cleared: number;
    completedContracts: number;
    kills: number;
    score: number;
    lost: number;
    cargo: string;
    scores: CityScore[];
    shown: number;
  }): void;
  /** убрать плакат (брифинг, итог, акт) и всплывающие строки */
  hide(): void;
  destroy(): void;
}

const fmt = (n: number): string => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const lines = (list: string[]): string => list.map((l) => `<p>${esc(l)}</p>`).join('');

function action(code: string, key: string, label: string): string {
  return `<button type="button" class="shift-action${touch.on ? ' tk' : ''}" data-key="${code}"><kbd>${key}</kbd>${t(`dispatch.${label}`)}</button>`;
}

/** Бумажные плакаты похода по городам: брифинг, цель, строки событий, босс, итог города и акт о смерти. Только показывает. */
export function createCityPlates(): CityPlates {
  const root = document.getElementById('ui')!;
  const make = (cls: string): HTMLDivElement => {
    const el = document.createElement('div');
    el.className = cls;
    el.hidden = true;
    root.append(el);
    return el;
  };
  const poster = make('plate city-poster');
  const goal = make('plate city-goal');
  const toast = make('plate city-toast');
  const intro = make('plate city-intro');
  const hint = make('plate city-hint');
  let toastTimer = 0;

  return {
    briefing(s) {
      poster.className = 'plate city-poster dispatch-sheet';
      poster.innerHTML =
        '<section class="dispatch-waybill">' +
        `<div class="end-title">${esc(s.title)}</div>` +
        `<div class="city-stamp">${t('city.poster.city', { level: s.level })} · ${esc(s.city)}</div>` +
        `<dl class="city-waybill"><dt>${t('hud.cargo')}</dt><dd>${esc(s.waybill.cargo)}</dd>` +
        `<dt>${t('city.waybill.to')}</dt><dd>${esc(s.waybill.to)}</dd>` +
        `<dt>${t('city.waybill.address')}</dt><dd>${esc(s.waybill.address)}</dd></dl>` +
        lines(s.lines) +
        `<div class="city-task"><span class="hud-label">${t('city.goal')}</span>${esc(s.objective)}</div>` +
        `<button type="button" class="dispatch-drive${touch.on ? ' tk' : ''}" data-key="Enter"><kbd>Enter</kbd>${t(s.daily ? 'daily.go' : 'dispatch.normal')}</button></section>` +
        (s.daily ? dailyTicket(s.daily, s.offers[0]) : contractSlips(s.offers, s.chain));
      poster.hidden = false;
    },
    objective(text, steps, step) {
      paintGoal(goal, text, steps, step);
    },
    toast(text, seconds, kind = 'note', label) {
      toast.className = `plate city-toast ${kind}`;
      toast.innerHTML = (label ? `<span class="hud-label">${esc(label)}</span>` : '') + esc(text);
      toast.hidden = false;
      void toast.offsetWidth;
      toast.classList.add('pop');
      window.clearTimeout(toastTimer);
      toastTimer = window.setTimeout(() => (toast.hidden = true), seconds * 1000);
    },
    hint(text) {
      hint.hidden = text === null;
      if (text !== null && hint.dataset.text !== text) {
        hint.dataset.text = text;
        hint.textContent = text;
      }
    },
    bossIntro(b) {
      intro.hidden = b === null;
      if (b === null) return;
      intro.innerHTML =
        `<div class="city-boss-name">${esc(b.name)}</div>` +
        `<div class="city-boss-title">${esc(b.title)}</div>` +
        `<div class="city-boss-line">«${esc(b.line)}»</div>`;
      intro.classList.remove('pop');
      void intro.offsetWidth;
      intro.classList.add('pop');
    },
    cleared(s) {
      toast.hidden = true;
      window.clearTimeout(toastTimer);
      poster.className = 'plate city-poster cleared';
      poster.innerHTML =
        `<div class="end-title">${esc(s.title)}</div>` +
        `<div class="city-stamp">${t('city.poster.city', { level: s.level })} · ${esc(s.city)}</div>` +
        lines(s.lines) +
        (s.receipt ? `<div class="dispatch-result${s.receipt.success ? '' : ' failed'}">${esc(s.receipt.text)}</div>` : '') +
        `<dl>${payRows(s.pay)}` +
        `<dt>${t('city.score')}</dt><dd>${fmt(s.score)}</dd>` +
        `<dt>${t('level.dead.kills')}</dt><dd>${s.kills}</dd></dl>` +
        `<div class="shift-actions">${action('Enter', 'Enter', 'next')}${action('KeyF', 'F', 'close')}</div>`;
      poster.hidden = false;
    },
    daily(result, score, stamp) {
      toast.hidden = true;
      window.clearTimeout(toastTimer);
      poster.className = 'plate city-poster closed';
      poster.innerHTML = dailyReceipt(result, score, stamp) +
        `<div class="shift-actions">${action('KeyR', 'R', 'retry')}${action('KeyM', 'M', 'home')}</div>`;
      poster.hidden = false;
    },
    closed(s) {
      const time = Math.floor(s.seconds / 60) + ':' + String(Math.floor(s.seconds % 60)).padStart(2, '0');
      poster.className = 'plate city-poster closed';
      poster.innerHTML =
        `<div class="end-title">${t('dispatch.closed')}</div>` +
        `<div class="city-stamp">${esc(s.city)}</div>` +
        `<dl><dt>${t('dispatch.cities')}</dt><dd>${s.cities}</dd>` +
        `<dt>${t('dispatch.count')}</dt><dd>${s.completed}</dd>` +
        `<dt>${t('dispatch.earned')}</dt><dd>+${fmt(s.bonuses)}</dd>` +
        `<dt>${t('level.dead.kills')}</dt><dd>${s.kills}</dd>` +
        `<dt>${t('dispatch.time')}</dt><dd>${time}</dd></dl>` +
        `<div class="shift-total"><span>${t('dispatch.bank')}<b>${fmt(s.score)}</b></span><i>${t('dispatch.ok')}</i></div>` +
        `<p>${t(s.practice ? 'dispatch.practice' : 'dispatch.kept')}</p>` +
        `<div class="shift-actions">${action('KeyR', 'R', 'again')}${action('KeyM', 'M', 'home')}</div>`;
      poster.hidden = false;
    },
    dead(s) {
      toast.hidden = true;
      window.clearTimeout(toastTimer);
      const mine = s.scores.findIndex((r) => r.score === s.score && r.cities === s.cleared && r.city === s.city);
      const rows = s.scores
        .slice(0, s.shown)
        .map(
          (r, i) =>
            `<li class="${i === mine ? 'mine' : ''}"><b>${i + 1}</b><em>${esc(r.name || t('menu.noname'))}</em>` +
            `<span>${fmt(r.score)}</span><i>${t('city.board.row', { cities: r.cities })}</i></li>`,
        )
        .join('');
      poster.className = 'plate city-poster dead';
      poster.innerHTML =
        `<div class="end-title">${esc(s.title)}</div>` +
        lines(s.lines) +
        `<dl><dt>${t('city.dead.city')}</dt><dd>${s.level} · ${esc(s.city)}</dd>` +
        `<dt>${t('pay.lost')}</dt><dd class="lost cargo-name">${esc(s.cargo)}</dd>` +
        `<dt>${t('level.dead.lost')}</dt><dd class="lost">${fmt(s.lost)}</dd>` +
        (s.completedContracts ? `<dt>${t('dispatch.count')}</dt><dd>${s.completedContracts}</dd>` : '') +
        `<dt>${t('city.dead.cleared')}</dt><dd>${s.cleared}</dd>` +
        `<dt>${t('level.dead.kills')}</dt><dd>${s.kills}</dd>` +
        `<dt>${t('city.score')}</dt><dd>${fmt(s.score)}</dd></dl>` +
        (rows ? `<div class="hud-label">${t('city.board.title')}</div><ol>${rows}</ol>` : '') +
        `<div class="end-restart">${keyHint(t('city.dead.restart'))}</div>`;
      poster.hidden = false;
    },
    hide() {
      poster.hidden = true;
      toast.hidden = true;
      intro.hidden = true;
      hint.hidden = true;
      window.clearTimeout(toastTimer);
    },
    destroy() {
      window.clearTimeout(toastTimer);
      poster.remove();
      goal.remove();
      toast.remove();
      intro.remove();
      hint.remove();
    },
  };
}

/** Плашка задачи с дорожкой шагов: текущий шаг выделен, пройденные зачёркнуты */
function paintGoal(goal: HTMLElement, text: string | null, steps?: string[], step = 0): void {
  goal.hidden = text === null;
  if (text === null) return;
  const key = `${text}|${step}`;
  if (goal.dataset.text === key) return;
  goal.dataset.text = key;
  const esc = (v: string): string => v.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!);
  const track = steps
    ? `<div class="goal-steps">${steps
        .map((n, i) => `<span class="${i < step ? 'done' : i === step ? 'now' : ''}">${esc(n)}</span>`)
        .join('<i>→</i>')}</div>`
    : '';
  goal.innerHTML = `<span class="hud-label">${t('city.goal')}</span>${esc(text)}${track}`;
}

/** Та же плашка задачи для «Арены» */
export function createGoalPlate(): { set(text: string | null, steps?: string[], step?: number): void; destroy(): void } {
  const goal = document.createElement('div');
  goal.className = 'plate city-goal';
  goal.hidden = true;
  document.getElementById('ui')!.append(goal);
  return { set: (text, steps, step) => paintGoal(goal, text, steps, step), destroy: () => goal.remove() };
}
