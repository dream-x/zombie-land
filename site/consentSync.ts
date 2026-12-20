import { clearAccount, loadAccount } from '../src/core/account';
import { createApi, type Api } from './api';
import { browserStore, markSynced, needsSync, readChoice } from './consent';
import type { Region } from './region';

/** Запросы одной страницы выполняются по очереди. Перед отправкой читаем последнее решение. */
export function createChoiceSync(api: Pick<Api, 'consent'> = createApi()) {
  let pending = Promise.resolve();
  async function send(region: Region): Promise<void> {
    const store = browserStore();
    const choice = readChoice(store, region);
    const acc = loadAccount();
    if (!acc || !choice || !needsSync(choice, acc.id)) return;
    const result = await api.consent({ cookies: choice.all });
    if (loadAccount()?.id !== acc.id) return;
    if (result.ok) markSynced(store, choice, acc.id);
    else if (result.code === 'unauthorized') clearAccount();
  }
  return (region: Region): Promise<void> => {
    pending = pending.then(() => send(region));
    return pending;
  };
}
