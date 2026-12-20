/** Под-сид: сид забега + уровень + номер потока (попытка, особь, расстановка) */
export function mixSeed(seed: number, level: number, k: number): number {
  return (Math.imul(seed, 0x9e3779b1) ^ Math.imul(level, 0x85ebca6b) ^ Math.imul(k, 0xc2b2ae35)) >>> 0;
}

/**
 * Заливка квадратом 2×2 клетки: покрытые клетки — те, куда пролезет толстяк.
 * Проход шириной в 1 клетку для неё — стена.
 */
export function fatFlood(
  solid: Uint8Array,
  w: number,
  h: number,
  ax: number,
  ay: number,
): { cover: Uint8Array; count: number } {
  const cover = new Uint8Array(w * h);
  const seen = new Uint8Array(w * h);
  const fits = (x: number, y: number): boolean => {
    if (x < 0 || y < 0 || x >= w - 1 || y >= h - 1) return false;
    const i = y * w + x;
    return (solid[i] | solid[i + 1] | solid[i + w] | solid[i + w + 1]) === 0;
  };
  if (!fits(ax, ay)) return { cover, count: 0 };
  const stack = [ay * w + ax];
  seen[stack[0]] = 1;
  const visit = (x: number, y: number): void => {
    const n = y * w + x;
    if (!seen[n] && fits(x, y)) {
      seen[n] = 1;
      stack.push(n);
    }
  };
  while (stack.length) {
    const i = stack.pop()!;
    const x = i % w;
    const y = (i - x) / w;
    cover[i] = cover[i + 1] = cover[i + w] = cover[i + w + 1] = 1;
    visit(x - 1, y);
    visit(x + 1, y);
    visit(x, y - 1);
    visit(x, y + 1);
  }
  let count = 0;
  for (let i = 0; i < cover.length; i++) count += cover[i];
  return { cover, count };
}

let lab = new Int32Array(0);
let stack = new Int32Array(0);
let cover = new Uint8Array(0);

/**
 * Ремонт сетки: оставляет самую большую область, проходимую квадратом 2×2,
 * всё остальное свободное (щели в 1 клетку, карманы, запертые комнаты) замуровывает.
 */
export function sealUnreachable(solid: Uint8Array, w: number, h: number): { free: number; filled: number } {
  const n = w * h;
  if (lab.length < n) {
    lab = new Int32Array(n);
    stack = new Int32Array(n);
    cover = new Uint8Array(n);
  }
  lab.fill(0, 0, n);
  cover.fill(0, 0, n);
  const fits = (i: number): boolean => (solid[i] | solid[i + 1] | solid[i + w] | solid[i + w + 1]) === 0;
  const last = (h - 1) * w;
  let best = 0;
  let bestSize = 0;
  let id = 0;
  for (let y = 0; y < h - 1; y++)
    for (let x = 0; x < w - 1; x++) {
      const i = y * w + x;
      if (lab[i] || !fits(i)) continue;
      id++;
      let size = 0;
      let sp = 0;
      stack[sp++] = i;
      lab[i] = id;
      while (sp) {
        const c = stack[--sp];
        const cx = c % w;
        size++;
        if (cx > 0 && !lab[c - 1] && fits(c - 1)) {
          lab[c - 1] = id;
          stack[sp++] = c - 1;
        }
        if (cx < w - 2 && !lab[c + 1] && fits(c + 1)) {
          lab[c + 1] = id;
          stack[sp++] = c + 1;
        }
        if (c >= w && !lab[c - w] && fits(c - w)) {
          lab[c - w] = id;
          stack[sp++] = c - w;
        }
        if (c + w < last && !lab[c + w] && fits(c + w)) {
          lab[c + w] = id;
          stack[sp++] = c + w;
        }
      }
      if (size > bestSize) {
        bestSize = size;
        best = id;
      }
    }
  if (best)
    for (let y = 0; y < h - 1; y++)
      for (let x = 0; x < w - 1; x++) {
        const i = y * w + x;
        if (lab[i] === best) cover[i] = cover[i + 1] = cover[i + w] = cover[i + w + 1] = 1;
      }
  let free = 0;
  let filled = 0;
  for (let i = 0; i < n; i++) {
    if (solid[i]) continue;
    if (cover[i]) free++;
    else {
      solid[i] = 1;
      filled++;
    }
  }
  return { free, filled };
}
