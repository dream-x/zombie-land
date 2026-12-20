import { mixSeed } from './arenaGen/grid';
import type { GoalKind, WeatherKind } from './cityGen';
import { CONTRACT_KINDS, type ContractKind } from './contracts';

export interface DailyRoute {
  date: string;
  seed: number;
  goal: GoalKind;
  weather: WeatherKind;
  kind: ContractKind;
}

// Циклы разной длины дают разные сочетания цели и поручения.
// Календарная дата UTC едина у всех игроков, не зависит от языка.
const goals: GoalKind[] = ['key', 'halves', 'switches', 'carrier'];
const weather: WeatherKind[] = ['rain', 'curfew', 'fair', 'fog', 'rain', 'fair', 'curfew'];

export function dailyRoute(now = new Date()): DailyRoute {
  const day = Math.floor(now.getTime() / 86_400_000);
  return {
    date: now.toISOString().slice(0, 10),
    seed: mixSeed(day, 1, 0x4e494748),
    goal: goals[day % goals.length],
    weather: weather[day % weather.length],
    kind: CONTRACT_KINDS[day % CONTRACT_KINDS.length],
  };
}
