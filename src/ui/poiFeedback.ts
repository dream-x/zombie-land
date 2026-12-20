import { playSound } from '../core/audio';
import { t } from '../core/i18n';
import cityJson from '../data/tuning/city.json';
import type { PoiEvent } from '../systems/cityPois';
import { vhsGlitch } from '../view/vhs';
import type { WorldView } from '../view/worldView';
import type { CityPlates } from './cityPlates';

/** Событие места интереса: плакатная строка и звук */
export function presentPoi(
  e: PoiEvent,
  plates: Pick<CityPlates, 'toast'>,
  view: Pick<WorldView, 'trauma'>,
  glitch: { glitchMs: number; glitchShiftPx: number },
): void {
  const P = cityJson.pois;
  const sec = P.plateSeconds;
  const name = t(`poi.${e.kind}.name`);
  const say = (key: string, kind: 'note' | 'warn' | 'good', vars?: Record<string, string | number>): void =>
    plates.toast(t(key, vars), sec, kind, name);
  const shake = (v: number): void => void (view.trauma = Math.min(1, view.trauma + v));
  window.__metrics.poi = `${e.kind}:${e.what}${e.detail ? `:${e.detail}` : ''}`;
  switch (e.what) {
    case 'enter':
      playSound('uiClick');
      plates.toast(t(`poi.${e.kind}.rule${e.detail}`), sec, 'note', `${t('poi.label')}: ${name}`);
      break;
    case 'ambushShut':
      playSound('bossClang');
      vhsGlitch(glitch.glitchMs, glitch.glitchShiftPx);
      shake(0.5);
      say('poi.ev.ambushShut', 'warn', { s: P.ambush.seconds });
      break;
    case 'ambushOpen':
      playSound('exitOpen');
      say('poi.ev.ambushOpen', 'good');
      break;
    case 'fuse':
      playSound('crateOpen');
      shake(0.25);
      say('poi.ev.fuse', 'warn', { n: e.detail });
      break;
    case 'vaultOpen':
      playSound('bankScore');
      shake(0.3);
      say('poi.ev.vaultOpen', 'good');
      break;
    case 'nestSpawn':
      playSound('spit');
      break;
    case 'nestDead':
      playSound('bankScore');
      shake(0.4);
      say('poi.ev.nestDead', 'good');
      break;
    case 'gateOpen':
      playSound('bossClang');
      shake(0.4);
      say('poi.ev.gateOpen', 'good');
      break;
    case 'gateLocked':
      playSound('empty');
      say('poi.ev.gateLocked', 'warn');
      break;
    case 'sirenOn':
      playSound('bossRoar');
      vhsGlitch(glitch.glitchMs, glitch.glitchShiftPx);
      shake(0.4);
      say('poi.ev.sirenOn', 'warn');
      break;
    case 'sirenOff':
      playSound('uiClick');
      say(`poi.ev.sirenOff.${e.detail}`, e.detail === 'expired' ? 'note' : 'good');
      break;
    case 'mine':
      playSound('grenadeTick');
      break;
    case 'spin':
      playSound('pump');
      break;
    case 'spinPoor':
      playSound('empty');
      say('poi.ev.spinPoor', 'warn', { cost: e.points });
      break;
    case 'spinResult': {
      const bad = e.detail === 'clown' || e.detail === 'nothing';
      playSound(
        e.detail === 'jackpot' ? 'bankScore' : e.detail === 'clown' ? 'zombieWindup' : bad ? 'empty' : 'crateOpen',
      );
      shake(0.25);
      say(`poi.ev.spin.${e.detail}`, bad ? 'warn' : 'good', { points: e.points });
      break;
    }
    case 'courierFlee':
      playSound('zombieWindup');
      if (e.detail !== 'first') say('poi.ev.courierFlee', 'note');
      break;
    case 'courierDead':
    case 'wardenDead':
      playSound('bankScore');
      shake(0.35);
      say(`poi.ev.${e.what}`, 'good');
      break;
    case 'lantern':
      playSound('pickupAmmo');
      say('poi.ev.lantern', 'good', { s: P.dark.lanternSeconds });
      break;
  }
}
