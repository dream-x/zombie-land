// Действия по event.code (физическая клавиша): раскладка клавиатуры не ломает управление
export type Action = 'up' | 'down' | 'left' | 'right' | 'weapon1' | 'weapon2' | 'weapon3' | 'use' | 'decoy' | 'pause' | 'lab' | 'fire';

const BINDINGS: Record<string, Action> = {
  KeyW: 'up', ArrowUp: 'up',
  KeyS: 'down', ArrowDown: 'down',
  KeyA: 'left', ArrowLeft: 'left',
  KeyD: 'right', ArrowRight: 'right',
  Digit1: 'weapon1', Digit2: 'weapon2', Digit3: 'weapon3',
  KeyE: 'use', KeyQ: 'decoy', Escape: 'pause', Space: 'fire',
  // ` (тильда, Ё) — лаборатория: пауза сразу на вкладке чисел игры
  Backquote: 'lab',
};

const held = new Set<Action>();
const pressed = new Set<Action>();

export function initInput(target: Window = window): void {
  target.addEventListener('keydown', (e) => {
    // набор текста (поиск лаборатории, имя) — не управление
    if (e.target instanceof HTMLTextAreaElement || (e.target instanceof HTMLInputElement && e.target.type !== 'range')) return;
    const a = BINDINGS[e.code];
    if (!a) return;
    if (!held.has(a)) pressed.add(a);
    held.add(a);
    e.preventDefault();
  });
  target.addEventListener('keyup', (e) => {
    const a = BINDINGS[e.code];
    if (a) held.delete(a);
  });
  target.addEventListener('blur', () => { held.clear(); mouse.down = false; });
  // Мышь: кнопка считается только на канвасе, чтобы клики по панелям не стреляли
  // Палец — не мышь: им управляют стики (src/ui/touch.ts), иначе любое касание канваса стреляло бы
  target.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch') return;
    mouse.x = e.clientX; mouse.y = e.clientY; mouse.moved = true;
  });
  target.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'touch') return;
    mouse.x = e.clientX; mouse.y = e.clientY; mouse.moved = true;
    if (e.button === 0 && e.target instanceof HTMLCanvasElement) mouse.down = true;
  });
  target.addEventListener('pointerup', (e) => { if (e.button === 0) mouse.down = false; });
  target.addEventListener('wheel', (e) => { if (e.deltaY !== 0) wheel = Math.sign(e.deltaY); }, { passive: true });
  target.addEventListener('contextmenu', (e) => { if (e.target instanceof HTMLCanvasElement) e.preventDefault(); });
}

/** Позиция указателя в координатах окна (clientX/Y); в мир переводит сцена через камеру */
export const mouse = { x: 0, y: 0, down: false, moved: false };
/**
 * Сенсорное управление: on — играют пальцами; mx/my — левый стик (-1..1); ax/ay — направление прицела (единичный вектор);
 * aiming — правый стик зажат; fire — он отклонён достаточно, чтобы стрелять
 */
export const touch = { on: false, mx: 0, my: 0, ax: 1, ay: 0, aiming: false, fire: false };
let wheel = 0;

/** -1 / 0 / 1 — щелчок колеса с прошлого вызова */
export function consumeWheel(): number {
  const w = wheel;
  wheel = 0;
  return w;
}

export const isHeld = (a: Action): boolean => held.has(a);

/** true один раз на нажатие; вызывать из фиксированного шага */
export function consumePressed(a: Action): boolean {
  return pressed.delete(a);
}

export function moveAxis(out: { x: number; y: number }): void {
  if (touch.on && (touch.mx !== 0 || touch.my !== 0)) { out.x = touch.mx; out.y = touch.my; return; }
  let x = (held.has('right') ? 1 : 0) - (held.has('left') ? 1 : 0);
  let y = (held.has('down') ? 1 : 0) - (held.has('up') ? 1 : 0);
  if (x !== 0 && y !== 0) { x *= Math.SQRT1_2; y *= Math.SQRT1_2; }
  out.x = x; out.y = y;
}
