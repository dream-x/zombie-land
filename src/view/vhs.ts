const NS = 'http://www.w3.org/2000/svg';
let timer = 0;

/** Один раз кладёт в документ SVG-фильтр: красный канал влево, зелёный и синий вправо */
function ensureFilter(shiftPx: number): void {
  let svg = document.getElementById('vhs-svg');
  if (!svg) {
    svg = document.createElementNS(NS, 'svg') as unknown as HTMLElement;
    svg.id = 'vhs-svg';
    svg.setAttribute('width', '0');
    svg.setAttribute('height', '0');
    svg.style.position = 'absolute';
    document.body.append(svg);
  }
  svg.innerHTML =
    `<filter id="vhs-shift" x="-2%" width="104%" color-interpolation-filters="sRGB">` +
    `<feColorMatrix in="SourceGraphic" type="matrix" values="1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0" result="r"/>` +
    `<feOffset in="r" dx="${-shiftPx}" result="r2"/>` +
    `<feColorMatrix in="SourceGraphic" type="matrix" values="0 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 1 0" result="gb"/>` +
    `<feOffset in="gb" dx="${shiftPx}" result="gb2"/>` +
    `<feBlend in="r2" in2="gb2" mode="screen"/></filter>`;
}

/** VHS-сбой на событие: сдвиг каналов и дрожь кадра на ms миллисекунд, не постоянный фильтр */
export function vhsGlitch(ms: number, shiftPx: number): void {
  const game = document.getElementById('game');
  if (!game) return;
  ensureFilter(shiftPx);
  game.classList.add('vhs-glitch');
  window.clearTimeout(timer);
  timer = window.setTimeout(() => game.classList.remove('vhs-glitch'), ms);
}
