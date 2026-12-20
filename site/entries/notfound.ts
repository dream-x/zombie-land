import '../fonts';
import '../styles/site.css';
import { boot } from '../boot';
import { renderNotFound } from '../pages/notfound';

boot({ id: 'notfound', render: renderNotFound, dynamic: true });
