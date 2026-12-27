# Techpocalypse starter

Phaser 3 + Vite. You need Node 20 or newer.

```bash
npm install
npm run dev
```

## What's here
- Character select -> real-time trash mobs -> turn-based Milk Brothers fight
- Placeholder boxes for anything that doesn't have art yet
- Kevin

## Add your sprites
1. Drop a sheet into `art/` (PNG, transparent, frames in an even grid) and run `python3 tools/compress_art.py`. That writes the small `.webp` the game loads into `public/assets/`.
2. With the dev server running, open `http://localhost:5173/tools/sprites.html`.
3. Open the sheet, set columns and rows, set the frame ranges, hit **Copy**.
4. Paste over that character's line in `public/data/sprites.json`. Refresh.

Sprite facing the wrong way? Add `"flip": true` to its line in `sprites.json`.

Backgrounds: drop the image in `art/`, run `python3 tools/compress_art.py`, and set `"bg_milk": { "file": "milk-cathedral.webp" }`.

## Where to change things
| I want to | Edit |
|---|---|
| Change hero stats or abilities | `public/data/heroes.json` |
| Change the boss, its moves, its lines | `public/data/bosses.json` |
| Swap art or animation frames | `public/data/sprites.json` |
| Change trash mobs | `src/scenes/Field.js` |
| Change combat rules | `src/scenes/Battle.js` |
| Make Kevin say things | `KEVIN` at the top of `src/scenes/Battle.js` |

## Good next steps
1. Get one hero and the Milk Brothers animating
2. Scheme cards
3. Suspicion + the rat trial
4. More bosses
5. Multiplayer (Colyseus)
