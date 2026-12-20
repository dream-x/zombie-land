import '../fonts';
import '../styles/site.css';
import '../styles/changelog.css';
import { boot } from '../boot';
import { renderChangelog } from '../pages/changelog';

boot({ id: 'changelog', render: renderChangelog });
