import '../fonts';
import '../styles/site.css';
import { boot } from '../boot';
import { initLogin, mountLogin, renderLogin } from '../pages/login';

boot({ id: 'login', render: renderLogin, mount: mountLogin, init: initLogin, dynamic: true });
