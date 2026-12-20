// Выбор посетителя по cookie и localStorage: «Согласен» или «Только необходимые». Баннер одинаковый в обеих версиях.
// Необходимые записи (вход, язык, настройки и сохранения игры, сам выбор) работают при любом ответе;
// необязательных сейчас нет — ни аналитики, ни рекламы. Появятся — включаются только после «Согласен»
// по новой редакции политики (allowed()), а новая редакция снова показывает баннер.
// Вошедшему игроку выбор пишется ещё и в журнал согласий на сервере (POST /api/me/consent { cookies }).
import { docVersion, type Region } from './region';

export const COOKIE_CHOICE_KEY = 'zombie-land.cookies';
/** 2 — «Согласен / Только необходимые» вместо переключателя аналитики: старый ответ не считается, баннер спросит снова */
export const COOKIE_CHOICE_VERSION = 2;

/** Минимальный интерфейс хранилища: localStorage в браузере, Map-обёртка в тестах */
export interface KV {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface CookieChoice {
  region: Region;
  /** редакция политики cookie, под которую дан ответ: новая редакция — спросить снова */
  policy: string;
  /** true — «Согласен», false — «Только необходимые» */
  all: boolean;
  at: string;
  /** id аккаунта, для которого этот ответ уже записан в журнал согласий на сервере; '' — ещё не записан */
  synced: string;
}

export const policyVersion = (region: Region): string => docVersion(region, 'cookies')?.version ?? '';

/** localStorage, если он доступен; в инкогнито и на порталах доступ может бросать исключение */
export function browserStore(): KV | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/** Действующий выбор или null — тогда нужен баннер. Чужой регион, старая версия записи или политики — как будто выбора не было. */
export function readChoice(store: KV | null, region: Region): CookieChoice | null {
  if (!store) return null;
  try {
    const raw = store.getItem(COOKIE_CHOICE_KEY);
    if (raw === null) return null;
    const b = JSON.parse(raw) as Record<string, unknown>;
    if (b.v !== COOKIE_CHOICE_VERSION || b.region !== region || b.policy !== policyVersion(region)) return null;
    return {
      region,
      policy: b.policy,
      all: b.all === true,
      at: typeof b.at === 'string' ? b.at : '',
      synced: typeof b.synced === 'string' ? b.synced : '',
    };
  } catch {
    return null;
  }
}

function write(store: KV | null, choice: CookieChoice): void {
  try {
    store?.setItem(COOKIE_CHOICE_KEY, JSON.stringify({ v: COOKIE_CHOICE_VERSION, ...choice }));
  } catch {
    // не сохранилось: баннер спросит снова на следующей странице
  }
}

export function saveChoice(store: KV | null, region: Region, all: boolean, now = new Date()): CookieChoice {
  const choice: CookieChoice = { region, policy: policyVersion(region), all, at: now.toISOString(), synced: '' };
  write(store, choice);
  return choice;
}

/** Ответ записан в журнал согласий сервера для этого аккаунта: повторно не отправлять */
export function markSynced(store: KV | null, choice: CookieChoice, userId: string): CookieChoice {
  const current = readChoice(store, choice.region);
  // Пока шёл запрос, выбор мог измениться на этой странице или в другой вкладке.
  if (!current || current.at !== choice.at || current.all !== choice.all || current.policy !== choice.policy)
    return choice;
  const next = { ...choice, synced: userId };
  write(store, next);
  return next;
}

/** Нужно ли отправить ответ в журнал: игрок вошёл, а этот ответ для его аккаунта ещё не записан */
export const needsSync = (choice: CookieChoice | null, userId: string | null): boolean =>
  !!choice && !!userId && choice.synced !== userId;

/** Можно ли включать необязательные записи. До ответа и при «Только необходимые» — нельзя. Сейчас их нет. */
export function allowed(choice: CookieChoice | null): boolean {
  return choice?.all === true;
}
