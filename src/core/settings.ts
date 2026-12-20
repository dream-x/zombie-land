import { DIFFICULTY_IDS, type DifficultyId } from '../systems/difficulty';

/**
 * Настройки игрока в этом браузере: громкости 0..1 поверх базовых уровней игры, «музыка вкл/выкл»,
 * сложность, темп игры (множитель времени сцены), тряска камеры и свет (темнота с фонариком).
 */
export interface Settings {
  music: number;
  sfx: number;
  musicOn: boolean;
  difficulty: DifficultyId;
  speed: number;
  shake: boolean;
  light: boolean;
}

/** темпы игры на выбор */
export const SPEEDS = [0.75, 1, 1.25];

export const SETTINGS_VERSION = 1;
const KEY = 'zombie-land.settings';
const clamp01 = (v: unknown, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : fallback;
const flag = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback);

export function defaultSettings(): Settings {
  return { music: 1, sfx: 1, musicOn: true, difficulty: 'normal', speed: 1, shake: true, light: true };
}

/** Битый блоб или чужая версия → настройки по умолчанию; мусор в отдельном поле заменяется значением по умолчанию. */
export function migrateSettings(raw: unknown): Settings {
  const d = defaultSettings();
  if (typeof raw !== 'object' || raw === null) return d;
  const b = raw as Record<string, unknown>;
  if (b.version !== SETTINGS_VERSION) return d;
  return {
    music: clamp01(b.music, d.music),
    sfx: clamp01(b.sfx, d.sfx),
    musicOn: flag(b.musicOn, d.musicOn),
    difficulty: DIFFICULTY_IDS.find((id) => id === b.difficulty) ?? d.difficulty,
    speed: SPEEDS.find((v) => v === b.speed) ?? d.speed,
    shake: flag(b.shake, d.shake),
    light: flag(b.light, d.light),
  };
}

export function loadSettings(): Settings {
  try {
    if (typeof localStorage === 'undefined') return defaultSettings();
    const text = localStorage.getItem(KEY);
    return text === null ? defaultSettings() : migrateSettings(JSON.parse(text));
  } catch {
    return defaultSettings();
  }
}

export function saveSettings(s: Settings): void {
  try {
    if (typeof localStorage !== 'undefined')
      localStorage.setItem(KEY, JSON.stringify({ version: SETTINGS_VERSION, ...s }));
  } catch {
    // не сохранилось: настройки живут до конца сессии
  }
}

let live: Settings | null = null;

/** Один объект на всю игру: меню и пауза правят его на месте, сцены, камера и свет читают каждый кадр */
export function settings(): Settings {
  return (live ??= loadSettings());
}
