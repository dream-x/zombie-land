// Сенсорное управление: левый стик — ходьба, правый — прицел и огонь; кнопки и нажимаемые подсказки
// превращаются в обычные клавиши (сцены и таблички слушают keydown), так что остальной игре всё равно.
import { touch } from '../core/input';
import { t } from '../core/i18n';
import './touch.css';

const KEYS: Record<string, string> = { Enter: 'Enter', R: 'KeyR', M: 'KeyM', E: 'KeyE' };
const DEAD = 0.18; // мёртвая зона стика
const FIRE = 0.4; // отклонение правого стика, с которого начинается огонь

/** Нажатие клавиши для сцен и табличек */
export function tapKey(code: string): void {
  window.dispatchEvent(new KeyboardEvent('keydown', { code, bubbles: true }));
  window.dispatchEvent(new KeyboardEvent('keyup', { code, bubbles: true }));
}

const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/**
 * Подсказка «R — заново · M — меню»: с клавиатурой — текст как есть, на сенсорном экране — кнопки.
 * Куски без известной клавиши остаются текстом.
 */
export function keyHint(text: string): string {
  if (!touch.on) return esc(text);
  return text
    .split(' · ')
    .map((part) => {
      const m = /^(Enter|R|M|E) — (.+)$/.exec(part);
      return m ? `<button type="button" class="tk" data-key="${KEYS[m[1]]}">${esc(m[2])}</button>` : esc(part);
    })
    .join(' ');
}

interface Stick {
  id: number | null;
  ox: number;
  oy: number;
  base: HTMLElement;
  knob: HTMLElement;
}

let mounted = false;

/** Первое касание включает сенсорный режим; до него игра ничего не знает о пальцах */
export function initTouch(): void {
  const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  if (coarse) mount();
  else window.addEventListener('touchstart', mount, { once: true, passive: true });
  // клики по нажимаемым подсказкам и ячейкам оружия работают и с мышью
  document.addEventListener('click', (e) => {
    const el = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-key]') : null;
    if (el) tapKey(el.dataset.key!);
    const slot = e.target instanceof Element ? e.target.closest<HTMLElement>('.slot[data-w]') : null;
    if (slot) tapKey({ crowbar: 'Digit1', shotgun: 'Digit2', uzi: 'Digit3' }[slot.dataset.w!] ?? '');
  });
}

export function refreshTouchText(): void {
  if (!mounted) return;
  document.querySelector('#touch [data-key="Escape"]')?.setAttribute('aria-label', t('touch.pause'));
  document.querySelector('#touch [data-full]')?.setAttribute('aria-label', t('touch.full'));
  const label = document.querySelector('#rotate span');
  if (label) label.textContent = t('touch.rotate');
}

function mount(): void {
  if (mounted) return;
  mounted = true;
  touch.on = true;
  document.documentElement.classList.add('touch');

  const layer = document.createElement('div');
  layer.id = 'touch';
  layer.innerHTML =
    '<div class="stick"><i></i></div><div class="stick aim"><i></i></div>' +
    `<div class="tbtns"><button type="button" data-key="KeyE">E</button>` +
    `<button type="button" data-key="Escape" aria-label="${esc(t('touch.pause'))}">II</button>` +
    (document.fullscreenEnabled ? `<button type="button" data-full aria-label="${esc(t('touch.full'))}">⛶</button>` : '') +
    '</div>';
  document.body.appendChild(layer);
  const rotate = document.createElement('div');
  rotate.id = 'rotate';
  rotate.innerHTML = `<div><b>↻</b><span>${esc(t('touch.rotate'))}</span></div>`;
  document.body.appendChild(rotate);

  const els = layer.querySelectorAll<HTMLElement>('.stick');
  const move: Stick = { id: null, ox: 0, oy: 0, base: els[0], knob: els[0].firstElementChild as HTMLElement };
  const aim: Stick = { id: null, ox: 0, oy: 0, base: els[1], knob: els[1].firstElementChild as HTMLElement };
  const radius = (): number => Math.max(38, Math.min(64, Math.min(innerWidth, innerHeight) * 0.15));

  const place = (s: Stick, x: number, y: number): void => {
    const r = radius();
    let dx = x - s.ox;
    let dy = y - s.oy;
    const d = Math.hypot(dx, dy);
    if (d > r) {
      dx = (dx / d) * r;
      dy = (dy / d) * r;
    }
    s.knob.style.transform = `translate(${dx}px, ${dy}px)`;
    const nx = dx / r;
    const ny = dy / r;
    const m = Math.hypot(nx, ny);
    if (s === move) {
      touch.mx = m > DEAD ? nx : 0;
      touch.my = m > DEAD ? ny : 0;
    } else {
      if (m > DEAD) {
        touch.ax = nx / m;
        touch.ay = ny / m;
      }
      touch.aiming = true;
      touch.fire = m > FIRE;
    }
  };
  const release = (s: Stick): void => {
    s.id = null;
    s.base.classList.remove('on');
    if (s === move) touch.mx = touch.my = 0;
    else touch.aiming = touch.fire = false;
  };

  layer.addEventListener(
    'touchstart',
    (e) => {
      if (e.target instanceof Element && e.target.closest('button')) return;
      e.preventDefault();
      for (const p of Array.from(e.changedTouches)) {
        const s = p.clientX < innerWidth * 0.45 ? move : aim;
        if (s.id !== null) continue;
        s.id = p.identifier;
        s.ox = p.clientX;
        s.oy = p.clientY;
        const r = radius();
        s.base.style.cssText = `left:${p.clientX - r}px;top:${p.clientY - r}px;width:${r * 2}px;height:${r * 2}px`;
        s.base.classList.add('on');
        place(s, p.clientX, p.clientY);
      }
    },
    { passive: false },
  );
  layer.addEventListener(
    'touchmove',
    (e) => {
      e.preventDefault();
      for (const p of Array.from(e.changedTouches)) {
        if (p.identifier === move.id) place(move, p.clientX, p.clientY);
        else if (p.identifier === aim.id) place(aim, p.clientX, p.clientY);
      }
    },
    { passive: false },
  );
  const end = (e: TouchEvent): void => {
    for (const p of Array.from(e.changedTouches)) {
      if (p.identifier === move.id) release(move);
      else if (p.identifier === aim.id) release(aim);
    }
  };
  layer.addEventListener('touchend', end);
  layer.addEventListener('touchcancel', end);
  const releaseBoth = (): void => {
    release(move);
    release(aim);
  };
  window.addEventListener('blur', releaseBoth);
  window.matchMedia('(orientation: portrait)').addEventListener('change', releaseBoth);
  layer.querySelector('[data-full]')?.addEventListener('click', () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen?.().catch(() => undefined);
  });
}
