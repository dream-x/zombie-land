/** Расстояния в клетках (4 соседа) от набора клеток-источников; -1 — недостижимо. Рамка сетки должна быть твёрдой. */
export function bfs(solid: Uint8Array, w: number, sources: number[]): Int32Array {
  const dist = new Int32Array(solid.length).fill(-1);
  const queue = new Int32Array(solid.length);
  let head = 0;
  let tail = 0;
  for (const s of sources)
    if (!solid[s] && dist[s] < 0) {
      dist[s] = 0;
      queue[tail++] = s;
    }
  while (head < tail) {
    const c = queue[head++];
    const d = dist[c] + 1;
    for (let k = 0; k < 4; k++) {
      const n = k === 0 ? c + 1 : k === 1 ? c - 1 : k === 2 ? c + w : c - w;
      if (!solid[n] && dist[n] < 0) {
        dist[n] = d;
        queue[tail++] = n;
      }
    }
  }
  return dist;
}

/** Клетки кратчайшего пути от from к источнику поля dist, не больше steps шагов */
export function tracePath(dist: Int32Array | Int16Array, w: number, from: number, steps = Infinity): number[] {
  const path = [from];
  let c = from;
  for (; steps > 0 && dist[c] > 0; steps--) {
    let best = c;
    for (const n of [c + 1, c - 1, c + w, c - w]) if (dist[n] >= 0 && dist[n] < dist[best]) best = n;
    c = best;
    path.push(c);
  }
  return path;
}
