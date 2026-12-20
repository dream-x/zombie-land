import { getLang, t } from '../core/i18n';
import type { HighScore } from '../core/save';
import { keyHint } from './touch';

/** Расчёт оплаты за доставку для плашек обоих режимов */
export interface PayInfo {
  /** что везли */
  name: string;
  /** к оплате до сохранности */
  stake: number;
  /** сохранность груза, целые % */
  cargo: number;
  /** множитель премии за сохранность; null — премии нет */
  premium: number | null;
  /** выплачено */
  pay: number;
  bonus?: { label: string; value: number };
}

const fmt = (n: number): string => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Строки накладной «к оплате × сохранность (× премия) = выплачено» для <dl> */
export function payRows(p: PayInfo): string {
  const mul = p.premium === null ? '' : p.premium.toLocaleString(getLang());
  return (
    `<dt>${t('hud.cargo')}</dt><dd class="cargo-name">${esc(p.name)}</dd>` +
    `<dt>${t('hud.atStake')}</dt><dd>${fmt(p.stake)}</dd>` +
    `<dt>${t('pay.cargo')}</dt><dd>${p.cargo}%</dd>` +
    (p.premium === null ? '' : `<dt>${t('pay.premium')}</dt><dd class="premium">×${mul}</dd>`) +
    (p.bonus ? `<dt>${esc(p.bonus.label)}</dt><dd class="premium">+${fmt(p.bonus.value)}</dd>` : '') +
    `<dt>${t('pay.total')}</dt><dd class="paid">${fmt(p.pay)}</dd>`
  );
}

export interface RunPlates {
  /** короткая плашка по центру; сама гаснет через seconds */
  banner(text: string, seconds: number): void;
  /** крупный отсчёт выхода; null — спрятать */
  countdown(sec: number | null): void;
  /** груз сдан: расчёт оплаты и доска почёта */
  showBanked(s: { level: number; kills: number; pay: PayInfo; scores: HighScore[]; shown: number }): void;
  /** акт о смерти: груз утерян, к оплате сгорело */
  showDead(s: { level: number; kills: number; lost: number; name: string }): void;
  hide(): void;
  destroy(): void;
}

/** Бумажные плашки забега: баннер уровня, отсчёт выхода, итог и акт о смерти. Только показывает. */
export function createRunPlates(): RunPlates {
  const root = document.getElementById('ui')!;
  const banner = document.createElement('div');
  banner.className = 'plate run-banner';
  banner.hidden = true;
  const count = document.createElement('div');
  count.className = 'run-count';
  count.hidden = true;
  const end = document.createElement('div');
  end.className = 'plate run-end';
  end.hidden = true;
  root.append(banner, count, end);
  let bannerTimer = 0;
  let shownSec = -1;

  return {
    banner(text, seconds) {
      banner.textContent = text;
      banner.hidden = false;
      // перезапуск анимации появления
      banner.classList.remove('pop');
      void banner.offsetWidth;
      banner.classList.add('pop');
      window.clearTimeout(bannerTimer);
      bannerTimer = window.setTimeout(() => (banner.hidden = true), seconds * 1000);
    },
    countdown(sec) {
      count.hidden = sec === null;
      if (sec === null || sec === shownSec) return;
      shownSec = sec;
      count.textContent = String(sec);
      count.classList.remove('tick');
      void count.offsetWidth;
      count.classList.add('tick');
    },
    showBanked(s) {
      const score = s.pay.pay;
      // свежий рекорд — первая строка таблицы с тем же счётом и уровнем
      const mine = s.scores.findIndex((r) => r.score === score && r.level === s.level);
      const rows = s.scores
        .slice(0, s.shown)
        .map(
          (r, i) =>
            `<li class="${i === mine ? 'mine' : ''}"><b>${i + 1}</b><em>${r.name.replace(/[&<>]/g, '')}</em><span>${fmt(r.score)}</span><i>${t('level.dead.level')} ${r.level}</i></li>`,
        )
        .join('');
      end.className = 'plate run-end banked';
      end.innerHTML =
        `<div class="end-title">${t('level.banked.title', { score: fmt(score) })}</div>` +
        `<div class="end-sub">${t('level.banked.sub', { level: s.level, kills: s.kills })}</div>` +
        `<dl>${payRows(s.pay)}</dl>` +
        (rows ? `<div class="hud-label">${t('level.banked.records')}</div><ol>${rows}</ol>` : '') +
        `<div class="end-restart">${keyHint(t('level.restart'))}</div>`;
      end.hidden = false;
    },
    showDead(s) {
      end.className = 'plate run-end dead';
      end.innerHTML =
        `<div class="end-title">${t('level.dead.title')}</div>` +
        `<dl><dt>${t('level.dead.level')}</dt><dd>${s.level}</dd>` +
        `<dt>${t('level.dead.kills')}</dt><dd>${s.kills}</dd>` +
        `<dt>${t('pay.lost')}</dt><dd class="lost cargo-name">${esc(s.name)}</dd>` +
        `<dt>${t('level.dead.lost')}</dt><dd class="lost">${fmt(s.lost)}</dd></dl>` +
        `<div class="end-sub">${t('level.dead.note')}</div>` +
        `<div class="end-restart">${keyHint(t('level.restart'))}</div>`;
      end.hidden = false;
    },
    hide() {
      end.hidden = true;
      banner.hidden = true;
      count.hidden = true;
      shownSec = -1;
      window.clearTimeout(bannerTimer);
    },
    destroy() {
      window.clearTimeout(bannerTimer);
      banner.remove();
      count.remove();
      end.remove();
    },
  };
}
