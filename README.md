# Head Toss

A realistic 3D physics game for the browser. Two teams each have a head sitting on a podium. Throw tomatoes, bricks, cream pies, bowling balls and more at the other team's head. Knock it off its podium before they knock yours off.

Nobody takes turns: everyone throws at the same time. Each object has its own reload time. A rubber duck is ready again in a third of a second; an anvil takes fourteen. Play against bots, or online against other people.

## How to play

- Each round, both heads sit on their podiums. Every hit shoves the head. It slides, tips and rocks depending on what hit it and what the head is made of.
- **Knockout:** if the other head falls off its podium, you win the round.
- **Time's up:** rounds last 75 seconds. When time runs out, the head pushed furthest from its starting spot loses the round.
- The first team to win 3 rounds wins the match.
- Matches earn coins: 100 for a win or 35 for a loss, plus 5 per hit (up to 60). Easy bots pay ×0.6, Hard bots ×1.5 and online matches ×1.2. Spend coins in the **Locker** on new heads and objects.

### Controls

| Action | Mouse and keyboard | Touch |
| --- | --- | --- |
| Aim | Move the mouse | Drag (the reticle sits above your finger) |
| Throw | Hold the left button (or Space) to charge, release to throw | Hold to charge, lift to throw |
| Zoom | Hold the right button or Shift | Zoom button |
| Pick an object | 1–4, Q / E, the mouse wheel, or click a slot | Tap a slot |
| Pause | Esc | Pause button |

The dotted arc shows where your throw will land. You can shorten or hide it in Settings.

## Heads

| Head | Price | Description |
| --- | --- | --- |
| Foam Head | free | Classic styrofoam wig head. Light but grippy. Dents on impact. |
| Ballistic Gel Head | 250 | Clear ballistic gelatin. Jiggles and soaks up hits. |
| Carved Wood Head | 400 | Solid beech. Heavier, but slides on smooth wood. |
| Crash Test Dummy | 700 | Built for impacts. Heavy vinyl skin over a steel core. |
| Steel Head | 1200 | Polished steel. Very heavy, very slippery, very loud. |

## Objects

You carry up to 4 objects. Choose them in the Locker.

| Object | Price | Reload | Weight | Description |
| --- | --- | --- | --- | --- |
| Tomato | free | 0.55 s | 150 g | Fast, juicy and leaves a mark. Tiny push. |
| Baseball | free | 1 s | 145 g | Hard, quick and accurate. |
| Rubber Duck | free | 0.35 s | 90 g | Spam it. Squeaks on impact. |
| Brick | free | 3.5 s | 2.3 kg | Heavy clay brick. Slow to reload, hits hard. |
| Egg | 100 | 0.3 s | 60 g | Fastest reload in the game. Messy. |
| Basketball | 150 | 1.4 s | 620 g | Big and bouncy. Great for ricochets. |
| Coffee Mug | 200 | 1.2 s | 350 g | Ceramic. Shatters on impact. |
| Cream Pie | 250 | 2 s | 600 g | Flies flat. Plasters the face with cream. |
| Wrench | 300 | 1.6 s | 550 g | Spinning steel. Rings off metal. |
| Watermelon | 450 | 6 s | 4 kg | Big push, bigger mess. |
| Cast-Iron Pan | 500 | 4 s | 1.9 kg | BONK. Heavy and loud. |
| Bowling Ball | 650 | 7 s | 6.5 kg | Slow lob, devastating impact. |
| Anvil | 1200 | 14 s | 18 kg | Why not. Very long reload. |

## Game modes

- **Play vs Bots** runs entirely in your browser. Bots come in Easy, Normal and Hard; Hard bots are fast, accurate and love heavy objects. Play 1 vs 1, or 2 vs 2 with a bot teammate.
- **Play Online** needs the Head Toss server (see below).
  - **Quick match** pairs you with the next player looking for a game. If nobody turns up, you are offered a bot match instead.
  - **Private room** gives you a 4-character code to share. Rooms can be 1 vs 1 or 2 vs 2. Bots fill any empty seats when the host starts the match.
  - If someone leaves mid-match, a bot takes over their seat. In 1 vs 1, the player who left forfeits.
  - After a match, everyone can vote for a rematch.

Your progress (coins, unlocks and settings) is saved in your browser. There are no accounts. The server trusts each player's own unlocks, which is fine for playing with friends but would not stop a cheater in a ranked game.

## Running it

You need [Node.js](https://nodejs.org) 20.19 or newer.

```bash
npm install
npm run dev
```

Then open http://localhost:3000. The dev server reloads as you edit, and the online game server runs on the same port.

To build and run for production:

```bash
npm run build   # writes the client to dist/
npm start       # serves dist/ and the game server on $PORT (default 3000)
```

`GET /healthz` returns the number of rooms and players.

### Hosting

Any Node host that supports WebSockets works, for example Render, Railway or Fly.io:

- Build command: `npm ci --include=dev && npm run build`
- Start command: `npm start`
- The server listens on the `PORT` environment variable.

You can also put `dist/` on a static host such as GitHub Pages or Netlify. Bot matches work there unchanged. For online play, run the Node server somewhere else and open the page with `?server=your-game-server.example.com` (or a full `wss://…/ws` address).

## How it works

- **Graphics:** [three.js](https://threejs.org) with physically based materials, shadows, ambient occlusion, bloom and filmic tone mapping. Every head, object, texture and sound is generated in code when the game loads; the project has no image, model or audio files.
  - The heads are sculpted from signed distance fields and turned into meshes at load.
  - Each head has its own material: the gel head is see-through, the wood head has carved grain, and the steel head is polished metal.
  - Hits leave dents, splats and stains on the head until the next round.
- **Physics:** [Rapier](https://rapier.rs) runs a fixed 60 Hz simulation. The same code (`src/shared/sim.js`) runs in the browser for bot matches and on the server for online matches.
- **Online:** the server is in charge of every match. It steps the simulation at 60 Hz, sends compact binary snapshots 30 times a second, and sends game events (throws, hits, splats, rounds) as JSON. Clients draw the world a tenth of a second in the past and blend between snapshots, so motion stays smooth. Reload timers are predicted on your side, so throws feel instant.
- **Sound:** synthesized with the Web Audio API and placed in 3D.

```
server/         game server: static files, WebSockets, rooms and matchmaking
src/shared/     simulation, physics, objects, heads, bots, network protocol
src/client/     browser game: input, HUD, menus, audio, saves, networking
src/client/gfx/ procedural models, textures, materials, arena and effects
tools/          dev viewers and automated browser tests
```

### Dev tools

With `npm run dev` running:

- `/tools/scene.html?mode=items` shows every object. `/tools/scene.html?mode=arena&heads=gel,wood` shows the arena with any two heads.
- `/tools/view.html?types=foam,gel,wood,dummy,metal` shows the heads side by side.
- `tools/*.mjs` are Node scripts. The browser tests need [Playwright](https://playwright.dev) with Chromium.
  - `play2.mjs` plays a whole match through to the results, then checks rematch, the Locker and Settings.
  - `online.mjs` plays two browsers against each other through a room code.
  - `netcheck.mjs` checks the online server without a browser.
  - `tune.mjs` and `push.mjs` measure balance: how many hits of each object it takes to knock each head off, and how long bot matches last.

## Credits

Built with [three.js](https://github.com/mrdoob/three.js) (MIT), [Rapier](https://github.com/dimforge/rapier) (Apache-2.0), [ws](https://github.com/websockets/ws) (MIT) and [Vite](https://vite.dev) (MIT).
