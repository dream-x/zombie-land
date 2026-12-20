// Забег вне рекордов: результат не пишется ни в локальные рекорды, ни в профиль, ни в общую таблицу.
// Отладка — это параметры адреса (тир ?gym=, пресеты &state=, стартовый уровень, улучшения, свой сид…)
// и отладочные клавиши T / K / L / G: пометка живёт до перезагрузки страницы; выход в меню и так перезагружает её.
// Лаборатория (src/core/lab.ts) — изменённые числа игры: пометку ставит загрузка сохранённого рецепта и любая
// правка, а снимает только новый забег, начатый без изменённых чисел («Сбросить всё», потом «Заново»).

/** Параметры адреса, которые меняют забег. ?lang= и ?bot= (бот играет честно, настоящим вводом) — не отладка */
export const DEBUG_PARAMS = ['gym', 'state', 'ups', 'level', 'goal', 'weather', 'poi', 'seed', 'speed'];

let marked = false;
let labRun = false;

/** Отладочная клавиша: всё, что сыграно дальше на этой странице, в рекорды не идёт */
export function markDebugRun(): void {
  marked = true;
}

/** Числа лаборатории в игре (тронуты или загружены из сохранения): этот забег в рекорды не идёт */
export function markLabRun(): void {
  labRun = true;
}

/** Начало нового забега: пометка лаборатории остаётся, только если её числа всё ещё изменены */
export function startRunGuard(labOn: boolean): void {
  labRun = labOn;
}

/** Текущий забег идёт с числами лаборатории (сейчас или раньше в этом забеге) */
export const isLabRun = (): boolean => labRun;

export function isDebugRun(search: string = typeof location === 'undefined' ? '' : location.search): boolean {
  if (marked || labRun) return true;
  const q = new URLSearchParams(search);
  return DEBUG_PARAMS.some((k) => q.has(k));
}

/** Только для тестов */
export function resetDebugRun(): void {
  marked = false;
  labRun = false;
}
