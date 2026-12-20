// Пользовательское соглашение / Terms of Use. ru — по праву РФ, intl — нейтральная редакция с оговоркой о правах потребителя.
import { list, type DocCtx, type LegalDoc } from './kit';

export function termsDoc(d: DocCtx): LegalDoc {
  const { P, a } = d;
  const L = (ru: string, en: string): string => (d.ru ? ru : en);
  const RF = d.region === 'ru';
  return {
    title: L('Пользовательское соглашение', 'Terms of Use'),
    lead: L(
      'Правила игры Zombie Land и общей таблицы рекордов. Играть можно без аккаунта; соглашение принимается галочкой при входе.',
      'The rules for Zombie Land and its shared leaderboard. You can play without an account; you accept these terms with a checkbox when you sign in.',
    ),
    sections: [
      {
        id: 'who',
        h: L('Кто мы и о чём соглашение', 'Who we are and what this covers'),
        html:
          `<p>${L(
            `Zombie Land — бесплатная браузерная игра. Её ведёт ${P('name')} (${P('legalId')}, адрес: ${P('address')}) — дальше «мы». Соглашение действует для сайта ${P('siteUrl')}, игры и общей таблицы рекордов.`,
            `Zombie Land is a free browser game run by ${P('name')} (${P('legalId')}, address: ${P('address')}) — “we” below. These terms cover the site ${P('siteUrl')}, the game and the shared leaderboard.`,
          )}</p>` +
          `<p>${L(
            'Играть можно без аккаунта: тогда на сервер ничего не уходит, а рекорды хранятся в вашем браузере. Аккаунт нужен только для общей таблицы. Отмечая при входе «Принимаю пользовательское соглашение», вы принимаете это соглашение целиком.',
            'You can play without an account: nothing is sent to the server and your records stay in your browser. An account is only needed for the shared leaderboard. Ticking “I accept the Terms of Use” when you sign in means you accept these terms in full.',
          )}</p>`,
      },
      {
        id: 'free',
        h: L('Игра бесплатна', 'The game is free'),
        html: `<p>${L(
          'В игре нет покупок, рекламы и платных возможностей. За места в таблице рекордов призов нет.',
          'There are no purchases, ads or paid features. There are no prizes for leaderboard places.',
        )}</p>`,
      },
      {
        id: 'account',
        h: L('Аккаунт', 'Your account'),
        html: list([
          L(
            'Вход — по коду из письма, без пароля. Код действует 10 минут; не пересылайте его никому.',
            'You sign in with a code sent by email, no password. The code is valid for 10 minutes; do not share it.',
          ),
          L('Один человек — один аккаунт. Пользуйтесь своим адресом почты.', 'One person, one account. Use your own email address.'),
          L(
            `Минимальный возраст для аккаунта: ${P('minAge')}. Младше — играйте без аккаунта.`,
            `Minimum age for an account: ${P('minAge')}. If you are younger, play without an account.`,
          ),
          L(
            `Удалить аккаунт можно в любой момент на ${a('/account.html', 'странице аккаунта')}.`,
            `You can delete your account at any time on the ${a('/account.html', 'account page')}.`,
          ),
        ]),
      },
      {
        id: 'fair',
        h: L('Имена и честная игра', 'Names and fair play'),
        html:
          `<p>${L(
            'Имя в таблице рекордов видят все посетители сайта. Не берите имя, которое:',
            'Everyone who visits the site can see your leaderboard name. Do not use a name that:',
          )}</p>` +
          list([
            L('оскорбляет, угрожает или унижает людей по любому признаку;', 'insults, threatens or demeans people for any reason;'),
            L('выдаёт вас за другого человека или за нас;', 'pretends to be someone else or us;'),
            L('рекламирует что-либо или содержит ссылку;', 'advertises anything or contains a link;'),
            L(
              'содержит чужие или свои персональные данные (полное имя, телефон, адрес).',
              "contains anyone's personal details, including your own (full name, phone, address).",
            ),
          ]) +
          `<p>${L(
            'Результаты отправляет игра, которая работает в вашем браузере, поэтому проверить их полностью мы не можем. Не меняйте игру, запросы к серверу и таблицу, чтобы получить результат, которого не было.',
            'Results are sent by the game running in your browser, so we cannot fully verify them. Do not modify the game, the requests to the server or the leaderboard to get a result you did not earn.',
          )}</p>` +
          `<p>${L(
            `Если правило нарушено, мы можем заменить имя на нейтральное, удалить результат или закрыть аккаунт. Считаете, что мы ошиблись, — напишите на ${P('email')}.`,
            `If a rule is broken we may replace the name with a neutral one, remove a result or close the account. If you think we got it wrong, write to ${P('email')}.`,
          )}</p>`,
      },
      {
        id: 'content',
        h: L('Права на игру', 'Game content'),
        html:
          `<p>${L(
            `Код, графика, тексты и уровни игры принадлежат ${P('name')} или используются по лицензиям: музыка «Cyber Runner» (ansimuz, CC0), шрифты Russo One и PT Sans Narrow (SIL Open Font License 1.1).`,
            `The game's code, art, texts and levels belong to ${P('name')} or are used under licences: the music “Cyber Runner” (ansimuz, CC0) and the fonts Russo One and PT Sans Narrow (SIL Open Font License 1.1).`,
          )}</p>` +
          `<p>${L(
            'Стримить игру, записывать видео и выкладывать скриншоты можно. Нельзя копировать игру целиком или выдавать её за свою.',
            'You may stream the game, record videos and share screenshots. You may not copy the game as a whole or present it as your own.',
          )}</p>`,
      },
      {
        id: 'saves',
        h: L('Сохранения в браузере', 'Saves in your browser'),
        html: `<p>${L(
          `Локальные рекорды, настройки звука и статистика хранятся в вашем браузере (${a('/legal/cookies.html', 'список')}). Если очистить данные сайта или сменить браузер, они пропадут, и восстановить их мы не сможем. Результаты в общей таблице это не затрагивает.`,
          `Local records, sound settings and statistics are stored in your browser (${a('/legal/cookies.html', 'full list')}). If you clear the site data or switch browsers they are gone and we cannot restore them. This does not affect the shared leaderboard.`,
        )}</p>`,
      },
      {
        id: 'as-is',
        h: L('Как есть', 'As is'),
        html: `<p>${L(
          'Игра предоставляется как есть. Мы можем менять игру и правила подсчёта очков, временно её отключать или закрыть. Если меняются правила подсчёта, таблица может быть обнулена — об этом будет сказано на сайте.',
          'The game is provided as is. We may change the game and how scores are counted, take it offline for a while or shut it down. If scoring changes, the leaderboard may be reset — the site will say so.',
        )}</p>`,
      },
      {
        id: 'liability',
        h: L('Ответственность', 'Liability'),
        html: `<p>${
          RF
            ? L(
                'Игра бесплатна, поэтому мы не отвечаем за убытки от её использования или недоступности — в той мере, в какой это допускает законодательство Российской Федерации. Соглашение не ограничивает прав, которые дают вам законы о защите прав потребителей.',
                'The game is free, so we are not liable for losses caused by using it or by it being unavailable, to the extent permitted by the laws of the Russian Federation. These terms do not limit your rights under consumer protection law.',
              )
            : L(
                'Игра бесплатна, поэтому мы не отвечаем за убытки от её использования или недоступности — в той мере, в какой это допускает закон. Соглашение не ограничивает прав, которые дают вам обязательные нормы о защите прав потребителей в вашей стране.',
                'The game is free, so we are not liable for losses caused by using it or by it being unavailable, to the extent the law allows. Nothing in these terms limits rights you have under mandatory consumer law in your country.',
              )
        }</p>`,
      },
      {
        id: 'end',
        h: L('Прекращение', 'Ending the agreement'),
        html: `<p>${L(
          'Удаление аккаунта прекращает соглашение для этого аккаунта; играть без аккаунта можно и дальше. Мы можем закрыть аккаунт, если нарушены правила раздела «Имена и честная игра».',
          'Deleting your account ends the agreement for that account; you can keep playing without one. We may close an account that breaks the “Names and fair play” rules.',
        )}</p>`,
      },
      {
        id: 'changes',
        h: L('Изменения', 'Changes'),
        html: `<p>${L(
          'У каждой редакции есть номер и дата — они вверху страницы. Если соглашение изменится, при следующем входе или на странице аккаунта мы попросим принять новую редакцию. Не согласны — удалите аккаунт и играйте без него.',
          'Every version has a number and a date shown at the top of this page. If the terms change, we will ask you to accept the new version when you next sign in or open your account page. If you do not agree, delete your account and play without one.',
        )}</p>`,
      },
      {
        id: 'law',
        h: L('Право и споры', 'Law and disputes'),
        html: RF
          ? `<p>${L(
              `К соглашению применяется законодательство Российской Федерации. Сначала напишите нам на ${P('email')} — постараемся решить вопрос без суда. Если не получится, спор рассматривает суд по правилам подсудности, установленным законом.`,
              `These terms are governed by the laws of the Russian Federation. Please write to ${P('email')} first — we will try to settle it without court. If that fails, the dispute goes to the court competent under the law.`,
            )}</p>`
          : `<p>${L(
              `Применимое право и подсудность: ${P('country')}. Если вы потребитель, за вами остаются права, которые даёт закон страны, где вы живёте. Сначала напишите нам на ${P('email')}.`,
              `Governing law and courts: ${P('country')}. If you are a consumer, you keep the rights given to you by the law of the country where you live. Please write to ${P('email')} first.`,
            )}</p>`,
      },
      {
        id: 'contact',
        h: L('Контакты', 'Contact'),
        html: list([
          `${P('name')}`,
          `${L('Реквизиты', 'Registration')}: ${P('legalId')}`,
          `${L('Адрес', 'Address')}: ${P('address')}`,
          `Email: ${P('email')}`,
        ]),
      },
    ],
  };
}
