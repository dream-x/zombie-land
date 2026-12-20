import difficultyJson from '../data/tuning/difficulty.json';

/**
 * Сложность: множители поверх tuning. zombieHp — здоровье зомби и боссов при появлении, damage — урон по игроку,
 * spawn — темп появления (делит паузу между пачками), score — очки забега. «Норма» — все единицы.
 */
export interface Difficulty {
  zombieHp: number;
  damage: number;
  spawn: number;
  score: number;
}

export type DifficultyId = keyof typeof difficultyJson;

/** Числа из данных; панель настройки правит этот же объект */
export const DIFFICULTY: Record<DifficultyId, Difficulty> = difficultyJson;
export const DIFFICULTY_IDS = Object.keys(difficultyJson) as DifficultyId[];
