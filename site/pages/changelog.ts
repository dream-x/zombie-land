import { AUTHOR_EMAIL } from '../../src/core/contact';
import type { SiteCtx } from '../ctx';
import { esc, text } from '../text';

interface Release {
  version: string;
  date: string;
  ru: [string, ...string[]];
  en: [string, ...string[]];
}

// Только изменения для игроков. Внутренний CHANGELOG.md содержит и записи об инфраструктуре.
export const releases: Release[] = [
  {
    version: '0.1.1',
    date: '2026-12-20',
    ru: [
      'Автопауза на телефоне',
      'Если повернуть телефон вертикально, бой и таймеры остановятся. Верни экран в горизонтальное положение и нажми «Продолжить».',
      'В меню игры и на сайте появилась подсказка для телефона. Она показывает, где вести пальцем, как стрелять и менять оружие.',
      'Теперь здесь можно посмотреть историю версий и написать автору об ошибке или предложить идею.',
    ],
    en: [
      'Auto-pause on phones',
      'Turning your phone upright pauses combat and timers. Turn it sideways and tap Resume to keep playing.',
      'A new phone guide in the game and on the site shows where to drag, how to fire and how to switch weapons.',
      'You can now browse past releases and email the author to report a bug or suggest an idea.',
    ],
  },
  {
    version: '0.1.0',
    date: '2026-12-20',
    ru: [
      'Ночная смена',
      'В «Городах» бери талон на особое поручение. За пять разных поручений получишь пять печатей в книжку курьера.',
      'В рейсе дня у всех один маршрут и одно задание. Лучшее время остаётся в браузере. Новый рейс открывается в 00:00 UTC.',
      'Приманка отвлекает толпу на четыре секунды. Заряд возвращается за 12 убийств. В «Вскрытии» розовые стрелки ведут к ближайшему ящику.',
      'После вручения можно закрыть смену и сохранить результат или ехать дальше с улучшением.',
    ],
    en: [
      'Night Shift',
      'Pick a special order in Cities. Complete all five types to fill your courier logbook with stamps.',
      'Daily Run gives everyone the same route and order. Your best time stays in your browser. The route changes at 00:00 UTC.',
      'Drop a decoy to distract a crowd for four seconds. Recharge it with 12 kills. In Unboxed, pink arrows lead to the nearest crate.',
      'After delivery, end the shift to record your score or take an upgrade and drive on.',
    ],
  },
  {
    version: '0.0.4',
    date: '2026-11-16',
    ru: [
      'Передышка для монтировки',
      'После 15 ударов подряд монтировка бьёт медленнее и слабее. Сделай паузу, пока шкала в ячейке оружия снова заполнится.',
    ],
    en: [
      'Crowbar stamina',
      'After 15 swings in a row the crowbar slows down and hits less hard. Rest until the bar in the weapon slot fills up.',
    ],
  },
  {
    version: '0.0.3',
    date: '2026-11-16',
    ru: [
      'Кнопки на телефоне',
      'Исправили касания на плакатах. Теперь можно выехать, выбрать улучшение, начать новый забег и вернуться в меню.',
    ],
    en: [
      'Touch buttons',
      'Fixed taps on posters so you can start a delivery, choose an upgrade, restart and return to the menu.',
    ],
  },
  {
    version: '0.0.2',
    date: '2026-11-16',
    ru: [
      'Два пальца на экране',
      'Добавили сенсорные стики, доводку прицела, смену оружия касанием и кнопки паузы и взаимодействия.',
    ],
    en: [
      'Two thumbs on the screen',
      'Added touch sticks, aim assist, tap-to-switch weapons, pause and interaction buttons.',
    ],
  },
  {
    version: '0.0.1',
    date: '2026-11-16',
    ru: [
      'Первая публичная бета',
      'Открыли «Арену» и «Города» в браузере. Для общей таблицы рекордов можно войти по коду из письма.',
    ],
    en: [
      'First public beta',
      'Arena and Cities went live in the browser. Sign in with an email code to post your scores on the shared leaderboard.',
    ],
  },
];

export function renderChangelog(ctx: SiteCtx): string {
  const { lang } = ctx;
  const ru = lang === 'ru';
  const date = new Intl.DateTimeFormat(ru ? 'ru-RU' : 'en-GB', { dateStyle: 'long', timeZone: 'UTC' });
  const entries = releases
    .map((r) => {
      const [title, ...notes] = r[lang];
      const id = 'v' + r.version;
      return (
        `<article id="${id}" class="release poster"><div class="release-tag">` +
        `<a href="#${id}">v${r.version}</a><time datetime="${r.date}">${date.format(new Date(r.date))}</time></div>` +
        `<div class="release-copy"><h2>${esc(title)}</h2><ul class="rules">${notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>` +
        (r.version === '0.1.1'
          ? `<a class="btn btn-yellow" href="/?lang=${lang}#mobile">${ru ? 'Как играть на телефоне' : 'Phone controls'}</a>`
          : '') +
        (r.version === '0.1.0'
          ? `<a class="btn" href="/play.html?lang=${lang}&amp;mode=city">${ru ? 'Выбрать рейс' : 'Choose a route'}</a>`
          : '') +
        '</div></article>'
      );
    })
    .join('');
  return (
    `<div class="wrap updates"><h1 class="page-title">${ru ? 'История обновлений' : 'Changelog'}</h1>` +
    `<aside class="author-note"><strong>${text(lang).nav.contact}</strong>` +
    `<span>${ru ? 'Нашли ошибку? Укажите режим, устройство и версию игры.' : 'Found a bug? Include the mode, device and game version.'}</span>` +
    `<a href="mailto:${AUTHOR_EMAIL}">${AUTHOR_EMAIL}</a></aside>` +
    entries +
    '</div>'
  );
}
