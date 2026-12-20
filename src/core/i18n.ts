import ru from '../data/i18n/ru.json';
import en from '../data/i18n/en.json';
import labRu from '../data/i18n/lab.ru.json';
import labEn from '../data/i18n/lab.en.json';
import { touch } from './input';
import type { Lang } from './params';

// подписи чисел лаборатории — отдельным словарём: их сотни, и они нужны только её панели
const dict: Record<Lang, Record<string, string>> = { ru: { ...ru, ...labRu }, en: { ...en, ...labEn } };
let current: Lang = 'ru';

export function setLang(lang: Lang): void {
  current = lang;
  document.documentElement.lang = lang;
}

export function getLang(): Lang {
  return current;
}

export function t(key: string, vars?: Record<string, string | number>): string {
  // на сенсорном экране у подсказки про клавиши может быть свой текст: ключ с хвостом .touch
  let s = (touch.on ? dict[current][`${key}.touch`] : undefined) ?? dict[current][key] ?? dict.en[key] ?? key;
  if (vars) for (const k in vars) s = s.replace(`{${k}}`, String(vars[k]));
  return s;
}

export function missingKeys(): string[] {
  const all = new Set([...Object.keys(dict.ru), ...Object.keys(dict.en)]);
  return [...all].filter((k) => !(k in dict.ru) || !(k in dict.en));
}
