import { beforeEach, expect, test, vi } from 'vitest';
import { defaultSettings, loadSettings, saveSettings } from '../src/core/settings';

let store: Map<string, string>;
beforeEach(() => {
  store = new Map();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
  });
});

test('settings_roundtrip_and_garbage_falls_back_to_defaults', () => {
  expect(loadSettings()).toEqual(defaultSettings());
  const mine = {
    music: 0.35,
    sfx: 0.6,
    musicOn: false,
    difficulty: 'nightmare',
    speed: 1.25,
    shake: false,
    light: false,
  } as const;
  saveSettings(mine);
  expect(loadSettings()).toEqual(mine);
  store.set(
    'zombie-land.settings',
    JSON.stringify({ version: 1, music: 7, sfx: 'loud', musicOn: 'yes', difficulty: 'god', speed: 3, shake: 1 }),
  );
  expect(loadSettings()).toEqual(defaultSettings());
  store.set('zombie-land.settings', '{broken');
  expect(loadSettings()).toEqual(defaultSettings());
});

// Настройки звука, сохранённые до появления сложности и темпа, не теряются.
test('settings_old_sound_only_blob_keeps_sound_and_gets_default_rest', () => {
  store.set('zombie-land.settings', JSON.stringify({ version: 1, music: 0.4, sfx: 0.2, musicOn: false }));
  expect(loadSettings()).toEqual({ ...defaultSettings(), music: 0.4, sfx: 0.2, musicOn: false });
});
