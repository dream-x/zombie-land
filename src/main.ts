import { loadArt } from './view/art';
import '@fontsource/russo-one/cyrillic.css';
import '@fontsource/russo-one/latin.css';
import '@fontsource/pt-sans-narrow/cyrillic-400.css';
import '@fontsource/pt-sans-narrow/cyrillic-700.css';
import '@fontsource/pt-sans-narrow/latin-400.css';
import '@fontsource/pt-sans-narrow/latin-700.css';
import './ui/base.css';
import * as Phaser from 'phaser';
import { COLOR, VIEW_H, VIEW_W, ZOOM } from './core/config';
import { initAudio } from './core/audio';
import { setLang } from './core/i18n';
import { initInput } from './core/input';
import { initLab } from './core/lab';
import { initMetrics } from './core/metrics';
import { readParams } from './core/params';
import { BossScene } from './gyms/boss';
import { CityScene } from './gyms/city';
import { CombatScene } from './gyms/combat';
import { HelloScene } from './gyms/hello';
import { LevelScene } from './gyms/level';
import { LookdevScene } from './gyms/lookdev';
import { showMenu } from './ui/menu';
import { applySoundSettings } from './ui/pause';
import { initTouch } from './ui/touch';

const params = readParams(location.search, navigator.language);
setLang(params.lang);
initMetrics();
initInput();
initTouch();
initAudio();
// сохранённый рецепт лаборатории — в числа игры до первой сцены (и пометка «вне рекордов»)
initLab();
applySoundSettings();

// Тестовые сцены механик: ?gym=<имя>
const gyms: Record<string, new () => Phaser.Scene> = {
  hello: HelloScene,
  lookdev: LookdevScene,
  combat: CombatScene,
  boss: BossScene,
  level: LevelScene,
  city: CityScene,
};

// Без ?gym= — сама игра: стартовый плакат с выбором режима, затем забег «Арены» или поход по «Городам»
const menu = params.gym ? Promise.resolve(null) : showMenu(params.lang);

// Шрифты нужны до первой отрисовки текста на полу и в HUD
Promise.all([
  loadArt(),
  document.fonts.load('10px "Russo One"', 'ЖW'),
  document.fonts.load('700 10px "PT Sans Narrow"', 'ЖW'),
])
  .catch(() => undefined)
  .then(() => menu)
  .then((mode) => {
    const scene = params.gym
      ? (gyms[params.gym] ?? LookdevScene)
      : mode === 'daily' ? new CityScene(true) : mode === 'city' ? CityScene : LevelScene;
    new Phaser.Game({
      type: Phaser.WEBGL,
      parent: 'game',
      width: VIEW_W * ZOOM,
      height: VIEW_H * ZOOM,
      pixelArt: true,
      backgroundColor: COLOR.void,
      scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
      // звук — свой (src/core/audio.ts, по первому жесту); звуковой менеджер Phaser не нужен: он заводил
      // второй AudioContext ещё до жеста (Firefox ругается на автозапуск, Safari держит лишний контекст)
      audio: { noAudio: true },
      scene: [scene],
    });
  });
