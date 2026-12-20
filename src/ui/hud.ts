import { createContractSlip } from './contractSlip';
import type { Contract } from '../systems/contracts';
import { t } from '../core/i18n';

export interface HudState {
  contract?: Contract | null;
  hp: number;
  maxHp: number;
  weapon: 'crowbar' | 'shotgun' | 'uzi';
  shells: number;
  uzi: number;
  /** силы монтировки, 0..1; без поля — шкала полная */
  stamina?: number;
  score: number;
  /** подпись над счётом; без поля — та, что дали в createHud */
  scoreLabel?: string;
  mult: number;
  level: number;
  wave: number;
  waves: number;
  exitSeconds: number | null;
  /** выплата, если сдать груз прямо сейчас: на плашке выхода; без поля — score */
  pay?: number;
  /** груз курьера: сохранность в целых %, премия, что везём; без поля — груза в сцене нет (тиры) */
  cargo?: { pct: number; intact: boolean; name: string };
  /** «Доставлено N» под счётом: уже выплаченное за маршрут; без поля — строки нет */
  delivered?: number;
  /** строка под счётом; без поля — «уровень · волна» арены */
  small?: string;
  /** id взятых сделок; без поля — сделок в сцене нет */
  deals?: readonly string[];
  /** прокачка похода: готовые подписи «Кеды II»; без поля — прокачки в сцене нет */
  upgrades?: readonly string[];
  /** серия убийств: множитель следующего убийства и доля времени до сброса (1 → 0); ×1 — значок спрятан */
  streak?: { mult: number; left: number };
}

export interface Hud {
  update(s: HudState): void;
  /** щелчок пустого ствола: ячейка оружия вздрагивает */
  dryFire(weapon: 'crowbar' | 'shotgun' | 'uzi'): void;
  /** груз помят: строка груза вздрагивает; back — удар в спину, вспыхивает «В спину!» */
  dent(back: boolean): void;
  destroy(): void;
}

const fmt = (n: number): string => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');

/** Плакатный HUD поверх canvas. Только читает состояние. */
export function createHud(scoreLabel: string = t('hud.atStake')): Hud {
  const root = document.getElementById('ui')!;
  const el = document.createElement('div');
  el.className = 'hud';
  el.innerHTML = `
    <div class="plate hud-left">
      <div class="hud-label">${t('hud.health')}</div>
      <div class="hp"><div class="hp-fill"></div></div>
      <div class="hud-cargo" hidden>
        <div class="cargo-row"><span class="hud-label">${t('hud.cargo')}</span><b></b><span class="cargo-premium">${t('hud.cargo.intact')}</span><span class="cargo-back">${t('hud.cargo.back')}</span></div>
        <div class="cargo-bar"><i></i></div>
        <em></em>
      </div>
      <div class="slots">
        <div class="slot" data-w="crowbar"><b>1</b><span>${t('weapon.crowbar')}</span><i class="stam"><u></u></i></div>
        <div class="slot" data-w="shotgun"><b>2</b><span>${t('weapon.shotgun')}</span><i data-ammo="shells"></i></div>
        <div class="slot" data-w="uzi"><b>3</b><span>${t('weapon.uzi')}</span><i data-ammo="uzi"></i></div>
      </div>
      <div class="hud-deals" hidden></div>
      <div class="hud-deals hud-ups" hidden></div>
    </div>
    <div class="plate hud-right">
      <div class="hud-label">${scoreLabel}</div>
      <div class="score"></div>
      <div class="wedge"><span class="mult"></span></div>
      <div class="hud-small"></div>
      <div class="hud-small hud-delivered" hidden></div>
    </div>
    <div class="plate hud-streak" hidden>
      <span class="hud-streak-label">${t('hud.streak')}</span><b></b>
      <div class="hud-streak-bar"><i></i></div>
    </div>
    <div class="plate hud-exit" hidden>
      <div class="exit-title"></div>
      <div class="exit-body"></div>
    </div>`;
  root.append(el);
  const q = <T extends HTMLElement>(sel: string): T => el.querySelector<T>(sel)!;
  const contractSlip = createContractSlip(q('.hud-left'));
  const hpFill = q<HTMLDivElement>('.hp-fill');
  const slots = [...el.querySelectorAll<HTMLDivElement>('.slot')];
  const shells = q<HTMLElement>('[data-ammo="shells"]');
  const uzi = q<HTMLElement>('[data-ammo="uzi"]');
  const stam = q<HTMLElement>('.stam u');
  const label = q<HTMLDivElement>('.hud-right .hud-label');
  const score = q<HTMLDivElement>('.score');
  const mult = q<HTMLSpanElement>('.mult');
  const small = q<HTMLDivElement>('.hud-small');
  const exit = q<HTMLDivElement>('.hud-exit');
  const exitBody = q<HTMLDivElement>('.exit-body');
  const exitTitle = q<HTMLDivElement>('.exit-title');
  const deals = q<HTMLDivElement>('.hud-deals');
  const ups = q<HTMLDivElement>('.hud-ups');
  const streak = q<HTMLDivElement>('.hud-streak');
  const streakMult = streak.querySelector('b')!;
  const streakBar = streak.querySelector('i')!;
  const cargo = q<HTMLDivElement>('.hud-cargo');
  const cargoPct = cargo.querySelector('b')!;
  const cargoFill = cargo.querySelector<HTMLElement>('.cargo-bar i')!;
  const cargoName = cargo.querySelector('em')!;
  const delivered = q<HTMLDivElement>('.hud-delivered');
  let lastCargo = '';
  let dealsKey = '';
  let upsKey = '';
  let lastStreak = 1;
  return {
    update(s) {
      contractSlip(s.contract ?? null);
      hpFill.style.width = `${Math.max(0, (s.hp / s.maxHp) * 100)}%`;
      hpFill.classList.toggle('low', s.hp / s.maxHp < 0.3);
      for (const sl of slots) sl.classList.toggle('active', sl.dataset.w === s.weapon);
      shells.textContent = String(s.shells);
      uzi.textContent = String(s.uzi);
      shells.parentElement!.classList.toggle('empty', s.shells === 0);
      uzi.parentElement!.classList.toggle('empty', s.uzi === 0);
      const st = s.stamina ?? 1;
      stam.style.width = `${st * 100}%`;
      slots[0].classList.toggle('empty', st < 0.07);
      label.textContent = s.scoreLabel ?? scoreLabel;
      score.textContent = fmt(s.score);
      mult.textContent = `×${s.mult}`;
      small.textContent = s.small ?? t('hud.levelWave', { level: s.level, wave: s.wave, waves: s.waves });
      delivered.hidden = s.delivered === undefined;
      if (s.delivered !== undefined) delivered.textContent = t('hud.delivered', { score: fmt(s.delivered) });
      cargo.hidden = !s.cargo;
      if (s.cargo) {
        const key = `${s.cargo.pct}|${s.cargo.intact}|${s.cargo.name}`;
        if (key !== lastCargo) {
          lastCargo = key;
          cargoPct.textContent = `${s.cargo.pct}%`;
          cargoFill.style.width = `${s.cargo.pct}%`;
          cargoName.textContent = s.cargo.name;
          cargo.classList.toggle('intact', s.cargo.intact);
          cargo.classList.toggle('low', s.cargo.pct < 50);
        }
      }
      const key = s.deals?.join(',') ?? '';
      if (key !== dealsKey) {
        dealsKey = key;
        deals.hidden = key === '';
        deals.innerHTML =
          `<span class="hud-label">${t('hud.deals')}</span>` +
          (s.deals ?? []).map((id) => `<i>${t(`deal.${id}.name`)}</i>`).join('');
      }
      const upKey = s.upgrades?.join(',') ?? '';
      if (upKey !== upsKey) {
        upsKey = upKey;
        ups.hidden = upKey === '';
        ups.innerHTML =
          `<span class="hud-label">${t('hud.upgrades')}</span>` + (s.upgrades ?? []).map((u) => `<i>${u}</i>`).join('');
      }
      const sm = s.streak && s.streak.left > 0 ? s.streak.mult : 1;
      streak.hidden = sm <= 1;
      if (sm !== lastStreak) {
        streakMult.textContent = `×${sm}`;
        // серия выросла — значок вздрагивает (перезапуск анимации через reflow)
        if (sm > lastStreak) {
          streak.classList.remove('pop');
          void streak.offsetWidth;
          streak.classList.add('pop');
        }
        lastStreak = sm;
      }
      if (sm > 1) streakBar.style.width = `${Math.max(0, Math.min(1, s.streak!.left)) * 100}%`;
      exit.hidden = s.exitSeconds === null;
      if (s.exitSeconds !== null) {
        exitTitle.textContent = t('exit.title', { sec: Math.ceil(s.exitSeconds) });
        exitBody.textContent = t('exit.body', { pay: fmt(s.pay ?? s.score), next: s.mult * 2 });
      }
    },
    dryFire(weapon) {
      const sl = slots.find((x) => x.dataset.w === weapon);
      if (!sl) return;
      // перезапуск CSS-анимации: снять класс, дать браузеру пересчитать стиль, вернуть
      sl.classList.remove('shake');
      void sl.offsetWidth;
      sl.classList.add('shake');
    },
    dent(back) {
      cargo.classList.remove('dent', 'back');
      void cargo.offsetWidth;
      cargo.classList.add('dent');
      if (back) cargo.classList.add('back');
    },
    destroy() {
      el.remove();
    },
  };
}
