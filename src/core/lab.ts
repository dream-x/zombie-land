// Лаборатория: игрок крутит любые числа игры. Каталог ползунков строится из файлов src/data/tuning/*.json,
// диапазоны, скрытые числа и рецепты-пресеты — src/data/lab.json. Изменённые числа (только они) хранятся
// в localStorage и применяются при следующем запуске. Любой забег с изменёнными числами — вне рекордов
// (src/core/runGuard.ts): пометку ставит загрузка рецепта и любая правка, снимает новый забег без изменений.
import labJson from '../data/lab.json';
import bossJson from '../data/tuning/boss.json';
import bossFeelJson from '../data/tuning/bossFeel.json';
import cargoJson from '../data/tuning/cargo.json';
import cityJson from '../data/tuning/city.json';
import cityRunJson from '../data/tuning/cityRun.json';
import upgradesJson from '../data/tuning/cityUpgrades.json';
import cratesJson from '../data/tuning/crates.json';
import dealsJson from '../data/tuning/deals.json';
import difficultyJson from '../data/tuning/difficulty.json';
import dropsJson from '../data/tuning/drops.json';
import feelJson from '../data/tuning/feel.json';
import levelJson from '../data/tuning/level.json';
import lightJson from '../data/tuning/light.json';
import playerJson from '../data/tuning/player.json';
import runJson from '../data/tuning/run.json';
import streakJson from '../data/tuning/streak.json';
import wavesJson from '../data/tuning/waves.json';
import weaponsJson from '../data/tuning/weapons.json';
import zombiesJson from '../data/tuning/zombies.json';
import { markLabRun, startRunGuard } from './runGuard';

type Obj = Record<string, unknown>;

/** Исходные числа каждой группы. Группы из SHARED — сами живые объекты игры (модули читают JSON напрямую) */
const SOURCES: Record<string, object> = {
  weapons: weaponsJson,
  zombies: zombiesJson,
  player: playerJson,
  feel: feelJson,
  light: lightJson,
  cargo: cargoJson,
  streak: streakJson,
  difficulty: difficultyJson,
  drops: dropsJson,
  crates: cratesJson,
  deals: dealsJson,
  boss: bossJson,
  bossFeel: bossFeelJson,
  waves: wavesJson,
  run: runJson,
  level: levelJson,
  cityRun: cityRunJson,
  city: cityJson,
  cityUpgrades: upgradesJson.bank,
};
const SHARED = ['feel', 'light', 'cargo', 'streak', 'difficulty', 'bossFeel', 'city', 'cityUpgrades'];
// снимок до любых правок: живые общие объекты лаборатория меняет на месте
const DEFAULTS = structuredClone(SOURCES) as Record<string, Obj>;

export const LAB_KEY = 'zombie-land.lab';
const VERSION = 1;
/** чужой рецепт длиннее — не разбираем */
const RECIPE_MAX_CHARS = 20000;

export interface LabParam {
  /** weapons.shotgun.pellets; у чисел в массиве — с номером: cityRun.weather.rain.life.0 */
  path: string;
  group: string;
  /** путь между группой и числом: ['shotgun'] */
  sub: string[];
  /** имя числа (у элемента массива — имя массива) */
  key: string;
  /** номер в массиве; -1 — не массив */
  idx: number;
  def: number;
  min: number;
  max: number;
  step: number;
}
export interface LabGroup {
  id: string;
  /** только для этого режима; нет — для обоих */
  mode?: 'arena' | 'city';
  params: LabParam[];
}
export interface LabPreset {
  id: string;
  values: Record<string, number>;
}
export interface RecipeResult {
  /** сколько чисел применено */
  applied: number;
  /** сколько строк отброшено: незнакомый ключ или не число */
  skipped: number;
}

interface Rule {
  min?: number;
  max?: number;
  int?: boolean;
  floor?: number;
}
const RULES = labJson.rules as Record<string, Rule>;

/** Правило числа: по имени (cooldown), затем по пути с * вместо любого звена (zombies.*.radius) — путь главнее */
function ruleFor(path: string, key: string): Rule {
  const segs = path.split('.');
  let byPath: Rule | undefined;
  for (const [pat, r] of Object.entries(RULES)) {
    if (!pat.includes('.')) continue;
    const ps = pat.split('.');
    if (ps.length === segs.length && ps.every((s, i) => s === '*' || s === segs[i])) byPath = r;
  }
  return { ...RULES[key], ...byPath };
}

const decimals = (v: number): number => {
  const s = String(v);
  return s.includes('.') ? s.length - s.indexOf('.') - 1 : 0;
};
const fixed = (v: number, step: number): number => Number(v.toFixed(Math.min(4, decimals(step))));

function makeParam(group: string, sub: string[], key: string, idx: number, def: number): LabParam {
  const path = [group, ...sub, key, ...(idx >= 0 ? [String(idx)] : [])].join('.');
  const r = ruleFor([group, ...sub, key].join('.'), key);
  const int = r.int ?? (Number.isInteger(def) && Math.abs(def) >= 3);
  const step = int ? 1 : decimals(def) >= 3 ? 0.001 : 0.01;
  const mul = labJson.range.mul;
  let lo = def < 0 ? def * mul : 0;
  let hi = def < 0 ? 0 : def === 0 ? labJson.range.zeroMax : int ? Math.ceil(def * mul) : Math.max(1, def * mul);
  if (r.min !== undefined) lo = r.min;
  if (r.floor !== undefined) lo = Math.max(lo, def * r.floor);
  if (r.max !== undefined) hi = r.max;
  // края — на сетке шага от нуля, исходное число всегда внутри
  lo = Math.min(fixed(Math.ceil(lo / step - 1e-9) * step, step), def);
  hi = Math.max(fixed(Math.floor(hi / step + 1e-9) * step, step), def);
  return { path, group, sub, key, idx, def, min: lo, max: hi, step };
}

const hidden = (path: string, group: string): boolean => {
  const rel = path.slice(group.length + 1);
  const under = (p: string, prefix: string): boolean => p === prefix || p.startsWith(`${prefix}.`);
  if (labJson.hide.some((h) => under(path, h))) return true;
  const only = (labJson.only as Record<string, string[]>)[group];
  return only !== undefined && !only.some((o) => under(rel, o));
};

function collect(group: string, obj: Obj, sub: string[], out: LabParam[]): void {
  for (const [k, v] of Object.entries(obj)) {
    if (typeof v === 'number') out.push(makeParam(group, sub, k, -1, v));
    else if (Array.isArray(v)) v.forEach((x, i) => typeof x === 'number' && out.push(makeParam(group, sub, k, i, x)));
    else if (v !== null && typeof v === 'object') collect(group, v as Obj, [...sub, k], out);
  }
}

const PARAMS = new Map<string, LabParam>();
export const LAB_GROUPS: LabGroup[] = labJson.groups.map((g) => {
  const all: LabParam[] = [];
  collect(g.id, DEFAULTS[g.id], [], all);
  const params = all.filter((p) => !hidden(p.path, g.id));
  for (const p of params) PARAMS.set(p.path, p);
  return { id: g.id, mode: (g as { mode?: 'arena' | 'city' }).mode, params };
});

/** Число в диапазон ползунка и на сетку его шага */
export function fitValue(p: LabParam, v: number): number {
  const snapped = fixed(Math.round(v / p.step) * p.step, p.step);
  return Math.min(p.max, Math.max(p.min, snapped));
}

/** Рецепт в lab.json: mul — во сколько раз от исходного, set — точное число */
type PresetData = { id: string; mul?: Record<string, number>; set?: Record<string, number> };
export const LAB_PRESETS: LabPreset[] = (labJson.presets as unknown as PresetData[]).map((pr) => {
  const values: Record<string, number> = {};
  const add = (path: string, f: (def: number) => number): void => {
    const p = PARAMS.get(path);
    if (p) values[path] = fitValue(p, f(p.def));
  };
  for (const [path, m] of Object.entries(pr.mul ?? {})) add(path, (d) => d * m);
  for (const [path, v] of Object.entries(pr.set ?? {})) add(path, () => v);
  return { id: pr.id, values };
});

// ------------------------------------------------------------------ состояние

/** изменённые числа: путь → значение (только отличные от исходного) */
const values = new Map<string, number>();
/** рецепт до «Выключить» / «Сбросить всё»: его можно вернуть */
let last: Record<string, number> = {};
/** живые объекты, которые читает игра: группа → объект */
const live = new Map<string, Obj>();
const listeners = new Set<() => void>();

for (const g of SHARED) live.set(g, SOURCES[g] as Obj);

export const labParam = (path: string): LabParam | undefined => PARAMS.get(path);
export const labValue = (path: string): number => values.get(path) ?? PARAMS.get(path)?.def ?? 0;
export const labChanged = (path: string): boolean => values.has(path);
export const labCount = (): number => values.size;
export const labLastCount = (): number => Object.keys(last).length;

function writeLive(p: LabParam, v: number): void {
  let o: unknown = live.get(p.group);
  for (const s of p.sub) o = o !== null && typeof o === 'object' ? (o as Obj)[s] : undefined;
  if (o === null || typeof o !== 'object') return;
  const holder = o as Obj;
  if (p.idx >= 0) {
    const arr = holder[p.key];
    if (Array.isArray(arr) && typeof arr[p.idx] === 'number') arr[p.idx] = v;
  } else if (typeof holder[p.key] === 'number') holder[p.key] = v;
}

/** Без сохранения и оповещения; true — число поменялось */
function put(p: LabParam, raw: number): boolean {
  const v = fitValue(p, raw);
  if (v === labValue(p.path)) return false;
  if (v === p.def) values.delete(p.path);
  else values.set(p.path, v);
  writeLive(p, v);
  return true;
}

/** Только знакомые ключи, только конечные числа, каждое — в диапазон своего ползунка */
function sanitize(raw: unknown): { values: Record<string, number>; skipped: number } {
  const out: Record<string, number> = {};
  let skipped = 0;
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return { values: out, skipped };
  for (const [k, v] of Object.entries(raw as Obj).slice(0, PARAMS.size * 2)) {
    const p = PARAMS.get(k);
    if (!p || typeof v !== 'number' || !Number.isFinite(v)) {
      skipped++;
      continue;
    }
    const fit = fitValue(p, v);
    if (fit !== p.def) out[k] = fit;
  }
  return { values: out, skipped };
}

function save(): void {
  try {
    if (typeof localStorage === 'undefined') return;
    if (values.size === 0 && labLastCount() === 0) localStorage.removeItem(LAB_KEY);
    else localStorage.setItem(LAB_KEY, JSON.stringify({ version: VERSION, values: Object.fromEntries(values), last }));
  } catch {
    // не сохранилось (инкогнито, порталы): рецепт живёт до перезагрузки
  }
}

function commit(changed: boolean): void {
  if (!changed) return;
  if (values.size > 0) markLabRun();
  save();
  for (const f of listeners) f();
}

/** Подписка на любые изменения лаборатории; возвращает отписку */
export function onLab(f: () => void): () => void {
  listeners.add(f);
  return () => listeners.delete(f);
}

/**
 * Запуск игры: сохранённый рецепт → в живые объекты. Есть изменённые числа — пометка «вне рекордов» сразу.
 * Повторный вызов перечитывает сохранение с нуля (тесты).
 */
export function initLab(): void {
  for (const path of values.keys()) writeLive(PARAMS.get(path)!, PARAMS.get(path)!.def);
  values.clear();
  last = {};
  try {
    const text = typeof localStorage === 'undefined' ? null : localStorage.getItem(LAB_KEY);
    const blob = text === null ? null : (JSON.parse(text) as Obj);
    if (blob && blob.version === VERSION) {
      for (const [k, v] of Object.entries(sanitize(blob.values).values)) put(PARAMS.get(k)!, v);
      last = sanitize(blob.last).values;
    }
  } catch {
    // битое сохранение — лаборатория пуста
  }
  linkRecipe();
  if (values.size > 0) markLabRun();
}

/** Ссылка с рецептом (?lab=…): рецепт друга заменяет свой; параметр убирается из адреса, чтобы не применяться заново */
function linkRecipe(): void {
  if (typeof location === 'undefined') return;
  const q = new URLSearchParams(location.search);
  const text = q.get('lab');
  if (text === null) return;
  const r = parseRecipe(text);
  if (r && Object.keys(r.values).length > 0) replaceAll(r.values);
  q.delete('lab');
  const rest = q.toString();
  history.replaceState(null, '', location.pathname + (rest ? `?${rest}` : '') + location.hash);
}

/** Ссылка на игру с текущим рецептом */
export function recipeLink(): string {
  const q = new URLSearchParams({ lab: exportRecipe() });
  return `${location.origin}/play.html?${q.toString()}`;
}

/**
 * Сцена отдаёт свои живые объекты (копии tuning, которые читает её симуляция): изменённые числа ложатся в них сразу.
 * Возвращает отвязку.
 */
export function bindLab(groups: Record<string, object>): () => void {
  for (const [g, obj] of Object.entries(groups)) {
    if (!(g in SOURCES)) continue;
    live.set(g, obj as Obj);
    for (const [path, v] of values) if (PARAMS.get(path)!.group === g) writeLive(PARAMS.get(path)!, v);
  }
  return () => {
    for (const [g, obj] of Object.entries(groups)) if (live.get(g) === obj && !SHARED.includes(g)) live.delete(g);
  };
}

/** Новый забег: «вне рекордов», только если числа всё ещё изменены */
export function labRunStart(): void {
  startRunGuard(values.size > 0);
  for (const f of listeners) f();
}

export function setLab(path: string, v: number): void {
  const p = PARAMS.get(path);
  if (p) commit(put(p, v));
}

export function resetLab(path: string): void {
  const p = PARAMS.get(path);
  if (p) commit(put(p, p.def));
}

/** Всё к исходным; рецепт запоминается — его можно вернуть */
export function resetAllLab(): void {
  if (values.size === 0) return;
  last = Object.fromEntries(values);
  for (const path of [...values.keys()]) put(PARAMS.get(path)!, PARAMS.get(path)!.def);
  commit(true);
}

/** Заменить все изменённые числа этими (уже проверенными) */
function replaceAll(next: Record<string, number>): void {
  let changed = false;
  for (const path of [...values.keys()]) if (!(path in next)) changed = put(PARAMS.get(path)!, PARAMS.get(path)!.def) || changed;
  for (const [path, v] of Object.entries(next)) changed = put(PARAMS.get(path)!, v) || changed;
  commit(changed);
}

/** Вернуть рецепт, снятый «Сбросить всё» */
export function restoreLastLab(): void {
  if (labLastCount() > 0) replaceAll({ ...last });
}

export function presetOn(id: string): boolean {
  const pr = LAB_PRESETS.find((x) => x.id === id);
  return !!pr && Object.keys(pr.values).length > 0 && Object.entries(pr.values).every(([k, v]) => labValue(k) === v);
}

/** Пресет — поверх текущих чисел; включённый — снимается (его числа к исходным) */
export function togglePreset(id: string): void {
  const pr = LAB_PRESETS.find((x) => x.id === id);
  if (!pr) return;
  const on = presetOn(id);
  let changed = false;
  for (const [path, v] of Object.entries(pr.values)) {
    const p = PARAMS.get(path)!;
    changed = put(p, on ? p.def : v) || changed;
  }
  commit(changed);
}

/** Рецепт для обмена: JSON только изменённых чисел */
export function exportRecipe(): string {
  return JSON.stringify(Object.fromEntries([...values].sort(([a], [b]) => a.localeCompare(b))));
}

/** Разбор чужого рецепта без применения; null — это не JSON-объект */
export function parseRecipe(text: string): { values: Record<string, number>; skipped: number } | null {
  if (typeof text !== 'string' || text.length > RECIPE_MAX_CHARS) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null;
  return sanitize(raw);
}

/** Вставить рецепт: заменяет текущие числа. Ни одного годного числа — ничего не меняется */
export function importRecipe(text: string): RecipeResult {
  const r = parseRecipe(text);
  const applied = r ? Object.keys(r.values).length : 0;
  if (r && applied > 0) replaceAll(r.values);
  return { applied, skipped: r?.skipped ?? 0 };
}
