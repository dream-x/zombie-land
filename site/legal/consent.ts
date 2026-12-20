// Согласие на обработку персональных данных — только версия «Россия», отдельный документ и отдельная галочка
// при входе (ст. 9 152-ФЗ). Перечень данных и сроки совпадают с политикой конфиденциальности.
import { list, type DocCtx, type LegalDoc } from './kit';

export function consentDoc(d: DocCtx): LegalDoc {
  const { P, a } = d;
  const L = (ru: string, en: string): string => (d.ru ? ru : en);
  return {
    title: L('Согласие на обработку персональных данных', 'Consent to Personal Data Processing'),
    lead: L(
      'Текст согласия, которое вы даёте отдельной галочкой при входе. Без него вход и общая таблица недоступны; играть можно и без входа.',
      'The consent you give with a separate checkbox when you sign in. Without it you cannot sign in or use the shared leaderboard; you can still play without signing in.',
    ),
    sections: [
      {
        id: 'who',
        h: L('Кому я даю согласие', 'Who I give consent to'),
        html: `<p>${L(
          `Отмечая галочку «Даю согласие на обработку персональных данных» и подтверждая вход кодом из письма, я свободно, своей волей и в своём интересе даю конкретное, предметное, информированное, сознательное и однозначное согласие оператору ${P('name')} (${P('legalId')}, адрес: ${P('address')}) на обработку моих персональных данных на условиях ниже.`,
          `By ticking “I give consent to personal data processing” and confirming sign-in with the emailed code, I freely, of my own will and in my own interest give specific, informed, conscious and unambiguous consent to the operator ${P('name')} (${P('legalId')}, address: ${P('address')}) to process my personal data on the terms below.`,
        )}</p>`,
      },
      {
        id: 'data',
        h: L('Какие данные', 'Which data'),
        html: list([
          L('адрес электронной почты;', 'email address;'),
          L('имя в таблице рекордов, которое я выбираю сам;', 'the leaderboard name I choose;'),
          L(
            'результаты игры: режим, очки, уровень или номер и название города, число пройденных городов, время;',
            'game results: mode, score, level or city number and name, cities cleared, time;',
          ),
          L('язык, даты создания аккаунта и последнего входа;', 'language, account creation and last sign-in dates;'),
          L(
            'журнал согласий: документ, редакция, время, версия сайта, IP-адрес (IP хранится 30 дней).',
            'consent log: document, version, time, site version, IP address (the IP is kept for 30 days).',
          ),
        ]),
      },
      {
        id: 'purpose',
        h: L('Зачем', 'Purposes'),
        html: list([
          L('вход на сайт по коду из письма и ведение аккаунта;', 'signing in with an emailed code and running the account;'),
          L('показ моего имени и результатов в общей таблице рекордов;', 'showing my name and results on the shared leaderboard;'),
          L('подтверждение того, что я принял документы сайта;', 'proving that I accepted the site documents;'),
          L('защита от перебора кодов и злоупотреблений.', 'protection against code guessing and abuse.'),
        ]),
      },
      {
        id: 'public',
        h: L('Что станет общедоступным', 'What becomes public'),
        html: `<p>${L(
          'Имя в таблице рекордов и результаты видят все посетители сайта. Email не публикуется.',
          'My leaderboard name and results are visible to every visitor of the site. My email is not published.',
        )}</p>`,
      },
      {
        id: 'actions',
        h: L('Что можно делать с данными', 'What may be done with the data'),
        html: `<p>${L(
          `Сбор, запись, систематизация, накопление, хранение, уточнение (обновление, изменение), извлечение, использование, передача (предоставление, доступ) — хостинг-провайдеру ${P('hosting')} и почтовому сервису ${P('mail')}, — блокирование, удаление, уничтожение. Обработка автоматизированная. Место хранения: ${P('dataCountry')}. Трансграничная передача: ${P('transfers')}.`,
          `Collection, recording, systematisation, accumulation, storage, clarification (updating, changing), retrieval, use, transfer (provision, access) to the hosting provider ${P('hosting')} and the email service ${P('mail')}, blocking, deletion, destruction. Processing is automated. Storage location: ${P('dataCountry')}. Cross-border transfer: ${P('transfers')}.`,
        )}</p>`,
      },
      {
        id: 'term',
        h: L('Срок и отзыв', 'Duration and withdrawal'),
        html:
          `<p>${L(
            'Согласие действует, пока я не удалю аккаунт или не отзову согласие.',
            'The consent is valid until I delete my account or withdraw the consent.',
          )}</p>` +
          list([
            L(
              `Отозвать согласие можно кнопкой «Удалить аккаунт» на ${a('/account.html', 'странице аккаунта')} — данные удаляются из базы сразу;`,
              `I can withdraw consent with the “Delete account” button on the ${a('/account.html', 'account page')} — the data is removed from the database immediately;`,
            ),
            L(`или письмом на ${P('email')}.`, `or by writing to ${P('email')}.`),
          ]) +
          `<p>${L(
            `Из резервных копий данные исчезают, когда истекает их срок: ${P('backups')}.`,
            `Data disappears from backups when they expire: ${P('backups')}.`,
          )}</p>`,
      },
      {
        id: 'mail',
        h: L('Письма с новостями', 'News emails'),
        html: `<p>${L(
          'Это согласие не включает рассылку новостей. Новости приходят, только если я отдельно отметил галочку «Присылать новости игры на email»; выключить можно в аккаунте.',
          'This consent does not cover news emails. News is sent only if I separately ticked “Send me game news by email”; it can be switched off in the account.',
        )}</p>`,
      },
      {
        id: 'docs',
        h: L('Связанные документы', 'Related documents'),
        html: `<p>${L(
          `Подробно о данных, сроках и правах — в ${a('/legal/privacy.html', 'политике конфиденциальности')}.`,
          `Details on data, retention and rights are in the ${a('/legal/privacy.html', 'Privacy Policy')}.`,
        )}</p>`,
      },
    ],
  };
}
