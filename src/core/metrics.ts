// Отвод для захвата кадров: tools/capture.mjs читает window.__metrics
export interface Metrics {
  completed: boolean;
  events: string[];
  [key: string]: unknown;
}

declare global {
  interface Window {
    __metrics: Metrics;
    __GAME__: { ready: boolean; [key: string]: unknown };
  }
}

export function initMetrics(): Metrics {
  window.__metrics = { completed: false, events: [] };
  window.__GAME__ = { ready: false };
  return window.__metrics;
}

export function logEvent(name: string): void {
  const ev = window.__metrics.events;
  if (ev.length < 500) ev.push(name);
}
