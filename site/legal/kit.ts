// Тексты документов: по версии сайта (ru — российское право, intl — GDPR/ePrivacy и др.) и по языку.
// Реквизиты оператора — только из operator.<region>.json: незаполненные видны как жёлтые [[ОПЕРАТОР: …]],
// и релизная сборка с ними падает. Это черновики для юриста, а не юридическая консультация.
import { ACCOUNT_KEY } from '../../src/core/account';
import { COOKIE_CHOICE_KEY } from '../consent';
import { PAGE_PATH, type Operator } from '../ctx';
import type { DocId, Lang, Region } from '../region';
import { esc } from '../text';

export interface Section {
  id: string;
  h: string;
  html: string;
}
export interface LegalDoc {
  title: string;
  /** одна-две фразы над содержанием: что это за документ и кому */
  lead: string;
  sections: Section[];
}

export interface DocCtx {
  lang: Lang;
  region: Region;
  ru: boolean;
  /** поле реквизитов: значение или видимый плейсхолдер */
  P(key: string): string;
  /** ссылка на другой документ или страницу сайта */
  a(path: string, label: string): string;
}

const PH = /^\[\[.*\]\]$/s;

export function docCtx(lang: Lang, region: Region, op: Operator): DocCtx {
  return {
    lang,
    region,
    ru: lang === 'ru',
    P(key) {
      const v = op[key];
      if (typeof v !== 'string') throw new Error(`operator.${region}.json: нет поля «${key}»`);
      if (PH.test(v)) return `<span class="ph">${esc(v)}</span>`;
      if (key === 'email') return `<a href="mailto:${esc(v)}">${esc(v)}</a>`;
      if (key === 'siteUrl') return `<a href="${esc(v)}">${esc(v)}</a>`;
      return esc(v);
    },
    a: (path, label) => `<a href="${esc(path)}">${label}</a>`,
  };
}

export const docPath = (doc: DocId): string => PAGE_PATH[doc];

/** Всё, что сайт и игра хранят в браузере. Тест сверяет список с ключами в коде. */
export interface StorageRow {
  key: string;
  kind: 'cookie' | 'localStorage';
  who: Record<Lang, string>;
  /** коротко — для окна «Настройки cookie» */
  short: Record<Lang, string>;
  purpose: Record<Lang, string>;
  life: Record<Lang, string>;
}

const UNTIL_CLEARED = { ru: 'пока вы не очистите данные сайта в браузере', en: 'until you clear the site data in your browser' };

export const STORAGE: StorageRow[] = [
  {
    key: 'zl_session',
    kind: 'cookie',
    who: { ru: 'сервер, после входа', en: 'server, after you sign in' },
    short: { ru: 'вход в аккаунт', en: 'sign-in' },
    purpose: {
      ru: 'держит вас в аккаунте: случайный токен сессии, по которому сервер узнаёт аккаунт. HttpOnly — скрипты страницы его не видят; SameSite=Lax; по HTTPS — Secure. Без входа не ставится',
      en: 'keeps you signed in: a random session token the server uses to find your account. HttpOnly — page scripts cannot read it; SameSite=Lax; Secure over HTTPS. Not set unless you sign in',
    },
    life: {
      ru: '30 дней, продлевается, пока вы заходите; удаляется при выходе и удалении аккаунта',
      en: '30 days, extended while you keep visiting; removed when you sign out or delete the account',
    },
  },
  {
    key: ACCOUNT_KEY,
    kind: 'localStorage',
    who: { ru: 'сайт, после входа', en: 'site, after you sign in' },
    short: { ru: 'отметка «вошёл как…»', en: '“signed in as…” marker' },
    purpose: {
      ru: 'отметка «вошёл как…»: номер аккаунта и ник (без почты). По ней игра понимает, что результаты можно отправлять в общую таблицу',
      en: '“signed in as…” marker: account number and nickname (no email). The game uses it to know it may send results to the shared leaderboard',
    },
    life: {
      ru: 'до выхода, удаления аккаунта или очистки данных сайта в браузере',
      en: 'until you sign out, delete the account or clear the site data in your browser',
    },
  },
  {
    key: COOKIE_CHOICE_KEY,
    kind: 'localStorage',
    who: { ru: 'сайт, после вашего ответа в баннере', en: 'site, after you answer the banner' },
    short: { ru: 'ваш ответ в баннере cookie', en: 'your cookie banner answer' },
    purpose: {
      ru: 'ваш ответ: «Согласен» или «Только необходимые», версия сайта, редакция этой политики и время ответа. Без него баннер появлялся бы на каждой странице',
      en: 'your answer — “I agree” or “Necessary only” — with the site version, the version of this policy and the time. Without it the banner would show on every page',
    },
    life: {
      ru: 'пока вы его не измените или не очистите данные сайта; при новой редакции политики спросим снова',
      en: 'until you change it or clear the site data; we ask again when this policy changes',
    },
  },
  {
    key: 'zombie-land.profile',
    kind: 'localStorage',
    who: { ru: 'игра и сайт', en: 'game and site' },
    short: { ru: 'ник, язык, режим, статистика', en: 'nickname, language, mode, statistics' },
    purpose: {
      ru: 'ник в меню игры (случайный, пока вы не смените), язык сайта и игры, выбранный режим и статистика забегов: сколько забегов и убитых зомби, лучшие результаты',
      en: 'nickname in the game menu (random until you change it), site and game language, chosen mode and run statistics: runs, zombies killed, best results',
    },
    life: UNTIL_CLEARED,
  },
  {
    key: 'zombie-land.settings',
    kind: 'localStorage',
    who: { ru: 'игра', en: 'game' },
    short: { ru: 'настройки игры', en: 'game settings' },
    purpose: {
      ru: 'настройки игры: громкость музыки и звуков, музыка вкл/выкл, сложность, темп, тряска камеры, свет',
      en: 'game settings: music and sound volume, music on/off, difficulty, speed, camera shake, light',
    },
    life: UNTIL_CLEARED,
  },
  {
    key: 'zombie-land.lab',
    kind: 'localStorage',
    who: { ru: 'игра, когда вы меняете числа в лаборатории', en: 'game, when you change numbers in the lab' },
    short: { ru: 'рецепт лаборатории', en: 'lab recipe' },
    purpose: {
      ru: 'рецепт лаборатории: какие числа игры вы изменили (урон, скорость зомби, темнота…) и прошлый рецепт, чтобы его можно было вернуть. Только числа, без личных данных; на сервер не уходит',
      en: 'lab recipe: which game numbers you changed (damage, zombie speed, darkness…) and the previous recipe so you can bring it back. Numbers only, no personal data; never sent to the server',
    },
    life: UNTIL_CLEARED,
  },
  {
    key: 'zombie-land.scores',
    kind: 'localStorage',
    who: { ru: 'игра', en: 'game' },
    short: { ru: 'рекорды «Арены» на этом компьютере', en: 'Arena records on this computer' },
    purpose: {
      ru: 'локальная доска почёта «Арены»: 10 лучших результатов на этом компьютере (ник, очки, уровень, дата). На сервер сама не уходит',
      en: 'local Arena leaderboard: the 10 best results on this computer (nickname, score, level, date). Not sent to the server by itself',
    },
    life: UNTIL_CLEARED,
  },
  {
    key: 'zombie-land.cityScores',
    kind: 'localStorage',
    who: { ru: 'игра', en: 'game' },
    short: { ru: 'рекорды «Городов» на этом компьютере', en: 'Cities records on this computer' },
    purpose: {
      ru: 'локальная доска почёта «Городов»: 10 лучших походов на этом компьютере (ник, очки, сколько городов пройдено, где кончился поход). На сервер сама не уходит',
      en: 'local Cities leaderboard: the 10 best campaigns on this computer (nickname, score, cities cleared, where the campaign ended). Not sent to the server by itself',
    },
    life: UNTIL_CLEARED,
  },
];


export function storageTable(d: DocCtx): string {
  const head = d.ru ? ['Название', 'Тип', 'Кто ставит', 'Зачем', 'Срок'] : ['Name', 'Type', 'Set by', 'Purpose', 'Lifetime'];
  const kind = (k: StorageRow['kind']) => (k === 'cookie' ? 'cookie' : d.ru ? 'localStorage (хранилище браузера)' : 'localStorage (browser storage)');
  return (
    `<div class="table-scroll"><table class="doc-table"><thead><tr>${head.map((h) => `<th scope="col">${h}</th>`).join('')}</tr></thead><tbody>` +
    STORAGE.map(
      (r) =>
        `<tr><th scope="row"><code>${r.key.replace('.', '.<wbr>')}</code></th><td data-label="${head[1]}">${kind(r.kind)}</td><td data-label="${head[2]}">${r.who[d.lang]}</td>` +
        `<td data-label="${head[3]}">${r.purpose[d.lang]}</td><td data-label="${head[4]}">${r.life[d.lang]}</td></tr>`,
    ).join('') +
    `</tbody></table></div>`
  );
}

export const list = (items: string[]): string => `<ul>${items.map((i) => `<li>${i}</li>`).join('')}</ul>`;
