// Какой текст документа показать: по документу, языку и версии сайта.
import type { Operator } from '../ctx';
import type { DocId, Lang, Region } from '../region';
import { consentDoc } from './consent';
import { cookiesDoc } from './cookies';
import { docCtx, type LegalDoc } from './kit';
import { privacyDoc } from './privacy';
import { termsDoc } from './terms';

export function legalDoc(doc: DocId, lang: Lang, region: Region, op: Operator): LegalDoc | null {
  const d = docCtx(lang, region, op);
  if (doc === 'terms') return termsDoc(d);
  if (doc === 'privacy') return privacyDoc(d);
  if (doc === 'cookies') return cookiesDoc(d);
  return region === 'ru' ? consentDoc(d) : null;
}
