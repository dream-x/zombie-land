import { dailyBest, type DailyRecord } from '../core/dailyRecord';
import { t } from '../core/i18n';
import type { DailyResult } from '../core/runResults';
import { dailyRoute, type DailyRoute } from '../systems/daily';
import type { Offer } from '../systems/contracts';
import { contractTitle } from './contractSlip';
import './daily.css';

const two = (n: number) => String(n).padStart(2, '0');

export function formatRaceTime(ms: number): string {
  return `${Math.floor(ms / 60000)}:${two(Math.floor(ms / 1000) % 60)}.${two(Math.floor(ms / 10) % 100)}`;
}

function dateLabel(date: string): string {
  return date.slice(8) + '.' + date.slice(5, 7);
}

export function dailyButton(record?: DailyRecord): string {
  const d = dailyRoute();
  const best = dailyBest(record, d.date);
  return (
    `<button class="daily-button" type="button"><span class="daily-date">${dateLabel(d.date)}</span>` +
    `<span><b>${t('daily.title')}</b><small>${t(`dispatch.${d.kind}`)} · ${t(`city.weather.tag.${d.weather}`)}</small></span>` +
    `<span class="daily-best">${best ? formatRaceTime(best) : t('daily.race')}<kbd>D</kbd></span></button>`
  );
}

export function dailyTicket(d: DailyRoute, offer: Offer): string {
  return (
    `<aside class="dispatch daily-ticket"><div class="dispatch-title">${t('daily.title')} · ${dateLabel(d.date)}</div>` +
    `<div class="daily-task"><b>${contractTitle(offer)}</b><p>${t(`dispatch.${offer.kind}.task`, { n: offer.target })}</p></div>` +
    `<p>${t('daily.rule')}</p><small>${t('daily.fixed')} · 00:00 UTC</small></aside>`
  );
}

export function dailyReceipt(result: DailyResult, score: number, stamp: boolean): string {
  const title = result.improved ? 'daily.record' : result.met ? 'daily.done' : 'daily.missed';
  const note = result.practice ? 'dispatch.practice' : result.met ? 'daily.local' : 'daily.retry';
  return (
    `<div class="end-title">${t(title)}</div><div class="city-stamp">${t('daily.title')} · ${result.date}</div>` +
    `<div class="race-time">${formatRaceTime(result.ms)}</div>` +
    `<dl><dt>${t('daily.best')}</dt><dd>${result.best ? formatRaceTime(result.best) : '—'}</dd>` +
    `<dt>${t('pay.total')}</dt><dd>${score.toLocaleString('ru-RU')}</dd></dl>` +
    (stamp ? `<div class="dispatch-result">${t('dispatch.new')}</div>` : '') +
    `<p>${t(note)}</p>`
  );
}
