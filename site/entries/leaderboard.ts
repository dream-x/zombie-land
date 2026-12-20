import '../fonts';
import '../styles/site.css';
import { boot } from '../boot';
import { initLeaderboard, mountLeaderboard, renderLeaderboard } from '../pages/leaderboard';

boot({ id: 'leaderboard', render: renderLeaderboard, mount: mountLeaderboard, init: initLeaderboard, dynamic: true });
