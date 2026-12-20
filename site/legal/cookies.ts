// Политика cookie: полный список того, что сайт и игра хранят в браузере (STORAGE — его сверяет тест с кодом),
// ответ в баннере («Согласен» / «Только необходимые»), как изменить выбор и как всё удалить.
import { list, storageTable, type DocCtx, type LegalDoc } from './kit';

export function cookiesDoc(d: DocCtx): LegalDoc {
  const { P, a } = d;
  const L = (ru: string, en: string): string => (d.ru ? ru : en);
  return {
    title: L('Политика cookie', 'Cookie Policy'),
    lead: L(
      'Что сайт и игра хранят в вашем браузере, зачем и сколько, что значит ответ в баннере и как всё удалить. Рекламы, аналитики и трекеров нет.',
      'What the site and the game store in your browser, why and for how long, what your banner answer means and how to delete everything. There are no ads, analytics or trackers.',
    ),
    sections: [
      {
        id: 'what',
        h: L('Что это', 'What these are'),
        html:
          `<p>${L(
            'Cookie — небольшая запись, которую сайт оставляет в браузере и браузер отправляет обратно серверу. localStorage — хранилище браузера: оно остаётся на вашем компьютере и само на сервер не уходит. Ниже — и то и другое, потому что правила для них одинаковые.',
            'A cookie is a small record a site leaves in your browser, which the browser sends back to the server. localStorage is browser storage: it stays on your computer and is not sent to the server by itself. Both are listed below, because the same rules apply to them.',
          )}</p>` +
          `<p>${L(
            'Сайт ставит одну cookie — сессию входа, и только если вы вошли. Остальное — записи localStorage: настройки, ник и сохранения игры, ваш ответ в баннере.',
            'The site sets one cookie — the sign-in session, and only if you sign in. Everything else is localStorage: settings, nickname and game saves, and your banner answer.',
          )}</p>`,
      },
      {
        id: 'list',
        h: L('Полный список', 'Full list'),
        html:
          storageTable(d) +
          `<p>${L(
            'Больше сайт и игра ничего не записывают: ни cookie сторонних сервисов, ни пикселей, ни отпечатков браузера. Сайт не загружает ничего с чужих адресов — ни шрифтов, ни счётчиков, ни видео.',
            'The site and the game write nothing else: no third-party cookies, pixels or browser fingerprinting. The site loads nothing from other domains — no fonts, counters or videos.',
          )}</p>`,
      },
      {
        id: 'categories',
        h: L('Необходимые и необязательные', 'Necessary and optional'),
        html: list([
          L(
            '<b>Необходимые</b> — всё из списка выше. Вход держит вас в аккаунте, когда вы сами вошли; язык, ник, настройки и сохранения — это и есть игра, о которой вы просите, открывая её; ответ в баннере нужен, чтобы не спрашивать на каждой странице. Эти записи работают при любом вашем ответе.',
            '<b>Necessary</b> — everything in the list above. The session keeps you signed in after you sign in yourself; language, nickname, settings and saves are the game you ask for when you open it; the banner answer stops us asking on every page. These work whatever you answer.',
          ),
          L(
            '<b>Необязательные</b> — сейчас их нет: ни аналитики, ни рекламы, ни счётчиков посещений. Если когда-нибудь появятся, выйдет новая редакция этой политики, баннер спросит снова, и включатся они только у тех, кто ответит «Согласен».',
            '<b>Optional</b> — there are none right now: no analytics, no ads, no visit counters. If any are ever added, a new version of this policy comes out, the banner asks again, and they start only for those who answer “I agree”.',
          ),
        ]),
      },
      {
        id: 'choice',
        h: L('Ваш ответ в баннере', 'Your answer in the banner'),
        html: list([
          L(
            'При первом визите внизу страницы появляется баннер с двумя равноценными кнопками: <b>«Согласен»</b> и <b>«Только необходимые»</b>, и ссылкой на эту политику.',
            'On your first visit a banner appears at the bottom of the page with two equal buttons, <b>“I agree”</b> and <b>“Necessary only”</b>, and a link to this policy.',
          ),
          L(
            '«Согласен» — вы принимаете эту редакцию политики целиком. «Только необходимые» — работают только необходимые записи. Пока необязательных нет, сайт и игра работают одинаково при любом ответе.',
            '“I agree” means you accept this version of the policy as a whole. “Necessary only” means only necessary records work. While there are no optional ones, the site and the game work the same either way.',
          ),
          L(
            'До ответа необязательное не включается. Сам ответ, редакция политики и время хранятся в записи zombie-land.cookies в вашем браузере.',
            'Nothing optional starts before you answer. The answer, the policy version and the time are kept in the zombie-land.cookies record in your browser.',
          ),
          L(
            `Если вы вошли в аккаунт, ответ с номером редакции и временем записывается ещё и в журнал согласий на сервере — как и другие ваши согласия (подробнее — в ${a('/legal/privacy.html', 'политике конфиденциальности')}).`,
            `If you are signed in, the answer with the policy version and time is also written to the consent log on the server, like your other consents (see the ${a('/legal/privacy.html', 'Privacy Policy')}).`,
          ),
          L(
            'Страница самой игры (play.html) баннер не показывает: она пишет только необходимые записи из списка.',
            'The game page itself (play.html) does not show the banner: it writes only the necessary records from the list.',
          ),
        ]),
      },
      {
        id: 'change',
        h: L('Как изменить ответ или удалить записи', 'How to change your answer or delete the records'),
        html: list([
          L(
            'Изменить ответ — ссылка <b>«Настройки cookie»</b> в подвале любой страницы (и кнопка с тем же названием в аккаунте). Там видно, что выбрано сейчас, и можно нажать другую кнопку. «Только необходимые» — это и есть отзыв согласия.',
            'To change your answer, use the <b>“Cookie settings”</b> link in the footer of every page (or the button of the same name in your account). It shows your current choice, and you can press the other button. “Necessary only” is how you withdraw consent.',
          ),
          L(
            `Выход из аккаунта удаляет cookie сессии и отметку о входе. ${a('/account.html', 'Удаление аккаунта')} — то же плюс данные на сервере, включая журнал согласий.`,
            `Signing out removes the session cookie and the sign-in marker. ${a('/account.html', 'Deleting the account')} does the same and also removes the data on the server, including the consent log.`,
          ),
          L(
            'Очистка данных сайта в настройках браузера (обычно «Настройки → Конфиденциальность → Файлы cookie и данные сайтов») стирает всё из списка: ник, локальные рекорды, настройки и ответ в баннере. После этого игра начнёт с чистого листа и придумает новый ник, а баннер спросит снова.',
            'Clearing the site data in your browser settings (usually “Settings → Privacy → Cookies and site data”) removes everything in the list: nickname, local records, settings and the banner answer. The game then starts from scratch with a new nickname, and the banner asks again.',
          ),
          L(
            'Если запретить сайту хранить данные совсем, игра запустится, но не запомнит ни ник, ни рекорды, ни настройки, а войти в аккаунт не получится.',
            'If you block the site from storing data altogether, the game still starts but remembers no nickname, records or settings, and signing in will not work.',
          ),
        ]),
      },
      {
        id: 'server',
        h: L('Что из этого видит сервер', 'What the server sees'),
        html: `<p>${L(
          'Браузер отправляет серверу только cookie сессии — и только на адреса /api этого же сайта. Записи localStorage на сервер сами не уходят. Если вы вошли, игра после забега отправляет результат (режим, очки, уровень или город) в общую таблицу; в ней видны только ники, почта не показывается никому.',
          'The browser sends the server only the session cookie, and only to the /api addresses of this same site. localStorage records are not sent by themselves. If you are signed in, after a run the game sends the result (mode, score, level or city) to the shared leaderboard; it shows nicknames only, and your email is never shown to anyone.',
        )}</p>`,
      },
      {
        id: 'changes',
        h: L('Изменения и контакты', 'Changes and contacts'),
        html:
          `<p>${L(
            'Номер и дата редакции — вверху страницы. Когда редакция меняется, баннер появится снова.',
            'The version number and date are at the top of this page. When the version changes, the banner appears again.',
          )} ${L('Подробнее о данных аккаунта — в', 'More about account data is in the')} ${a('/legal/privacy.html', L('политике конфиденциальности', 'Privacy Policy'))}.</p>` +
          `<p>${L('Сайт ведёт', 'The site is run by')} ${P('name')}. ${L('Вопросы', 'Questions')}: ${P('email')}.</p>`,
      },
    ],
  };
}
