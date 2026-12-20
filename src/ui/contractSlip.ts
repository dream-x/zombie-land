import tuning from '../data/tuning/contracts.json';
import { t } from '../core/i18n';
import { CONTRACT_KINDS, type Contract, type ContractKind, type Offer } from '../systems/contracts';
import './contractSlip.css';

// Пиктограммы штампов на отрывных талонах.
const marks: Record<ContractKind, string> = {
  express: 'M12 2h10m-5 0v4M3 9h6m-8 5h8m-6 5h5m2-10a10 10 0 1 1-1 13m8-12v7l5 2',
  glass: 'M6 3h20l-2 10a8 8 0 0 1-16 0zM16 21v7m-6 1h12M16 3l-3 6 6 2-3 5',
  silent: 'M4 13h5l8-7v20l-8-7H4zM22 13l7 7m0-7-7 7',
  salvage: 'M3 8l13-5 13 5v17l-13 5-13-5zM3 8l13 5 13-5m-13 5v17M10 5l13 6v6',
  sweep: 'M4 14a12 12 0 1 1 21 8v6H8v-6a12 12 0 0 1-4-8zM10 13l3 3m-3 0 3-3m6 0 3 3m-3 0 3-3m-9 12v4m4-4v4m4-4v4',
};

function icon(kind: ContractKind): string {
  return `<svg viewBox="0 0 32 32" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linejoin="round"><path d="${marks[kind]}"/></svg>`;
}

export const contractTitle = (offer: Offer): string => t(`dispatch.${offer.kind}`);

export function contractSlips(offers: Offer[], chain: number): string {
  const title = chain ? t('dispatch.series', { n: chain }) : t('dispatch.title');
  const cards = offers
    .map(
      (o, i) =>
        `<button type="button" class="dispatch-offer" data-key="Digit${i + 1}">` +
        `<span class="dispatch-icon">${icon(o.kind)}</span>` +
        `<span><b><kbd>${i + 1}</kbd>${contractTitle(o)}</b><small>${t(`dispatch.${o.kind}.task`, { n: o.target })}</small></span>` +
        `<strong>+${o.percent}%</strong></button>`,
    )
    .join('');
  return `<aside class="dispatch"><div class="dispatch-title">${title}</div>${cards}<p>${t('dispatch.note', { step: tuning.chainStep, max: tuning.chainCap })}</p></aside>`;
}

function progress(c: Contract): string {
  if (c.status !== 'active') return t(`dispatch.${c.status}`);
  switch (c.kind) {
    case 'glass':
      return `${c.progress}% / ${c.target}%`;
    case 'express':
      return `${Math.floor(c.progress / 60)}:${String(c.progress % 60).padStart(2, '0')}`;
    case 'silent':
      return t('dispatch.silent.short');
    default:
      return `${c.progress} / ${c.target}`;
  }
}

/** Прикреплён к блоку здоровья и не перекрывает цель или полосу босса. */
export function createContractSlip(parent: HTMLElement) {
  const el = document.createElement('div');
  el.className = 'dispatch-track';
  el.hidden = true;
  parent.append(el);
  let last: Contract | null = null;
  let value = '';
  return (c: Contract | null) => {
    if (!c) {
      if (last) el.hidden = true;
      last = null;
      return;
    }
    const key = `${c.status}:${c.progress}`;
    if (last === c && value === key) return;
    last = c;
    value = key;
    el.hidden = false;
    el.dataset.status = c.status;
    el.innerHTML = `${icon(c.kind)}<span>${contractTitle(c)} <b>+${c.percent}%</b></span><strong>${progress(c)}</strong>`;
  };
}

/** Книжка курьера: отмечаем только уникальные поручения из локального профиля. */
export function stampBook(stamps: readonly ContractKind[] = []): string {
  const full = stamps.length === CONTRACT_KINDS.length;
  const seals = CONTRACT_KINDS.map(
    (kind) =>
      `<div class="seal${stamps.includes(kind) ? ' issued' : ''}">${icon(kind)}<span>${t(`dispatch.${kind}`)}</span></div>`,
  ).join('');
  return (
    `<section class="stamp-book"><div class="hud-label">${t(full ? 'dispatch.master' : 'dispatch.book')} · ${stamps.length}/${CONTRACT_KINDS.length}</div>` +
    `<div class="seals">${seals}</div><p>${t(full ? 'dispatch.full' : 'dispatch.collect')}</p></section>`
  );
}
