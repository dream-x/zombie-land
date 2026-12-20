import { beforeEach, expect, test, vi } from 'vitest';
import { saveAccount } from '../src/core/account';
import { loadCityScores, saveCityScore } from '../src/core/cityScores';
import { isPlaceholderName, looksLikeEmail, NAME_MAX, randomNickname } from '../src/core/nickname';
import { emptyProfile, type Profile, loadProfile, recordCityRun, recordRun, saveProfile } from '../src/core/profile';
import { isDebugRun, markDebugRun, resetDebugRun } from '../src/core/runGuard';
import { collectStamp, finishArena, finishCity } from '../src/core/runResults';
import { loadScores, saveScore } from '../src/core/save';

let store: Map<string, string>;
beforeEach(() => {
  store = new Map();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
  });
});

test('profile_roundtrip_and_run_totals', () => {
  let p: Profile = { ...emptyProfile(), name: 'Макс', lang: 'ru' };
  p = recordRun(p, { kills: 40, level: 3, banked: 900, date: 'd1' });
  p = recordRun(p, { kills: 10, level: 5, banked: 0, date: 'd2' });
  saveProfile(p);
  expect(loadProfile()).toEqual({
    name: 'Макс',
    lang: 'ru',
    runs: 2,
    kills: 50,
    bestScore: 900,
    bestLevel: 5,
    mode: 'arena',
    bestCity: 0,
    bestCityScore: 0,
    lastPlayed: 'd2',
  });
});

test('profile_corrupted_blob_gives_empty_with_a_nickname', () => {
  store.set('zombie-land.profile', '{oops');
  const p = loadProfile();
  expect({ ...p, name: '' }).toEqual(emptyProfile());
  expect(p.name).not.toBe('');
  store.set('zombie-land.profile', JSON.stringify({ version: 1, name: 5, runs: -3, lang: 'de' }));
  expect({ ...loadProfile(), name: '' }).toEqual(emptyProfile());
});

// «Аноним» по умолчанию больше нет: новый игрок и старый профиль без имени получают случайный ник
test('profile_without_name_gets_a_random_nickname_and_anonymous_records_take_it', () => {
  const fresh = loadProfile();
  expect(fresh.name.length).toBeGreaterThan(0);
  expect(fresh.name.length).toBeLessThanOrEqual(NAME_MAX);
  expect(store.has('zombie-land.profile')).toBe(false); // нового профиля нет в хранилище, пока игрок не сыграл

  store.set('zombie-land.profile', JSON.stringify({ version: 2, name: 'Аноним', lang: 'ru', runs: 3, kills: 9 }));
  store.set(
    'zombie-land.scores',
    JSON.stringify({ version: 1, scores: [{ score: 500, level: 2, date: 'd' }] }), // рекорды до версии 2 — без имени
  );
  store.set(
    'zombie-land.cityScores',
    JSON.stringify({ version: 1, scores: [{ name: '', score: 90, cities: 1, city: 'Гнилая Топь', date: 'd' }, { name: 'Макс', score: 80, cities: 1, city: 'X', date: 'd' }] }),
  );
  const p = loadProfile();
  expect(p.name).toMatch(/^[А-ЯЁ][а-яё]+ [А-ЯЁ][а-яё]+$/); // язык профиля — русский банк
  expect(p.runs).toBe(3);
  expect(loadProfile().name).toBe(p.name); // ник записан, а не придумывается каждый раз
  expect(loadScores()[0].name).toBe(p.name);
  expect(loadCityScores().map((s) => s.name)).toEqual([p.name, 'Макс']);

  store.set('zombie-land.profile', JSON.stringify({ version: 2, name: 'Anonymous', lang: 'en' }));
  expect(loadProfile().name).toMatch(/^[A-Z][A-Za-z-]+ [A-Z][a-z]+$/);
});

test('nickname_banks_fit_the_limit_and_are_never_an_email', () => {
  for (const lang of ['ru', 'en'] as const)
    for (let i = 0; i < 300; i++) {
      const n = randomNickname(lang);
      expect([...n].length).toBeLessThanOrEqual(NAME_MAX);
      expect(isPlaceholderName(n)).toBe(false);
      expect(looksLikeEmail(n)).toBe(false);
    }
  expect(isPlaceholderName('  аноним ')).toBe(true);
  expect(looksLikeEmail('me@mail.ru')).toBe(true);
  expect(looksLikeEmail('Z@mbie')).toBe(false);
});

// Отладочный запуск (?gym=, &level=, &state=, клавиши T/K/L, ползунки панели) не пишет рекорды и не шлёт их на сервер
test('debug_runs_do_not_touch_records_or_the_shared_leaderboard', () => {
  expect(isDebugRun('?lang=ru')).toBe(false);
  expect(isDebugRun('?lang=ru&bot=1')).toBe(false); // бот играет честно
  for (const q of ['?gym=level', '?level=9', '?state=bank', '?ups=dmg:3', '?seed=5', '?goal=key', '?weather=fog', '?poi=vault', '?speed=4'])
    expect(isDebugRun(q), q).toBe(true);

  const send = vi.fn(() => Promise.resolve(new Response('{}')));
  vi.stubGlobal('fetch', send);
  saveAccount({ id: 'u-1', name: 'Прораб' });
  markDebugRun();
  expect(collectStamp('glass')).toBe(false);
  finishArena({ kills: 12, level: 2, score: 50 });
  finishCity({ kills: 10, level: 2, score: 100, cities: 1, city: 'Город' });
  expect(loadProfile().runs).toBe(0);
  const shown = saveScore({ score: 9000, level: 9, date: 'd', name: 'x' });
  expect(shown[0].score).toBe(9000); // таблица на экране как обычно
  expect(saveCityScore({ name: 'x', score: 9000, cities: 3, city: 'Y', date: 'd' })[0].score).toBe(9000);
  expect(store.get('zombie-land.scores')).toBeUndefined();
  expect(store.get('zombie-land.cityScores')).toBeUndefined();
  expect(send).not.toHaveBeenCalled();
  resetDebugRun();
  vi.unstubAllGlobals();
});

// Профиль версии 1 (до режима «Города») не должен обнулиться после обновления.
test('profile_v1_blob_migrates_and_keeps_progress', () => {
  store.set(
    'zombie-land.profile',
    JSON.stringify({ version: 1, name: 'Макс', lang: 'en', runs: 7, kills: 300, bestScore: 4200, bestLevel: 6, lastPlayed: 'd' }),
  );
  const p = loadProfile();
  expect(p).toEqual({
    name: 'Макс',
    lang: 'en',
    runs: 7,
    kills: 300,
    bestScore: 4200,
    bestLevel: 6,
    mode: 'arena',
    bestCity: 0,
    bestCityScore: 0,
    lastPlayed: 'd',
  });
  saveProfile(recordCityRun({ ...p, mode: 'city' }, { kills: 20, cities: 2, score: 900, date: 'd2' }));
  expect(loadProfile()).toMatchObject({ runs: 8, kills: 320, bestLevel: 6, mode: 'city', bestCity: 2, bestCityScore: 900 });
});

test('final results are persisted immediately without waiting for the end screen', () => {
  const send = vi.fn<typeof fetch>(async () => new Response('{}'));
  vi.stubGlobal('fetch', send);
  saveAccount({ id: 'u-1', name: 'Прораб' });
  try {
    const scores = finishCity({ level: 3, kills: 21, cities: 2, score: 500, city: 'Город' });
    expect(loadCityScores()).toEqual(scores);
    expect(loadProfile()).toMatchObject({ runs: 1, kills: 21, bestCity: 2, bestCityScore: 500 });
    expect(JSON.parse(String(send.mock.calls[0][1]?.body))).toEqual({
      mode: 'city', score: 500, level: 3, meta: { city: 'Город', cleared: 2 },
    });
    finishArena({ level: 2, kills: 8, score: 0 });
    expect(loadProfile()).toMatchObject({ runs: 2, kills: 29 });
    expect(send).toHaveBeenCalledTimes(1);
    expect(loadScores()).toEqual([]);
  } finally {
    vi.unstubAllGlobals();
  }
});

test('one stamp per kind, kept across runs and sanitized on load', () => {
  expect(collectStamp('glass')).toBe(true);
  expect(collectStamp('glass')).toBe(false);
  finishArena({ kills: 4, score: 0, level: 2 });
  expect(loadProfile().stamps).toEqual(['glass']);
  store.set('zombie-land.profile', JSON.stringify({ version: 2, name: 'Макс', stamps: ['glass', 'glass', {}, 'bad'] }));
  expect(loadProfile().stamps).toEqual(['glass']);
});
