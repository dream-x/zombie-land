export interface DailyRecord {
  date: string;
  ms: number;
}

export function readDaily(value: unknown): DailyRecord | undefined {
  if (!value || typeof value !== 'object') return;
  const { date, ms } = value as Partial<DailyRecord>;
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
  const day = Date.parse(date);
  if (!Number.isFinite(day) || new Date(day).toISOString().slice(0, 10) !== date) return;
  if (typeof ms !== 'number' || !Number.isSafeInteger(ms) || ms < 1) return;
  return { date, ms };
}

/** Сохраняется одно лучшее время. Старая вкладка не может вытеснить запись нового дня. */
export function dailyBest(record: DailyRecord | undefined, date: string): number | undefined {
  return record?.date === date ? record.ms : undefined;
}
