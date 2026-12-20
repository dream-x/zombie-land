import { expect, test } from 'vitest';
import ru from '../src/data/i18n/ru.json';
import en from '../src/data/i18n/en.json';
import labRu from '../src/data/i18n/lab.ru.json';
import labEn from '../src/data/i18n/lab.en.json';

test('i18n_ru_and_en_have_same_keys', () => {
  expect(Object.keys(ru).sort()).toEqual(Object.keys(en).sort());
  expect(Object.keys(labRu).sort()).toEqual(Object.keys(labEn).sort());
});
