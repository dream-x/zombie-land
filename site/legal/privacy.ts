// Политика конфиденциальности. Факты — из сервера (server/db.ts, config.ts): что хранится и сколько.
// ru — по 152-ФЗ (основания ст. 6, права ст. 14, отзыв согласия ст. 9), intl — по GDPR (ст. 6, ст. 12–22).
import { list, type DocCtx, type LegalDoc } from './kit';

export function privacyDoc(d: DocCtx): LegalDoc {
  const { P, a } = d;
  const L = (ru: string, en: string): string => (d.ru ? ru : en);
  const RF = d.region === 'ru';
  const acc = (label: string) => a('/account.html', label);

  // основания обработки: у каждой версии свои нормы
  const basis = RF
    ? {
        account: L(
          'Согласие (п. 1 ч. 1 ст. 6 152-ФЗ) и исполнение пользовательского соглашения (п. 5 ч. 1 ст. 6)',
          'Consent (Art. 6(1)(1) of Federal Law 152-FZ) and performance of the Terms of Use (Art. 6(1)(5))',
        ),
        proof: L(
          'Обязанность оператора доказать получение согласия (ч. 3 ст. 9 152-ФЗ)',
          "The operator's duty to prove that consent was obtained (Art. 9(3) of 152-FZ)",
        ),
        security: L(
          'Согласие; обеспечение безопасности данных (ст. 19 152-ФЗ)',
          'Consent; keeping the data secure (Art. 19 of 152-FZ)',
        ),
        mail: L(
          'Отдельное согласие — галочка при входе или в аккаунте (ч. 1 ст. 18 закона «О рекламе»)',
          'Separate consent — a checkbox at sign-in or in the account (Art. 18(1) of the Federal Law on Advertising)',
        ),
      }
    : {
        account: L('Договор — ст. 6(1)(b) GDPR', 'Contract — Art. 6(1)(b) GDPR'),
        proof: L(
          'Законный интерес — ст. 6(1)(f): доказать, что документы приняты, и разбирать злоупотребления',
          'Legitimate interests — Art. 6(1)(f): proving acceptance of the documents and handling abuse',
        ),
        security: L(
          'Законный интерес — ст. 6(1)(f): защита от перебора кодов и спама',
          'Legitimate interests — Art. 6(1)(f): protection against code guessing and spam',
        ),
        mail: L('Согласие — ст. 6(1)(a) GDPR, отзывается в любой момент', 'Consent — Art. 6(1)(a) GDPR, can be withdrawn at any time'),
      };
  const untilDeleted = L('Пока аккаунт не удалён', 'Until you delete the account');
  const rows: [string, string, string, string][] = [
    [
      L('Email', 'Email address'),
      L('Вход по коду из письма; письма о вашем аккаунте', 'Signing in with an emailed code; messages about your account'),
      basis.account,
      untilDeleted,
    ],
    [
      L('Имя в таблице рекордов', 'Leaderboard name'),
      L('Показ рядом с вашими результатами в общей таблице — его видят все', 'Shown next to your results on the shared leaderboard — visible to everyone'),
      basis.account,
      L('Пока аккаунт не удалён; меняется в аккаунте', 'Until you delete the account; you can change it in the account'),
    ],
    [
      L('Язык, даты создания аккаунта и последнего входа', 'Language, account creation and last sign-in dates'),
      L('Письма на вашем языке; служебный учёт аккаунта', 'Emails in your language; account housekeeping'),
      basis.account,
      untilDeleted,
    ],
    [
      L('Результаты забегов', 'Game results'),
      L(
        'Общая таблица: режим, очки, уровень или номер города, название города и число пройденных городов, время. Храним лучший результат и последние 20 в каждом режиме',
        'The shared leaderboard: mode, score, level or city number, city name and cities cleared, time. We keep your best result and the last 20 in each mode',
      ),
      basis.account,
      untilDeleted,
    ],
    [
      L('Журнал согласий', 'Consent log'),
      L(
        'Какой документ и какую редакцию вы приняли или отозвали, версия сайта, время и IP-адрес',
        'Which document and version you accepted or withdrew, site version, time and IP address',
      ),
      basis.proof,
      L('Пока аккаунт не удалён; IP-адрес стирается через 30 дней', 'Until you delete the account; the IP address is erased after 30 days'),
    ],
    [
      L('Сессия', 'Session'),
      L('Держать вас в аккаунте. На сервере — только хеш случайного токена', 'Keeping you signed in. The server stores only a hash of a random token'),
      basis.account,
      L('30 дней, продлевается, пока вы заходите; не больше 10 сессий', '30 days, extended while you keep visiting; at most 10 sessions'),
    ],
    [
      L('Коды входа и ограничения частоты', 'Sign-in codes and rate limits'),
      L(
        'Код хранится только как хеш. Для лимитов — хеши адреса и IP с секретным ключом; сам IP — пока код не использован или не устарел',
        'The code is stored only as a hash. For rate limits we keep keyed hashes of the address and IP; the IP itself only until the code is used or expires',
      ),
      basis.security,
      L('Код — 10 минут, служебные записи с хешами — около суток', 'Code — 10 minutes; records with hashes — about a day'),
    ],
    [
      L('Согласие на письма с новостями', 'Consent to news emails'),
      L('Только если вы отметили отдельную галочку: новости игры на email', 'Only if you ticked the separate box: game news by email'),
      basis.mail,
      L('Пока не отзовёте — переключатель в аккаунте', 'Until you withdraw it — a switch in your account'),
    ],
  ];
  const head = [L('Данные', 'Data'), L('Зачем', 'Why'), L('Основание', 'Legal basis'), L('Срок', 'How long')];
  const table =
    `<div class="table-scroll"><table class="doc-table"><thead><tr>` +
    head.map((h) => `<th scope="col">${h}</th>`).join('') +
    `</tr></thead><tbody>` +
    rows
      .map(
        ([data, why, base, life]) =>
          `<tr><th scope="row">${data}</th><td data-label="${head[1]}">${why}</td><td data-label="${head[2]}">${base}</td><td data-label="${head[3]}">${life}</td></tr>`,
      )
      .join('') +
    `</tbody></table></div>`;

  return {
    title: L('Политика конфиденциальности', 'Privacy Policy'),
    lead: RF
      ? L(
          'Как Zombie Land обрабатывает персональные данные: что, зачем, где и сколько хранится и как этим управлять. Документ опубликован по ст. 18.1 152-ФЗ.',
          'How Zombie Land processes personal data: what, why, where and for how long, and how you control it. Published under Art. 18.1 of Federal Law 152-FZ.',
        )
      : L(
          'Как Zombie Land обращается с персональными данными: что, зачем, где и сколько хранится и как этим управлять.',
          'How Zombie Land handles personal data: what, why, where and for how long, and how you control it.',
        ),
    sections: [
      {
        id: 'who',
        h: L('Кто обрабатывает данные', 'Who is responsible'),
        html:
          list([
            `${L('Оператор', RF ? 'Operator' : 'Controller')}: ${P('name')}`,
            `${L('Реквизиты', 'Registration')}: ${P('legalId')}`,
            `${L('Адрес', 'Address')}: ${P('address')}`,
            `${L('Email для вопросов о данных', 'Email for privacy requests')}: ${P('email')}`,
            RF
              ? L(`Реестр операторов Роскомнадзора: ${P('registry')}`, `Roskomnadzor register of operators: ${P('registry')}`)
              : L(`Представитель в ЕС/Великобритании (ст. 27 GDPR): ${P('representative')}`, `EU/UK representative (Art. 27 GDPR): ${P('representative')}`),
          ]),
      },
      {
        id: 'short',
        h: L('Коротко', 'In short'),
        html: list([
          L(
            'Играть можно без аккаунта: тогда игра и сайт ничего о вас на сервер не отправляют. Рекорды и настройки лежат в вашем браузере.',
            'You can play without an account: then the game and the site send nothing about you to the server. Records and settings stay in your browser.',
          ),
          L(
            'Аккаунт нужен только для общей таблицы. С ним мы храним email, имя в таблице, результаты и журнал согласий.',
            'An account is only needed for the shared leaderboard. With one we keep your email, leaderboard name, results and a consent log.',
          ),
          L(
            'На сайте нет рекламы, аналитики, счётчиков, сторонних шрифтов и трекеров. Данные не продаём.',
            'The site has no ads, analytics, counters, third-party fonts or trackers. We do not sell data.',
          ),
          L(
            `Скачать всё, что о вас хранится, или удалить аккаунт — две кнопки на ${acc('странице аккаунта')}.`,
            `To download everything we hold about you or delete your account, use the two buttons on the ${acc('account page')}.`,
          ),
        ]),
      },
      {
        id: 'data',
        h: L('Какие данные и зачем', 'What we collect and why'),
        html:
          table +
          `<p>${L(
            'Журналы самого сервера содержат метод запроса, адрес страницы, код ответа и время — без email, IP-адресов и кодов.',
            "The server's own logs contain the request method, page address, status code and time — no email addresses, IP addresses or codes.",
          )} ${L('Журналы обратного прокси и хостинга', 'Reverse proxy and hosting logs')}: ${P('logs')}</p>`,
      },
      {
        id: 'public',
        h: L('Что видят другие', 'What other people see'),
        html: `<p>${L(
          `В общей таблице рекордов все посетители видят ваше имя, очки, уровень или город и время результата. Email не показывается никому. Не указывайте в имени настоящие ФИО и контакты.`,
          `On the shared leaderboard every visitor sees your name, score, level or city and the time of the result. Your email is never shown. Do not put your real full name or contact details in the name.`,
        )}</p>`,
      },
      {
        id: 'browser',
        h: L('Что хранится в браузере', 'What is stored in your browser'),
        html: `<p>${L(
          `Игра и сайт хранят в браузере настройки, локальные рекорды, язык и выбор по cookie, а после входа — cookie сессии и отметку «вошёл как…». Полный список с назначением и сроками — в ${a('/legal/cookies.html', 'политике cookie')}.`,
          `The game and site keep settings, local records, language and your cookie choice in your browser, and after sign-in a session cookie and a “signed in as…” marker. The full list with purposes and lifetimes is in the ${a('/legal/cookies.html', 'Cookie Policy')}.`,
        )}</p>`,
      },
      {
        id: 'recipients',
        h: L('Кому передаём', 'Who else receives data'),
        html:
          list([
            `${L('Хостинг, где работает сервер и база', 'Hosting provider running the server and database')}: ${P('hosting')}`,
            `${L('Почтовый сервис, который отправляет письма с кодом (получает ваш email и текст письма)', 'Email delivery service that sends the code (receives your email address and the message)')}: ${P('mail')}`,
          ]) +
          `<p>${L(
            'Они обрабатывают данные по нашему поручению и только для этих задач. Рекламным сетям и брокерам данных мы ничего не передаём. Государственным органам — только в случаях, прямо предусмотренных законом.',
            'They process data on our behalf and only for these tasks. We give nothing to ad networks or data brokers. Public authorities receive data only where the law expressly requires it.',
          )}</p>`,
      },
      {
        id: 'where',
        h: L('Где хранятся данные', 'Where data is stored'),
        html: list([
          `${L('Сервер и база данных', 'Server and database')}: ${P('dataCountry')}`,
          `${RF ? L('Трансграничная передача', 'Cross-border transfer') : L('Передача за пределы ЕЭЗ и Великобритании', 'Transfers outside the EEA and UK')}: ${P('transfers')}`,
        ]),
      },
      {
        id: 'retention',
        h: L('Сколько храним', 'How long we keep data'),
        html: list([
          L(
            'Аккаунт, имя, результаты и журнал согласий — пока вы не удалите аккаунт. Удаление стирает их из базы сразу.',
            'Account, name, results and consent log — until you delete the account. Deleting removes them from the database immediately.',
          ),
          L('IP-адрес в журнале согласий — 30 дней.', 'IP address in the consent log — 30 days.'),
          L('Сессия — 30 дней с продлением, пока вы заходите.', 'Session — 30 days, extended while you keep visiting.'),
          L('Код входа — 10 минут; служебные записи для лимитов — около суток.', 'Sign-in code — 10 minutes; rate-limit records — about a day.'),
          `${L('Резервные копии базы', 'Database backups')}: ${P('backups')}. ${L(
            'Удалённый аккаунт исчезает из копий, когда истекает их срок.',
            'A deleted account disappears from backups when they expire.',
          )}`,
        ]),
      },
      {
        id: 'rights',
        h: L('Ваши права', 'Your rights'),
        html:
          list(
            RF
              ? [
                  L(
                    `Получить сведения об обработке и копию своих данных — кнопка «Скачать мои данные» в ${acc('аккаунте')} (файл JSON) или письмо на ${P('email')} (ст. 14 152-ФЗ).`,
                    `Get information about the processing and a copy of your data — the “Download my data” button in your ${acc('account')} (a JSON file) or an email to ${P('email')} (Art. 14 of 152-FZ).`,
                  ),
                  L(
                    `Уточнить данные — имя меняется в ${acc('аккаунте')}; чтобы сменить email, напишите нам.`,
                    `Correct your data — change the name in your ${acc('account')}; to change the email, write to us.`,
                  ),
                  L(
                    `Удалить данные и отозвать согласие — кнопка «Удалить аккаунт» или письмо на ${P('email')} (ч. 2 ст. 9 152-ФЗ). Без согласия вход и общая таблица недоступны, играть можно и дальше.`,
                    `Delete your data and withdraw consent — the “Delete account” button or an email to ${P('email')} (Art. 9(2) of 152-FZ). Without consent you cannot sign in or use the leaderboard, but you can still play.`,
                  ),
                  L(
                    'Отказаться от писем с новостями — переключатель «Письма» в аккаунте.',
                    'Stop news emails — the “Emails” switch in your account.',
                  ),
                  L(
                    'Обжаловать наши действия — в Роскомнадзор (rkn.gov.ru) или в суд.',
                    'Complain about our actions — to Roskomnadzor (rkn.gov.ru) or to a court.',
                  ),
                ]
              : [
                  L(
                    `Доступ и переносимость — кнопка «Скачать мои данные» в ${acc('аккаунте')}: всё, что о вас хранится, одним файлом JSON.`,
                    `Access and portability — the “Download my data” button in your ${acc('account')}: everything we hold about you in one JSON file.`,
                  ),
                  L(
                    `Исправление — имя меняется в ${acc('аккаунте')}; чтобы сменить email, напишите нам.`,
                    `Rectification — change the name in your ${acc('account')}; to change the email, write to us.`,
                  ),
                  L('Удаление — кнопка «Удалить аккаунт»: данные стираются сразу.', 'Erasure — the “Delete account” button: data is erased immediately.'),
                  L(
                    'Отзыв согласия на письма — переключатель «Письма» в аккаунте; это не влияет на законность прежней обработки.',
                    'Withdrawing consent to emails — the “Emails” switch in your account; this does not affect processing before the withdrawal.',
                  ),
                  L(
                    `Ограничение обработки и возражение против неё — письмо на ${P('email')}.`,
                    `Restriction of and objection to processing — email ${P('email')}.`,
                  ),
                  `${L('Жалоба в надзорный орган', 'A complaint to a supervisory authority')}: ${P('authority')}.`,
                ],
          ) +
          `<p>${L(
            RF
              ? 'На запросы о данных отвечаем в течение 10 рабочих дней; если нужно больше времени, сообщим причину, и срок продлится не более чем на 5 рабочих дней (ст. 20 152-ФЗ).'
              : 'На запросы отвечаем в течение месяца (ст. 12(3) GDPR). Чтобы убедиться, что запрос от владельца аккаунта, можем попросить написать с адреса аккаунта.',
            RF
              ? 'We answer data requests within 10 working days; if we need more time, we will tell you why, and the extension is at most 5 working days (Art. 20 of 152-FZ).'
              : 'We answer requests within one month (Art. 12(3) GDPR). To make sure a request comes from the account owner, we may ask you to write from the account email.',
          )}</p>`,
      },
      {
        id: 'children',
        h: L('Дети', 'Children'),
        html: `<p>${L(
          `Минимальный возраст для аккаунта: ${P('minAge')}. Если вы младше, играйте без аккаунта — тогда на сервер ничего не уходит. Узнали, что аккаунт завёл ребёнок младше этого возраста, — напишите на ${P('email')}, удалим.`,
          `Minimum age for an account: ${P('minAge')}. If you are younger, play without an account — then nothing is sent to the server. If you learn that a child under this age created an account, write to ${P('email')} and we will delete it.`,
        )}</p>`,
      },
      {
        id: 'security',
        h: L('Как защищаем', 'How we protect data'),
        html: list([
          L('Сайт и сервер работают по HTTPS.', 'The site and server run over HTTPS.'),
          L(
            'Cookie сессии недоступна скриптам страницы (HttpOnly). Коды и токены сессий хранятся только как хеши.',
            'The session cookie is not readable by page scripts (HttpOnly). Codes and session tokens are stored only as hashes.',
          ),
          L(
            'Для ограничения частоты адреса и IP хранятся как хеши с секретным ключом; IP в журнале согласий стирается через 30 дней.',
            'For rate limits, addresses and IPs are stored as keyed hashes; the IP in the consent log is erased after 30 days.',
          ),
          L('Доступ к базе есть только у оператора.', 'Only the operator has access to the database.'),
        ]),
      },
      {
        id: 'changes',
        h: L('Изменения', 'Changes'),
        html: `<p>${L(
          'Номер и дата редакции — вверху страницы. Если политика изменится, при следующем входе или на странице аккаунта мы попросим принять новую редакцию.',
          'The version number and date are at the top of this page. If the policy changes, we will ask you to accept the new version when you next sign in or open your account page.',
        )}</p>`,
      },
    ],
  };
}
