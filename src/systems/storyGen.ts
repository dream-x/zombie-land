// Генератор сюжета режима «Города» (M13): код только собирает текст из банков src/data/story/{ru,en}.json.
// Каждый город — адрес доставки: брифинг-накладная (груз, получатель, адрес), получатель — босс города, после него — «распишитесь».
// Слоты: {name} — как есть, {Name} — с заглавной, {NAME} — прописными. Русские падежи хранятся готовыми формами в банке.
// Договорённость с вызывающим: seed забега постоянный, level растёт — тогда крючок в outro называет город level + 1.
import { createRng, type Rng } from '../core/rng';
import ru from '../data/story/ru.json';
import en from '../data/story/en.json';
import type { GoalKind } from './cityGen';

export type Lang = 'ru' | 'en';
export interface CityStory {
  cityName: string;
  /** цель города: от неё задача брифинга, строка задачи, подсказки и надпись у двери */
  goal: GoalKind;
  districtNames: Record<string, string>;
  /** накладная: что везём, кому (получатель — босс этого города), куда */
  waybill: { cargo: string; to: string; address: string };
  briefing: { title: string; lines: string[] };
  objectiveKey: string;
  objectiveBoss: string;
  keyName: string;
  keyPickup: string;
  /** часть цели сделана (половинка, рубильник, носитель упал); у простого ключа — пусто */
  goalPart: string;
  doorLocked: string;
  bossIntro: { name: string; title: string; line: string };
  bossDefeated: string;
  outro: { title: string; lines: string[] };
  death: { title: string; lines: string[] };
  rumors: string[];
}
export interface BossIds {
  chassis: 'brute' | 'crawler' | 'truck' | 'cyborg';
  weapons: ('charge' | 'barrage' | 'shockwave' | 'summon' | 'flame' | 'mines')[];
  mod: 'armored' | 'enrage' | 'split' | 'regen' | null;
}

/** Лимиты вёрстки в знаках */
export const STORY_LIMITS = {
  city: 20,
  line: 60,
  objective: 34,
  pickup: 40,
  door: 40,
  rumor: 28,
  cargo: 30,
  waybill: 48,
} as const;
export const DISTRICT_KINDS = ['blocks', 'market', 'factory', 'yard', 'ruins', 'park'] as const;

type Bank = typeof ru;
type Vars = Record<string, string>;
const banks: Record<Lang, Bank> = { ru, en };
const GENDERS = ['m', 'f', 'n', 'p'];

function mix(a: number, b: number, c: number): number {
  let h = (a >>> 0) ^ Math.imul(b + 1, 0x9e3779b1) ^ Math.imul(c + 1, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

function fill(template: string, vars: Vars): string {
  return template.replace(/\{(\w+)\}/g, (slot, raw: string) => {
    const v = vars[raw.toLowerCase()];
    if (v === undefined) return slot;
    if (raw.length > 1 && raw === raw.toUpperCase()) return v.toUpperCase();
    return raw[0] === raw[0].toUpperCase() ? cap(v) : v;
  });
}

/** «Нижний|Нижняя|Нижнее» → форма по роду; в английском форма одна */
function form(forms: string, gender: string): string {
  const all = forms.split('|');
  return all[GENDERS.indexOf(gender)] ?? all[0];
}

/** Порядок обхода банка: перестановка зависит только от сида, уровень сдвигает начало —
 *  соседние города одного забега не получают один и тот же шаблон, ключ или место. */
function order(n: number, seed: number, level: number, salt: number): number[] {
  const rng = createRng(mix(seed, salt, 7));
  const idx = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = rng.int(0, i);
    [idx[i], idx[j]] = [idx[j], idx[i]];
  }
  return idx.map((_, i) => idx[(i + level) % n]);
}

function cycle<T>(items: readonly T[], seed: number, level: number, salt: number): T {
  return items[order(items.length, seed, level, salt)[0]];
}

/** Первый по порядку шаблон, который после подстановки влезает в лимит; иначе самый короткий */
function pickFit(templates: readonly string[], vars: Vars, limit: number, seed: number, level: number, salt: number): string {
  let shortest = '';
  for (const i of order(templates.length, seed, level, salt)) {
    const s = fill(templates[i], vars);
    if (s.length <= limit) return s;
    if (!shortest || s.length < shortest.length) shortest = s;
  }
  return shortest;
}

function cityName(bank: Bank, seed: number, level: number, prev?: string): string {
  const c = bank.city;
  const rng = createRng(mix(seed, level, 1));
  const fresh = (name: string, stem: string, prefix: string): boolean =>
    name.length <= STORY_LIMITS.city && name !== prev && !(prev && (prev.includes(stem) || (prefix && prev.startsWith(prefix))));
  for (let attempt = 0; attempt < 60; attempt++) {
    // чаще — «прилагательное + место» (Гнилые Броды, Чёрный Посад), реже — одно слово (Скрипаевск, Тленск-3)
    if (rng.chance(0.7)) {
      const place = rng.pick(c.places);
      const prefix = form(rng.pick(c.prefixes), place.g);
      if (prefix !== place.s && fresh(`${prefix} ${place.s}`, place.s, prefix)) return `${prefix} ${place.s}`;
      continue;
    }
    const stem = rng.pick(c.stems);
    const suffix = rng.pick(c.suffixes);
    const name = stem + suffix.s + (rng.chance(0.2) ? rng.pick(c.postfixes) : '');
    if (fresh(name, stem, '')) return name;
  }
  // запасной путь: голое имя из первого подходящего корня
  for (const stem of c.stems) {
    const name = stem + c.suffixes[level % c.suffixes.length].s;
    if (fresh(name, stem, '')) return name;
  }
  return c.stems[0] + c.suffixes[0].s;
}

/** Кварталы берутся случайно на каждый город (не по кругу): у коротких банков круг вернул бы тот же набор через 4 города */
function districts(bank: Bank, seed: number, level: number): Record<string, string> {
  const d = bank.districts;
  const rng = createRng(mix(seed, level, 4));
  const honors = order(d.honors.length, mix(seed, level, 5), 0, 20);
  const out: Record<string, string> = {};
  DISTRICT_KINDS.forEach((kind, i) => {
    const k = d.kinds[kind];
    out[kind] = fill(rng.pick(d.patterns), { head: rng.pick(k.heads), name: rng.pick(k.names), honor: d.honors[honors[i]] });
  });
  return out;
}

function bossIntro(bank: Bank, rng: Rng, boss: BossIds, n: () => string): { name: string; title: string; line: string; nick: string } {
  const b = bank.boss;
  const chassis = b.chassis[boss.chassis];
  // без оружия босс всё равно получает прозвище: по шасси таран уместен для любого
  const weapons = boss.weapons.length ? boss.weapons : (['charge'] as BossIds['weapons']);
  const noun = rng.pick(chassis.nouns);
  const nick = rng.pick(b.weapons[weapons[0]].nicks);
  const name = fill(b.namePattern, { mod: form(rng.pick(b.mods[boss.mod ?? 'none']), noun.g), noun: noun.s, nick });
  const tags = weapons.slice(1).map((w) => rng.pick(b.weapons[w].tags));
  const title = [fill(rng.pick(chassis.titles), { n: n() }), ...tags].join(', ');
  const line = rng.pick(b.weapons[weapons[weapons.length - 1]].lines);
  return { name, title, line, nick };
}

function rumors(bank: Bank, rng: Rng, vars: Vars, seed: number, level: number): string[] {
  const r = bank.texts.rumors;
  // не больше одной надписи с прозвищем босса, иначе стены твердят одно и то же
  let nickUsed = false;
  const slotted = order(r.slotted.length, seed, level * 2, 40)
    .filter((i) => {
      const withNick = r.slotted[i].includes('{NICK}');
      if ((withNick && nickUsed) || fill(r.slotted[i], vars).length > STORY_LIMITS.rumor) return false;
      nickUsed ||= withNick;
      return true;
    })
    .slice(0, 2)
    .map((i) => fill(r.slotted[i], vars));
  const fixed = order(r.fixed.length, seed, level * 4, 41)
    .slice(0, 6 - slotted.length)
    .map((i) => r.fixed[i]);
  const all = [...slotted, ...fixed];
  for (let i = all.length - 1; i > 0; i--) {
    const j = rng.int(0, i);
    [all[i], all[j]] = [all[j], all[i]];
  }
  return all;
}

/** Груз забега «Арены»: из того же банка, что и накладные городов, по сиду забега */
export function cargoName(seed: number, lang: Lang): string {
  return cap(cycle(banks[lang].words.cargos, seed, 0, 14));
}

/** Строка задачи у целей из нескольких частей короче: сцена дописывает «1/3» */
export const PROGRESS_GOALS: readonly GoalKind[] = ['halves', 'switches'];

export function generateStory(
  seed: number,
  level: number,
  lang: Lang,
  boss: BossIds,
  prevCityName?: string,
  goal: GoalKind = 'key',
): CityStory {
  const bank = banks[lang];
  const t = bank.texts;
  const tier = level <= 2 ? 0 : level <= 5 ? 1 : 2;
  const rng = createRng(mix(seed, level, 2));
  const n = (): string => String(rng.int(2, 199));

  const city = cityName(bank, seed, level, prevCityName);
  const next = cityName(bank, seed, level + 1, city);
  // новый адрес — новый груз: соседние города одного маршрута везут разное
  const cargo = cycle(bank.words.cargos, seed, level, 14);
  const key = cycle(bank.words.keys, seed, level, 10);
  const place = cycle(bank.words.places, seed, level, 11);
  const intro = bossIntro(bank, createRng(mix(seed, level, 3)), boss, n);

  const placeVars: Vars = { placenom: place.nom, placegen: place.gen, to: place.to, at: place.at };
  const tail = fill(key.tail, placeVars);
  const vars: Vars = {
    ...placeVars,
    city,
    next,
    level: String(level),
    keynom: key.nom,
    keyacc: key.acc,
    keygen: key.gen,
    keyfull: `${key.nom} ${tail}`,
    keyfullacc: `${key.acc} ${tail}`,
    official: cycle(bank.words.officials, seed, level, 12),
    nick: intro.nick,
  };
  vars.cause = fill(cycle(bank.words.causes, seed, level, 13), vars);
  const line = (templates: readonly string[], salt: number, limit: number = STORY_LIMITS.line): string =>
    pickFit(templates, { ...vars, n: n() }, limit, seed, level, salt);

  // у ключа — общие тексты; у остальных целей — свои, тем же числом вызовов: сюжет ключа не меняется
  const g = goal === 'key' ? null : t.goals[goal];
  const objective = PROGRESS_GOALS.includes(goal) ? STORY_LIMITS.objective - 4 : STORY_LIMITS.objective;
  const briefingLines = [line(t.briefing.situation[tier], 50), line(g ? g.task : t.briefing.task, 51)];
  // третья строка — как обращаться с грузом: в первых городах всегда (учит, что удар в спину мнёт груз), дальше — вперемешку с ТБ
  briefingLines.push(line(tier === 0 || rng.chance(0.5) ? t.waybill.notes : t.briefing.safety, 52));

  const story: CityStory = {
    cityName: city,
    goal,
    districtNames: districts(bank, seed, level),
    waybill: {
      cargo: cap(cargo),
      to: cap(line(t.waybill.to, 70, STORY_LIMITS.waybill)),
      address: line(t.waybill.address, 71, STORY_LIMITS.waybill),
    },
    briefing: { title: line(t.briefing.titles[tier], 53), lines: briefingLines },
    objectiveKey: line(g ? g.objective : t.objectiveKey, 54, objective),
    objectiveBoss: line(t.objectiveBoss, 55, STORY_LIMITS.objective),
    keyName: vars.keyfull,
    keyPickup: line(g ? g.pickup : t.keyPickup, 56, STORY_LIMITS.pickup),
    goalPart: '',
    doorLocked: line(g ? g.door : t.doorLocked, 57, STORY_LIMITS.door),
    bossIntro: { name: intro.name, title: intro.title, line: intro.line },
    bossDefeated: line(t.bossDefeated, 58),
    outro: { title: line(t.outro.titles, 59), lines: [line(t.outro.done, 60), line(t.outro.hook[tier], 61)] },
    death: { title: line(t.death.titles, 62), lines: [line(t.death.place, 63), line(t.death.cause, 64), line(t.death.verdict, 65)] },
    rumors: rumors(bank, rng, vars, seed, level),
  };
  if (g) story.goalPart = line(g.part, 66, STORY_LIMITS.pickup);
  return story;
}
