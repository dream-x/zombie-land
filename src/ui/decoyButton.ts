import { t } from '../core/i18n';
import { touch } from '../core/input';
import T from '../data/tuning/decoy.json';
import type { World } from '../systems/world';
import './decoyButton.css';

export function createDecoyButton() {
  const el = document.createElement('button');
  el.type = 'button';
  el.className = 'decoy-button';
  el.dataset.key = 'KeyQ';
  el.title = t('decoy.hint', { n: T.rechargeKills });
  el.setAttribute('aria-label', el.title);
  el.innerHTML = `<kbd>Q</kbd><b>${t('decoy.title')}</b><span></span>`;
  const count = el.querySelector('span')!;
  const ui = document.getElementById('ui')!;
  ui.append(el);
  el.hidden = true;
  let last = '';
  return {
    update(world: World, searching: boolean) {
      if (touch.on && el.parentElement === ui) document.querySelector('#touch .tbtns')?.prepend(el);
      const d = world.decoy;
      el.hidden = !d || !searching;
      if (el.hidden || !d) return;
      const debt = Math.max(0, d.readyAt - world.stats.kills);
      const state = d.left > 0 ? 'active' : debt > 0 ? 'empty' : 'ready';
      const value = d.left > 0 ? Math.ceil(d.left) : debt;
      const key = state + value;
      if (key === last) return;
      last = key;
      el.dataset.state = state;
      el.disabled = state !== 'ready';
      count.textContent =
        state === 'empty' ? `${T.rechargeKills - debt}/${T.rechargeKills}` : state === 'active' ? String(value) : '✓';
    },
    destroy() {
      el.remove();
    },
  };
}
