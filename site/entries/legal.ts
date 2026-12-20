import '../fonts';
import '../styles/site.css';
import { boot } from '../boot';
import { renderLegal } from '../pages/legal';
import type { DocId } from '../region';

// какой документ — пишет сборка в разметку (<div id="site" data-page="…">)
const page = document.getElementById('site')?.dataset.page;
const doc: DocId = page === 'privacy' || page === 'cookies' || page === 'consent' ? page : 'terms';
boot({ id: doc, render: renderLegal(doc) });
