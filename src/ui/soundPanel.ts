import { playSound, setMusicPaused, setUserVolume } from '../core/audio';
import { t } from '../core/i18n';
import { defaultSettings, saveSettings, type Settings } from '../core/settings';

const pct = (v: number): string => `${Math.round(v * 100)}%`;

/** Применить настройки звука к шинам и сохранить их в браузере. */
export function applySettings(s: Settings): void {
  setUserVolume('music', s.music);
  setUserVolume('sfx', s.sfx);
  setMusicPaused(!s.musicOn);
  saveSettings(s);
}

/**
 * Общая панель звука для главного меню и паузы: громкость музыки и эффектов, музыка вкл/выкл,
 * проба звука и сброс. Рисует себя в `host` и правит переданный объект настроек на месте.
 */
export function mountSoundPanel(host: HTMLElement, s: Settings, onChange?: () => void): { render(): void } {
  const changed = (): void => {
    applySettings(s);
    onChange?.();
  };
  const render = (): void => {
    host.className = 'sound-panel';
    host.innerHTML =
      `<label>${t('pause.music')}<input type="range" data-k="music" min="0" max="1" step="0.05" value="${s.music}" /><output>${pct(s.music)}</output></label>` +
      `<label>${t('pause.sfx')}<input type="range" data-k="sfx" min="0" max="1" step="0.05" value="${s.sfx}" /><output>${pct(s.sfx)}</output></label>` +
      `<button data-a="music" class="${s.musicOn ? '' : 'off'}">${t(s.musicOn ? 'pause.musicOn' : 'pause.musicOff')}</button>` +
      `<div class="sound-row"><button data-a="test">${t('sound.test')}</button><button data-a="reset">${t('sound.reset')}</button></div>`;
    for (const input of host.querySelectorAll('input')) {
      input.addEventListener('input', () => {
        const k = input.dataset.k as 'music' | 'sfx';
        s[k] = Number(input.value);
        input.nextElementSibling!.textContent = pct(s[k]);
        changed();
      });
      // отпустил ползунок эффектов — сразу слышно, насколько громко
      if (input.dataset.k === 'sfx') input.addEventListener('change', () => playSound('shotgun'));
      // стрелки влево-вправо двигают ползунок и не должны переключать режим в меню; вверх-вниз — к соседней строке
      input.addEventListener(
        'keydown',
        (e) => (e.code === 'ArrowLeft' || e.code === 'ArrowRight') && e.stopPropagation(),
      );
    }
    for (const b of host.querySelectorAll<HTMLButtonElement>('button'))
      b.addEventListener('click', () => {
        if (b.dataset.a === 'test') return playSound('shotgun');
        if (b.dataset.a === 'music') s.musicOn = !s.musicOn;
        else {
          // «Сбросить» — только звук: сложность и остальное остаются
          const d = defaultSettings();
          Object.assign(s, { music: d.music, sfx: d.sfx, musicOn: d.musicOn });
        }
        changed();
        render();
        // перерисовка заменила кнопки: фокус клавиатуры остаётся на той же
        host.querySelector<HTMLButtonElement>(`[data-a="${b.dataset.a}"]`)?.focus();
      });
  };
  render();
  return { render };
}
