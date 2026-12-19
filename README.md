# Laser Bounce Arena

A **simultaneous turn-based** multiplayer laser ricochet game. Two to four players, each a puck carrying their country flag, secretly plan a move and a laser aim every turn. The authoritative server then resolves every move and ricocheting beam at once, and every client animates the same result. Latency never decides a match, so a player in Lagos and a player in Chicago are on equal footing.

Built for short-form video: punchy canvas effects, a slow-mo **instant replay** of the winning shot, a **creator mode** for clean screen recordings, and a **shareable victory card** ("Nigeria just knocked out the USA in 3 rounds").

## Quick start

```bash
npm install
npm run dev          # server on :3000 + Vite client on :5173 (proxied)
```

Open http://localhost:5173 and click **Play vs Bots** to start testing on your own right away.

```bash
npm test             # physics + resolver unit tests
npm run build        # client → dist/client, server → dist/server
npm start            # production server (serves the built client on :3000)
```

## Gameplay rules

| Rule | Detail |
| --- | --- |
| Maps | Ten hand-built 11×11 maps (see below), dealt in shuffled rotation. Each is 4-fold rotationally symmetric, so every spawn plays the same geometry. |
| Turn | 8s to plan (10s on turn 1). Choose a **move** (N/E/S/W/stay) and a **free aim**: any angle, in 0.5° steps. Then lock in. The turn resolves early once everyone has locked in. |
| Moves | Resolved simultaneously. Two players contesting a tile, players swapping tiles, or a player moving into one who stays are all bumped back. |
| Lasers | Fire from post-move positions at one tile per tick. They reflect off walls and `/` `\` mirrors at the true mirror angle (angle in = angle out), and pillars absorb them. |
| Laser trails | Where your beam crosses an opponent's earlier trail, it is **blocked**. Two beams reaching the same point within half a tick **clash**. Your own beam can hit you after its first ricochet; the aim preview warns you. |
| Damage | 2 HP. A normal hit does 1 damage. From **turn 7: sudden death**, and every hit is a KO. |
| ⚡ Overcharge | Once per match. Slices through laser trails and opposing beams, and any hit is an **instant KO**. |
| Endings | Last one standing wins. On a mutual KO, whoever fell **last** wins (photo finish). After 10 turns: most HP wins, then most damage dealt. |

## Maps

Every match is played on one of ten hand-built maps. No map is random: each was laid out around one idea, then its mirror orientations were chosen by an exhaustive search scored on the analyser below, and every map is re-checked by the test suite (`tests/maps.test.ts`).

| Map | Idea |
| --- | --- |
| Crossroads | Pillars cut the side lanes, four mirrors guard the middle. The teaching map. |
| Diamond | A ring of mirrors turns the core into a reflector. |
| Prism | Eight mirror facets circle the core. |
| Rim | Open floor, every mirror set into the wall. Long, clean rebounds. |
| Hall of Mirrors | A mirror grid around every corner. |
| Fortress | Every corner behind a wall with one mirror window. |
| Bastion | A keep in the centre with mirrored corners. |
| Pinwheel | Mirror blades spin off the core. |
| Gauntlet | A wall in front of every side, lanes along the rim. |
| Kaleidoscope | Sixteen mirrors and nowhere to hide. |

What the analyser (`src/shared/mapCheck.ts`) checks on every map:
- 4-fold rotational symmetry, every floor tile reachable, room to move at every spawn
- no straight shot between any two spawns: the opening shot is always a bank shot
- every spawn can reach every other spawn through at least 3 separate angle windows, but those windows cover only 1.2–9% of the circle, so aiming is a skill
- at least one landing shot between every pair uses a mirror, and every mirror on the board is part of a shot that can land from a spawn area (no decorative mirrors)
- at most 20% of angles from a spawn come back and hit the shooter

Maps are plain ASCII grids in `src/shared/maps.ts`; a new map is one entry there and has to pass the same checks.

## Architecture

```
src/
  shared/      deterministic game core, used by both server and client
    physics.ts   free-aim ray tracer (walls, mirrors, pillars, players, budgets)
    resolve.ts   simultaneous move + beam resolution, damage, outcome
    maps.ts      the ten hand-built maps (ASCII grids) and the map rotation
    mapCheck.ts  map analyser: symmetry, shot windows, mirror usage, self-hit risk
    types.ts     protocol + socket event maps
  server/      Node + Express + Socket.io (authoritative)
    match.ts     match state machine: hidden plans, timers, resolution, reconnects
    lobby.ts     sessions, quick-match queue, bot matches, private rooms
    bot.ts       heuristic bot (expected-hit vs threat-map scoring)
    leaderboard.ts  country win totals, persisted to data/leaderboard.json
  client/      React + TypeScript + HTML5 Canvas
    game/controller.ts  client store, socket handlers, animation clock, replay
    render/      canvas renderer, drawing primitives, flags, effects
    card/        victory-card generator + headline logic
    net/localServer.ts  in-browser match engine for static/offline builds
```

### Why it plays lag-free between continents
- **No real-time input.** The server only needs each player's plan before the deadline. It adds a 600ms network grace window, so a 300ms+ round trip is invisible.
- **Clock-skew-free timers.** The server sends *remaining* ms, not timestamps.
- **Live drafts.** Plans stream to the server as you change them. If your connection drops before you lock in, your latest draft is used.
- **Deterministic animation.** Clients animate the server's resolution data. Nothing is simulated client-side that could disagree.
- **Mobile-network resilience.** Socket.io uses WebSocket with a long-polling fallback and generous heartbeats. Sessions survive reconnects: a returning player gets a full `match:sync`. Disconnected players are bot-piloted for up to 45s before they forfeit.
- **Hosting tip:** put the server in a region between your audiences. London or Frankfurt is roughly equidistant from the US East Coast and West Africa.

## Visual design

A physical board game on a dark table, styled like a sports broadcast rather than a neon arcade:

- **Shell**: graphite surfaces (`#101216` → `#282C33`), warm off-white text, one signal-yellow accent (`#FFD23F`) reserved for the primary action. Tokens live in `:root` in `src/client/styles.css`.
- **Board**: warm paper squares, a raised graphite rail (the reflective walls), raised blocks and framed mirrors with a glass edge. Lasers are solid team-coloured lines with a white core; no additive glow, so they read on the light surface.
- **Type**: Barlow Condensed (display, scores, callouts) and Inter (interface), bundled with `@fontsource` so canvas exports render the same everywhere.
- **Team colours**: blue `#3A7BFF`, coral `#FF5247`, green `#14A874`, violet `#9D6BFF` (`PLAYER_COLORS`). Overcharge is orange `#FF8A1F`.
- **Callouts** (turn, hit, K.O., winner) are slanted broadcast plates drawn on the canvas, so screen recordings capture them.
- **Controls**: tap a highlighted tile to move; drag anywhere on the board to aim at any angle (an aim ring shows the exact degree). The two rotate buttons in the dock fine-tune by 0.5° per tap and sweep when held. Keyboard: WASD to move, Q/E to turn 1° (Shift for 5°), O, Space.

## Viral features
- **Global country leaderboard.** Live via socket broadcast and `GET /api/leaderboard`. Ranked = matches with 2+ humans. Set `COUNT_BOT_MATCHES=1` to count bot games too.
- **Victory card.** A 1080×1350 (post) or 1080×1920 (story) PNG with the headline, flags, and the winning shot traced on the arena. It shares through the Web Share API or downloads.
- **Instant replay.** Re-animates the decisive turn in slow motion, with a camera that follows the beam and extra slow-mo around the impact.
- **Creator mode.** Hides all UI and loops the replay for screen recording. Tap to exit.
- **Private rooms.** 4-letter codes plus `?room=CODE` invite links.

## Deploy to a VPS

```bash
# on the server (Node 20+)
git clone <repo> /opt/laser-bounce-arena && cd /opt/laser-bounce-arena
npm ci && npm run build
sudo cp deploy/laser-bounce.service /etc/systemd/system/ && sudo systemctl enable --now laser-bounce
sudo cp deploy/nginx.conf /etc/nginx/sites-available/laser-bounce   # edit server_name
sudo ln -s /etc/nginx/sites-available/laser-bounce /etc/nginx/sites-enabled/ && sudo nginx -s reload
sudo certbot --nginx -d play.example.com
```

Or with Docker: `docker build -t laser-bounce . && docker run -d -p 3000:3000 -v lba-data:/app/data laser-bounce`

Environment variables: `PORT`, `HOST`, `LEADERBOARD_FILE`, `CORS_ORIGIN` (comma-separated, needed when the client is hosted elsewhere, e.g. GitHub Pages), `COUNT_BOT_MATCHES`.

## GitHub Pages (static demo)

`.github/workflows/pages.yml` builds on every push to `main` and publishes to the `gh-pages` branch.

- **No server configured:** the Pages build runs in **offline mode**. The real match engine and bots run in the browser, so bot matches, replays and victory cards all work. Quick Match falls back to a bot, and rooms are disabled.
- **To go online from Pages:** deploy the server to a VPS with `CORS_ORIGIN=https://<user>.github.io`. Then set the repository variable `SERVER_URL=https://play.example.com` (Settings → Secrets and variables → Actions → Variables).

If the site doesn't appear after the first deploy, open Settings → Pages and choose **Deploy from a branch → gh-pages / (root)**.

Local equivalent: `VITE_BASE=/laser-bounce-arena/ npm run build:pages`. Add `?offline` to any URL to force offline mode.

## Next steps
- Redis-backed sessions and leaderboard for running multiple server instances
- Server-side victory-card rendering (OG images for link previews)
- Optional in-browser MediaRecorder export of the replay as a video clip
