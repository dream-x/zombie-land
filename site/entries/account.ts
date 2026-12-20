import '../fonts';
import '../styles/site.css';
import { boot } from '../boot';
import { initAccount, mountAccount, renderAccount } from '../pages/account';

boot({ id: 'account', render: renderAccount, mount: mountAccount, init: initAccount, dynamic: true });
