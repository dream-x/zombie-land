/** Пределы общего рейтинга одинаковы в игре, API и локальном моке. */
export const MAX_LEVEL = 10_000;
const BASE_LIMIT = 1_000_000_000;

export function scoreLimit(mode: 'arena' | 'city', level: number): number {
  // После 14-й арены даже обычные серии с премией могут выйти за прежний предел.
  // Дальше запас растёт вместе с множителем уровня до предела точных целых JS.
  if (mode === 'city' || level <= 14) return BASE_LIMIT;
  return Math.min(Number.MAX_SAFE_INTEGER, BASE_LIMIT * 2 ** (level - 14));
}
