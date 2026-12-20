import { expect, test } from 'vitest';
import en from '../src/data/i18n/en.json';
import ru from '../src/data/i18n/ru.json';
import sfx from '../src/data/sfx.json';

const tuning = import.meta.glob('../src/data/tuning/*.json', { eager: true, import: 'default' });
const sources = import.meta.glob('../src/**/*.ts', { eager: true, query: '?raw', import: 'default' }) as Record<
  string,
  string
>;

// Опечатка в файле настроек (строка вместо числа, NaN, null) молча ломает баланс — ловим её здесь.
test('data_tuning_files_hold_only_finite_numbers_strings_and_flags', () => {
  const bad: string[] = [];
  const walk = (v: unknown, path: string): void => {
    if (typeof v === 'number') {
      if (!Number.isFinite(v)) bad.push(`${path}: not a finite number`);
    } else if (v === null || v === undefined) bad.push(`${path}: empty value`);
    else if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${path}[${i}]`));
    else if (typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, `${path}.${k}`);
  };
  expect(Object.keys(tuning).length).toBeGreaterThan(8);
  for (const [f, data] of Object.entries(tuning)) walk(data, f);
  expect(bad).toEqual([]);
});

// Ключ текста, которого нет в словаре, показывается игроку как «menu.play» — ищем такие вызовы t('…') в коде.
test('data_every_literal_text_key_in_code_exists_in_both_dictionaries', () => {
  const missing: string[] = [];
  expect(Object.keys(sources).length).toBeGreaterThan(30);
  for (const [f, src] of Object.entries(sources)) {
    for (const m of src.matchAll(/\bt\(\s*'([a-zA-Z0-9_.]+)'/g)) {
      const key = m[1];
      if (!(key in ru)) missing.push(`${f}: ${key} (ru)`);
      if (!(key in en)) missing.push(`${f}: ${key} (en)`);
    }
  }
  expect(missing).toEqual([]);
});

// Пользователь дважды просил звук тише: ни один эффект не должен снова стать громким.
test('data_sounds_have_layers_and_stay_quiet', () => {
  const bad: string[] = [];
  for (const [name, def] of Object.entries(sfx as Record<string, { gain?: number; layers: { dur: number }[] }>)) {
    if (!def.layers?.length) bad.push(`${name}: no layers`);
    if (def.layers?.some((l) => !(l.dur > 0))) bad.push(`${name}: layer without duration`);
    if ((def.gain ?? 1) > 0.7) bad.push(`${name}: gain ${def.gain ?? 1} is above 0.7`);
  }
  expect(bad).toEqual([]);
});
