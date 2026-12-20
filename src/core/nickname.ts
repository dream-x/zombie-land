// Ник по умолчанию: «прилагательное + должность» в казённо-зомбийном тоне — «Ржавый Прораб», «Sleepy Janitor».
// Один модуль на всех: игра (профиль без входа), сайт (кнопка «другой ник», мок API) и сервер (новый аккаунт).
// Сервер запускает этот файл без сборки (Node сам снимает типы), поэтому здесь нет импортов и только стираемый TS.
// Банки слов подобраны вручную: без оскорблений, болезней, внешности и национальностей.

export type NickLang = 'ru' | 'en';
/** Случайное целое 0..n-1. В игре и на сайте — Math.random, на сервере — crypto.randomInt */
export type Pick = (n: number) => number;

/** Предел длины имени в знаках — один для сервера, сайта и игры */
export const NAME_MAX = 20;

/** Прилагательные в мужском и женском роде */
const RU_ADJ: [string, string][] = [
  ['Ржавый', 'Ржавая'],
  ['Сонный', 'Сонная'],
  ['Внештатный', 'Внештатная'],
  ['Списанный', 'Списанная'],
  ['Просроченный', 'Просроченная'],
  ['Бодрый', 'Бодрая'],
  ['Хмурый', 'Хмурая'],
  ['Ночной', 'Ночная'],
  ['Сменный', 'Сменная'],
  ['Временный', 'Временная'],
  ['Запасной', 'Запасная'],
  ['Ворчливый', 'Ворчливая'],
  ['Бессменный', 'Бессменная'],
  ['Образцовый', 'Образцовая'],
  ['Дежурный', 'Дежурная'],
  ['Старший', 'Старшая'],
  ['Младший', 'Младшая'],
  ['Сверхурочный', 'Сверхурочная'],
  ['Внеплановый', 'Внеплановая'],
  ['Пунктуальный', 'Пунктуальная'],
  ['Неучтённый', 'Неучтённая'],
  ['Заслуженный', 'Заслуженная'],
  ['Голодный', 'Голодная'],
  ['Липкий', 'Липкая'],
  ['Зелёный', 'Зелёная'],
  ['Шаркающий', 'Шаркающая'],
  ['Отважный', 'Отважная'],
  ['Вечный', 'Вечная'],
  ['Бумажный', 'Бумажная'],
  ['Казённый', 'Казённая'],
  ['Премированный', 'Премированная'],
  ['Квартальный', 'Квартальная'],
  ['Штатный', 'Штатная'],
  ['Резервный', 'Резервная'],
  ['Мятый', 'Мятая'],
  ['Тихий', 'Тихая'],
  ['Местный', 'Местная'],
  ['Бравый', 'Бравая'],
  ['Лихой', 'Лихая'],
  ['Неспящий', 'Неспящая'],
];

/** Должности и местные жители; f — женский род */
const RU_NOUN: [string, 'm' | 'f'][] = [
  ['Прораб', 'm'],
  ['Вахтёр', 'm'],
  ['Сантехник', 'm'],
  ['Завхоз', 'm'],
  ['Сторож', 'm'],
  ['Электрик', 'm'],
  ['Курьер', 'm'],
  ['Дворник', 'm'],
  ['Инспектор', 'm'],
  ['Стажёр', 'm'],
  ['Диспетчер', 'm'],
  ['Лаборант', 'm'],
  ['Кочегар', 'm'],
  ['Монтёр', 'm'],
  ['Ревизор', 'm'],
  ['Обходчик', 'm'],
  ['Бригадир', 'm'],
  ['Счетовод', 'm'],
  ['Экспедитор', 'm'],
  ['Кладовщик', 'm'],
  ['Слесарь', 'm'],
  ['Табельщик', 'm'],
  ['Снабженец', 'm'],
  ['Бухгалтер', 'm'],
  ['Сменщик', 'm'],
  ['Грузчик', 'm'],
  ['Истопник', 'm'],
  ['Почтальон', 'm'],
  ['Архивариус', 'm'],
  ['Ключник', 'm'],
  ['Фонарщик', 'm'],
  ['Связист', 'm'],
  ['Шаркун', 'm'],
  ['Бегун', 'm'],
  ['Плевун', 'm'],
  ['Зомби', 'm'],
  ['Кладовщица', 'f'],
  ['Табельщица', 'f'],
  ['Крановщица', 'f'],
  ['Буфетчица', 'f'],
  ['Лаборантка', 'f'],
  ['Уборщица', 'f'],
  ['Кассирша', 'f'],
  ['Вахтёрша', 'f'],
  ['Машинистка', 'f'],
  ['Повариха', 'f'],
  ['Нормировщица', 'f'],
  ['Методистка', 'f'],
  ['Стрелочница', 'f'],
];

const EN_ADJ = [
  'Rusty',
  'Sleepy',
  'Overdue',
  'Temporary',
  'Spare',
  'Grumpy',
  'Nocturnal',
  'Senior',
  'Junior',
  'Acting',
  'Unpaid',
  'Overtime',
  'Sticky',
  'Green',
  'Shuffling',
  'Punctual',
  'Decorated',
  'Hungry',
  'Brave',
  'Expired',
  'Unlisted',
  'Off-Duty',
  'Laminated',
  'Certified',
  'Freelance',
  'Stamped',
  'Notarized',
  'Damp',
  'Dutiful',
  'Tireless',
  'Undead',
  'Groggy',
  'Wobbly',
  'Promoted',
  'Quarterly',
  'Standby',
  'Gloomy',
  'Cheerful',
  'Loyal',
  'Soggy',
  'Crumpled',
];

const EN_NOUN = [
  'Foreman',
  'Janitor',
  'Clerk',
  'Plumber',
  'Watchman',
  'Storekeeper',
  'Electrician',
  'Courier',
  'Inspector',
  'Intern',
  'Dispatcher',
  'Auditor',
  'Stoker',
  'Lineman',
  'Accountant',
  'Caretaker',
  'Notary',
  'Cashier',
  'Librarian',
  'Typist',
  'Porter',
  'Surveyor',
  'Shuffler',
  'Spitter',
  'Runner',
  'Zombie',
  'Keymaster',
  'Lamplighter',
  'Gatekeeper',
  'Archivist',
  'Timekeeper',
  'Bookkeeper',
  'Doorman',
  'Supervisor',
  'Stocktaker',
  'Signalman',
  'Postie',
];

/** Банки слов — для тестов: проверить, что каждая пара влезает и проходит проверку имени */
export const NICK_BANKS = { ru: { adj: RU_ADJ, noun: RU_NOUN }, en: { adj: EN_ADJ, noun: EN_NOUN } };

const mathPick: Pick = (n) => Math.floor(Math.random() * n);

/** Случайный ник на языке игрока, не длиннее max знаков: сначала должность, потом прилагательное, которое влезает */
export function randomNickname(lang: NickLang, pick: Pick = mathPick, max = NAME_MAX): string {
  let adjs: string[];
  let noun: string;
  if (lang === 'ru') {
    const [word, gender] = RU_NOUN[pick(RU_NOUN.length)];
    noun = word;
    adjs = RU_ADJ.map((a) => a[gender === 'f' ? 1 : 0]);
  } else {
    noun = EN_NOUN[pick(EN_NOUN.length)];
    adjs = EN_ADJ;
  }
  const fit = adjs.filter((a) => [...a].length + 1 + [...noun].length <= max);
  return fit.length ? `${fit[pick(fit.length)]} ${noun}` : noun.slice(0, max);
}

/** Пустое имя и прежние заглушки «Аноним» / «Anonymous» — заменить случайным ником */
export function isPlaceholderName(name: string): boolean {
  const s = name.trim().toLowerCase();
  return s === '' || s === 'аноним' || s === 'anonymous';
}

/** Похоже на адрес почты: такое имя не принимаем, чтобы игрок случайно не выставил email в общую таблицу */
export function looksLikeEmail(name: string): boolean {
  return /[^\s@]+@[^\s@]+\.[^\s@]+/.test(name);
}
