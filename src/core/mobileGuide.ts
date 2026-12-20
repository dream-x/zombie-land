import type { Lang } from './params';

interface Guide {
  title: string;
  intro: string;
  controls: [string, string][];
}

export const mobileGuide: Record<Lang, Guide> = {
  ru: {
    title: 'Как играть на телефоне',
    intro:
      'Поверни телефон горизонтально. Выбери режим и нажми «Играть». В «Городах» возьми талон или нажми «Обычный рейс».',
    controls: [
      ['Слева — движение', 'Коснись левой части поля и веди палец в нужную сторону. Стик появится под пальцем.'],
      [
        'Справа — прицел и огонь',
        'Тяни правый палец в сторону цели. Отклони стик дальше, чтобы атаковать. Отпусти, чтобы остановить огонь.',
      ],
      ['Смена оружия', 'Нажми на ячейку слева вверху. Монтировка работает без патронов.'],
      [
        'Кнопки внизу',
        'E — воспользоваться автоматом, II — пауза. В городе нажми «Приманка» и отбеги, пока зомби идут на звон.',
      ],
    ],
  },
  en: {
    title: 'How to play on your phone',
    intro: 'Turn your phone sideways. Choose a mode and tap Play. In Cities, pick a ticket or tap Standard delivery.',
    controls: [
      [
        'Move on the left',
        'Touch the left side of the field and drag in the direction you want to go. The stick appears under your thumb.',
      ],
      [
        'Aim and fire on the right',
        'Drag your right thumb toward the target. Push farther to attack. Lift your thumb to stop firing.',
      ],
      ['Switch weapons', 'Tap a slot at the top left. The crowbar works without ammo.'],
      [
        'Bottom buttons',
        'Tap E to use a machine, II to pause. In Cities, tap Decoy and move away while the zombies follow the sound.',
      ],
    ],
  },
};
