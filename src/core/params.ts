export type Lang = 'ru' | 'en';

export interface Params {
  seed: number;
  level: number;
  gym: string | null;
  state: string | null;
  lang: Lang;
  capture: boolean;
}

export function readParams(search: string, browserLang: string): Params {
  const q = new URLSearchParams(search);
  const level = Number(q.get('level'));
  const seedRaw = q.get('seed');
  const langRaw = q.get('lang');
  const lang: Lang =
    langRaw === 'ru' || langRaw === 'en' ? langRaw : browserLang.toLowerCase().startsWith('ru') ? 'ru' : 'en';
  return {
    // Ограничиваем только старт из адреса. Обычный забег может идти дальше.
    level: Number.isSafeInteger(level) && level >= 1 && level <= 100 ? level : 1,
    seed: seedRaw !== null && seedRaw !== '' ? Number(seedRaw) >>> 0 : (Date.now() & 0xffffffff) >>> 0,
    gym: q.get('gym'),
    state: q.get('state'),
    lang,
    capture: q.get('capture') === '1',
  };
}
