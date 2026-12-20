# Zombie Land

[![Zombie Land — Deliver the cargo through the horde](public/site/og-en.jpg)](https://zombiezavod.lol/play.html?lang=en)

**[Play in your browser](https://zombiezavod.lol/play.html?lang=en)** · [Cities & Daily Run](https://zombiezavod.lol/play.html?mode=city&lang=en) · [Leaderboard](https://zombiezavod.lol/leaderboard.html?lang=en) · [По-русски](README.ru.md)

[Changelog](https://zombiezavod.lol/changelog.html?lang=en) · [Email the author](mailto:hello@zombiezavod.lol)

You’re a courier with a crowbar, a shotgun and an Uzi. Your backpack might hold a piano, a coffin or a very unhappy aquarium. Get it past the horde. Hits from behind dent the cargo three times as much, and the customer pays for what arrives.

Free to play on desktop and mobile. No installation or account required. Sign in by email to post scores to the shared leaderboard.

## Choose a shift

| [Arena](https://zombiezavod.lol/play.html?mode=arena&lang=en) | [Cities](https://zombiezavod.lol/play.html?mode=city&lang=en) |
| --- | --- |
| ![The ten-second drop-off window](public/site/shots/exit-en-640.webp) | ![A delivery boss guards the receiving hall](public/site/shots/boss-en-640.webp) |
| Survive three waves. You have ten seconds to cash out or stay for double pay on the next level. The damage to your cargo carries over. | Follow the yellow signs, find the key and beat the boss. End your shift after a delivery or take an upgrade into the next city. |

### Night Shift · v0.1.0

![A waybill with two optional orders](public/site/shots/brief-en-1280.webp)

Pick a ticket before leaving. Race the clock, protect fragile cargo, reach the boss without shooting, open three crates or clear 18 zombies. Pink chevrons lead to crates on an **Unboxed** order. Success earns a stamp and a bonus on delivery. Miss the target and you still get your base pay.

**Daily Run** gives everyone the same city, weather and order for one UTC day. Finish the order and defeat the boss to set a time. Retry as often as you like. Daily times stay in your browser, separate from the shared leaderboard.

## Controls

| Action | Keyboard and mouse |
| --- | --- |
| Move · aim · attack | WASD or arrows · mouse · left click or Space |
| Switch weapons | 1 / 2 / 3 or mouse wheel |
| Use a machine | E |
| Pick a ticket · take a standard route | 1 / 2 · Enter on the waybill |
| Drop a decoy in Cities | Q |
| Continue · end the shift | Enter · F after delivery |
| Pause · open the tuning lab | Esc · backtick |

On a phone, turn it sideways. Move with your left thumb, aim and fire with your right, and tap a weapon slot to switch. **Out of ammo?** Crowbar kills can drop ammunition. The decoy draws nearby pursuers for four seconds and recharges after 12 kills.

## Run locally

Use Node.js 26 and npm. The public GitHub checkout includes the game assets.

```sh
git clone https://github.com/dream-x/zombie-land.git
cd zombie-land
npm ci
npm run dev:mock
```

Open [the game](http://localhost:5173/play.html?lang=en) or [the site](http://localhost:5173/). The mock API keeps data in memory and accepts `123456` for local sign-in.

For the real API, run `npm run server` and `npm run dev` in separate terminals. Development email goes to a local outbox. See [server setup](server/README.md) for SQLite, SMTP and deployment settings. Supply your own operator details before building a public site.

## Inside the game

| Path | Responsibility |
| --- | --- |
| [src/systems](src/systems) | Fixed-step simulation, seeded maps, enemy AI, contracts and boss fights |
| [src/gyms](src/gyms) | Phaser scenes, camera, input and delivery flow |
| [src/view](src/view) · [src/ui](src/ui) | WebGL rendering, lighting, effects, HUD and touch controls |
| [src/data](src/data) | Balance, sound definitions, story fragments and English/Russian text |
| [site](site) · [server](server) | Vite pages, email sign-in and the Node.js leaderboard API |

```sh
npm run check                   # TypeScript, ESLint, Vitest and server tests
npm run build                   # Static build in dist/
npx playwright install chromium
npm run verify                  # Checks, browser smoke tests and touch scenarios
node tools/play-bot.mjs --only daily
```

For a reproducible test run, open [a city generated with seed 14](http://localhost:5173/play.html?gym=city&seed=14&lang=en). Debug runs and runs with modified lab settings are excluded from records.

[Cyber Runner](art/music/cyber_runner-license.txt) by [Luis Zuno (ansimuz)](https://ansimuz.itch.io/). The game uses Russo One and PT Sans Narrow.
