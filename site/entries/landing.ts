import '../fonts';
import '../styles/site.css';
import { boot } from '../boot';
import { mountLanding, renderLanding } from '../pages/landing';

boot({ id: 'landing', render: renderLanding, mount: mountLanding });
