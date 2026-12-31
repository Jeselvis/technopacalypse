# Technopacalypse

Turn-based RPG / action game. Visual tone: dark pixel art. Writing tone: **It's Always Sunny in Philadelphia** — absurd, self-serving characters, running gags, the gang's specific cadence. Kevin is the Waitress. Sprinkle Sunny references, sayings, and energy throughout UI copy, ability names, dialogue, Kevin lines, death screens, etc.

---

## Stack

| Layer | Tech |
|---|---|
| Game engine | Phaser 3 (pixelArt mode, 960×540; Map, fights and Dead swap to a screen-shaped canvas on touch devices) |
| Frontend build | Vite |
| Backend | Cloudflare Workers (cron trigger for Kevin) |
| Database | Cloudflare D1 (SQLite) |
| Real-time | Ably (`@ably/pubsub-device` in the browser, Ably REST from the Worker) |
| Auth | PBKDF2 (Web Crypto) + HS256 JWT (hand-rolled, no deps) |
| Analytics | PostHog (`posthog-js`, shared project with `app: technopacalypse` super-property) |
| Deploy: frontend | Cloudflare Pages, automatic on merge to `main` |
| Deploy: backend | Cloudflare Workers, automatic on merge to `main` |

---

## Project structure

```
/
├── src/
│   ├── main.js              — Phaser bootstrap
│   ├── actors.js            — makeActor, play, background helpers
│   ├── scenes/
│   │   ├── Boot.js          — preloads JSON + hero standing pictures
│   │   ├── Login.js         — register/login + create/join room (TODO)
│   │   ├── Select.js        — hero picker (grid on desktop, heroCarousel on phones)
│   │   ├── Field.js         — real-time trash mob phase
│   │   └── Battle.js        — boss fight (turn-based)
│   └── lib/
│       ├── api.js           — fetch wrapper (auth, rooms)
│       ├── ably.js          — live chat, votes, presence
│       ├── progress.js      — saves chaos, locations and once-only events for the room
│       ├── socket.js        — old WebSocket wrapper, never connected (see Multiplayer)
│       ├── viewport.js      — screen-shaped canvas for Map on touch devices
│       ├── phoneDialog.js   — full-screen dialogs for touch devices
│       ├── heroCarousel.js  — phone hero picker (HTML overlay)
│       ├── partyStrip.js    — always-on party HP strip on the map + the party page behind it
│       ├── outfit.js        — the Green Man suit: who's wearing it, and who to draw
│       ├── heroPick.js      — remembers each player's hero per room (localStorage)
│       ├── loadingScreen.js — HTML loading screen (markup in index.html)
│       ├── backgrounds.js   — which background a location shows now (`looks` in map.json)
│       ├── locationMap.js   — a location's page: dots, results, chained choices
│       ├── locationScreen.js — full-screen atmosphere scenes (one *Screen.js per location)
│       ├── inventoryPanel.js — the bag
│       ├── whereabouts.js   — keeps the party in one place
│       ├── fieldNet.js      — shared street fights
│       ├── assets.js        — on-demand art loading + animation setup
│       └── analytics.js     — PostHog wrapper (initAnalytics, identifyPlayer, track)
├── worker/
│   ├── wrangler.toml        — CF config (fill in D1 database_id after create)
│   ├── schema.sql           — D1 schema + Kevin seed row
│   └── src/
│       ├── index.js         — Worker entry: auth, rooms, Ably token, votes, Kevin mention
│       ├── progressHandler.js — saved progress per room
│       ├── kevinCron.js     — Kevin's greeting + idle chatter (every 2 min)
│       ├── kevinReply.js    — Kevin's AI replies when someone says his name
│       ├── inventoryHandler.js — shared gold, items, shop
│       ├── battleHandler.js — shared boss fights
│       ├── sideEffects.js   — what items do to people for a few rounds (also used by the game)
│       ├── bossTricks.js    — bosses getting up again or sitting out a turn (also used by the game)
│       ├── ably.js          — Worker → Ably
│       ├── gameRoom.js      — old Durable Object, unused (no binding, no route)
│       ├── auth.js          — register/login handlers, PBKDF2, JWT sign/verify
│       └── kevin.js         — Kevin bot lines, delay constants
├── public/
│   ├── assets/              — what players download: small .webp files, generated from art/ (never edit by hand)
│   └── data/
│       ├── sprites.json     — sprite config (file, frameSize, anims, scale, flip)
│       ├── heroes.json      — hero stats
│       └── bosses.json      — boss stats + moves
├── art/                     — full-size originals (clean named), never shipped
├── tools/compress_art.py    — art/*.png → public/assets/*.webp
└── raw/                     — original source art (space-named, untouched)
```

**Adding or changing art:** save the PNG in `art/`, run `python3 tools/compress_art.py`, reference the `.webp` name in `sprites.json`. Never put a PNG in `public/assets/`: the originals total about 319 MB, the generated files 28 MB, and players are mostly on phones.

---

## Sprite system

- `sprites.json` drives everything. Boot.js loads only the heroes' standing pictures; each scene queues the rest in `preload()` via `src/lib/assets.js`, and Map fetches the likely next fight and location art in the background. A scene that shows new art must queue it, or it falls back to a placeholder box.
- `frames` (on a `bg_<location>`): pictures the location page fades between, so the place looks alive (`_playArt` in `locationMap.js`). `file` is the still one shown until they've loaded. They must be the same size and layout as `file`.
- `file`: attack spritesheet → loaded as `id` texture
- `staticFile`: standing image → loaded as `id_static` texture
- `deadFile`: death spritesheet → loaded as `id_dead`, registered as `id:defeated` anim (plays once)
- `altFile`: alternate attack sheet → loaded as `id_alt`, registered as `id:attack2`
- `abilityFile`: ability animation sheet → loaded as `id_ability`, registered as `id:ability` (plays when player picks Ability in boss battle). Damage abilities face RIGHT; party-heal abilities face LEFT toward allies. Battle.js only loads the party sheets listed in `PARTY_ART`.
- `widths`: frame width for each sheet that needs more than `frameWidth`, by field name (`{ "abilityFile": 368 }`). `heights` does the same for tall sheets, and those are drawn at their own size, not shrunk to `frameHeight`. Extra sheets in `moves` take their own `width` and `height`.
- `walkFile`: walk spritesheet → loaded as `id_walk`, registered as `id:walk` (looped). Left-facing.
- `walkRightFile`: walk spritesheet → loaded as `id_walk_right`, registered as `id:walk_right` (looped). Right-facing. **Must be genuinely redrawn, never mirrored.**
- `attackRightFile`: attack spritesheet → loaded as `id_attack_right`, registered as `id:attack_right`. Right-facing attack. **Must be genuinely redrawn, never mirrored.**
- `deadFrames`: override frame count for death sheet (default 8). Rat dead = 10 frames.
- `mob: true`: all anims register as looped (attack loops while in range). Also enables walk anim.
- Idle = static texture. Attack = Phaser auto-switches texture via AnimationFrame.textureKey — no manual setTexture needed.
- All sheets are **4 columns × 2 rows = 8 frames** (mobs may vary, use deadFrames)
- Generated sheets often spill over the 320 grid (a foot or a book lands in the next frame). Move each frame into a bigger cell instead of cropping, and set `frameWidth`/`frameHeight` to match. The standing picture must be as tall as `frameHeight`. The four mini bosses from 2026-12-28 are 336 tall and 368 to 464 wide
- Sprite origin is **(0.5, 1)** (bottom-center) — prevents vertical jump on texture swap
- Shadow ellipse created before sprite (renders beneath), synced to sprite position each frame in update()

### Mob types (`MOB_TYPES` in src/lib/assets.js)
All five active — random pick per spawn.
- `mob_rat` — city rat. Walk→attack on proximity (55px), death anim 10 frames.
- `mob_margaret` — Margaret McPoyle. 312×424 frame, scale 0.3, 6-frame anims.
- `mob_maureen` — Maureen Ponderosa. 306×412 frame, scale 0.3, 6-frame anims.
- `mob_lepercorn` — Lepercorn. 170×292 frame, scale 0.4, 6-frame anims.
- `mob_rickety` — Rickety Cricket. 657×735 frame, scale 0.2, 6-frame anims (attack flipped from left-facing source).
- `mob_wayne` ✅ — Wayne (mall mini-boss, "Charlie Gets Crippled"). 320×320 frame, scale 0.5, 8-frame anims. Has `walkRightFile` — Field.js uses directional walk anims instead of flip.
- `mob_lawyer` ✅ — The Lawyer (roaming/mall boss). 320×320 frame, scale 0.5, 8-frame anims. Has `walkRightFile` — same directional walk logic.
- `mob_macs_mom` ✅ — Mac's Mom (Suburbs location boss). 320×320 frame, scale 0.5. Static + attack only (no walk, no dead). Attack = does nothing (shrug/smoke, 8 frames). Location boss only — not in MOB_TYPES random pool.
- Add new mob: drop sprites in assets, add entry to sprites.json with `mob: true` + walkFile/deadFile, add ID to `MOB_TYPES`.

**Scale hierarchy (JRPG convention):**
- Heroes: **320×320 frames, scale 0.3** → 96px effective on screen
- Trash mobs: scale 0.2–0.4, various frame sizes (visually smaller than heroes)
- Non-trash named mobs / mini-bosses: scale 0.5, 320×320 → 160px effective (noticeably bigger)
- Bosses: scale 2–4 (much bigger, screen-dominating)

### Sprite processing scripts (`raw/`)
- `process_margaret.py` — builds margaret sheets from 4×2 source PNGs (gray bg removal, scale to target height)
- `process_new_mobs.py` — builds maureen/lepercorn/rickety from 1×6 horizontal strips using boundary configs in `raw/frame_configs/`
- `process_splits.py` — builds from pre-split individual frames in `raw/splits/` (uniform canvas across all anims per mob, eliminates frame mismatch)

### Character → ID mapping

| ID | Character | Sprite status |
|---|---|---|
| paladin | Trash Paladin | ✅ Regenerated — 320×320, scale 0.3. All sheets: static, attack-L, attack-R, walk-L, walk-R, dead |
| bard | Bird Bard | ✅ Regenerated — 320×320, scale 0.3. All sheets: static, attack-L, attack-R, walk-L, walk-R, dead |
| deacon | Karate Deacon | ✅ Regenerated — 320×320, scale 0.3. All sheets: static, attack-L, attack-R, walk-L, walk-R, dead. Photo ref: mac.png |
| godling | Vain Warlock | ✅ Regenerated — 320×320, scale 0.3. All sheets: static, attack-L, attack-R, walk-L, walk-R, dead. Photo ref: dennis.png |
| baron | Feral Aristocrat (Meat Baron) | ✅ Regenerated — 320×320, scale 0.3. All sheets: static, attack-L, attack-R, walk-L, walk-R, dead. Photo ref: frank.png |
| cleric | Street Priest | ✅ Regenerated — 320×320, scale 0.3. All sheets: static, attack-L, attack-R, walk-L, walk-R, dead. Photo ref: cricket.png |
| furlord | Furlord | ✅ Regenerated — 320×320, scale 0.3. All sheets: static, attack-L, attack-R, walk-L, walk-R, dead. Primary attack = dual revolvers (`file`). Coat flash = `abilityFile` (The Flash ability). Photo ref: frank.png |
| kevin | Kevin | ✅ Regenerated — 320×320, scale 0.3. All sheets: static, attack-L, attack-R, walk-L, walk-R, dead. Photo ref: badluckbrian.png |
| paladins_uncle | Paladin's Uncle | ✅ 320×320, scale 0.5. Sheets: static, attack, dead. Mini-boss (Alley). Giant fake rubber hands. Photo ref: uncle jack.png |
| landlord | The Landlord | ✅ 320×320, scale 0.5. Sheets: static, attack, dead, attack2 (snake_bite). Mini-boss (Alley). Photo ref: hwang.png |
| bridge_doctor | The Bridge Doctor | ✅ 320×320, scale 0.5. Sheets: static, attack, dead. Mini-boss (Under the Bridge). Photo ref: z.png |
| hallway_guy | The Hallway Guy | ✅ 464×336, scale 0.6. Sheets: static, attack (Dead Weight), dead (also Plays Dead). Location boss (apartment). Drawn from the man in the hallway picture. |
| rat_king | The Rat King | ✅ 320×320, scale 0.6. Sheets: static, attack, dead. Mini-boss (Alley). Nine rats joined by tail knot. |
| milk | Milk Brothers (boss) | ✅ Regenerated — 320×320, scale 2.5. Sheets: static, attack (Jug Swing), jet (Milk Jet), special (Lactose Communion), dead. Liam (right brother) has skin-colored eye patch with painted eye. Photo ref: liam and ryan.png |

### Hero sprite regeneration workflow (Spiral / GPT Image 2.5 Sunburst)

**Per character, in order:**
1. **Static** — edit endpoint at `1024x1024`, `background: transparent`, `quality: high`. Upload actor photo + run edit endpoint with photo + canonical description. Text-to-image only for characters with no photo ref.
2. **Chibi edit if needed** — edit endpoint on result: "make head larger, shorten legs/torso, JRPG chibi proportions, same costume".
3. **Resize static** → 320×320 nearest-neighbor: `python3 -c "from PIL import Image; Image.open('x.png').resize((320,320),Image.NEAREST).save('y.png')"`
4. **Upload 816×816 static** to Spiral as reference for all subsequent sheets.
5. **Attack-L** (1280×640, edit endpoint): 3/4 JRPG side view, faces LEFT, attacks LEFT toward enemy. Never faces viewer.
6. **Attack-R** (1280×640, edit endpoint): same attack, genuinely redrawn facing RIGHT. Never mirrored.
7. **Walk-L** (1280×640, edit endpoint): 8-frame walk cycle, faces LEFT, moving LEFT.
8. **Walk-R** (1280×640, edit endpoint): same walk, genuinely redrawn facing RIGHT. Never mirrored.
9. **Dead** (1280×640, edit endpoint): 8-frame death anim, plays once, ends on ground.
10. **sprites.json**: set `frameWidth: 320, frameHeight: 320, scale: 0.3`. Add `walkFile`, `walkRightFile`, `attackRightFile`. Remove `flip` if present.

**Attack character-by-character:**
- Paladin: wild chaotic spiked plank swing. Rat hangs on.
- Bard: sings terribly into mic. Huge open mouth, jagged sound waves radiate outward.
- Deacon: Mac-style karate dance — theatrical not lethal, looks like an audition. Cross nunchucks for show.
- Godling: angles hand mirror to reflect gold light blast at enemy. Never exerts himself. Inspects nails after.
- Baron: ham mace swing, eating simultaneously. Eggs fly out of pockets on impact.
- Cleric: desperate flailing. Dog scrambles out of the way each swing.
- Furlord: flashes fur coat open — blinding white-gold light erupts from inside. Alt attack (30%): dual revolvers from inside coat, fired with absolute composure, disappear back inside.
- Kevin: accidentally effective. Helmet tips over eyes mid-swing. Looks surprised it worked.

---

## Multiplayer architecture

### Rooms
- 4 real players max + Kevin per room
- Room code = 4-char alphanum (e.g. `W4RP`)
- One Ably channel per room: `room:CODE`
- First player creates room, gets code, starts immediately
- Others join mid-game via code and land wherever the gang is (see Sticking together)
- The hero pick is saved in `localStorage` per user + room (`tp_hero:USER:CODE`), so rejoining on the same device skips the picker. Bailing after a wipe or leaving the room clears it

### Live messages (Ably)
| Event | Sent by | Payload |
|---|---|---|
| `chat:message` | browser directly, or Worker for Kevin | `{ userId, username, text, ts }` |
| `vote:update` | Worker | `{ votes: {userId→nodeId} }` |
| `vote:resolved` | Worker | `{ nodeId, trip }` |
| `gang:effects` | browser | `{ from, nodeId, effects[], arriving? }`, or `{ from, skipped }` when a trip used up a skipped encounter |
| `spot:found` | browser | `{ id }`, a secret spot is now empty for everyone, or any other once-only name (`tellRoom`). With `nodeId`, only for this visit and whoever is there |
| `inventory:sync` | Worker (after every inventory mutation) | `{ inventory, gold, locationItems, shopStock }` |
| presence | browser | `{ username, heroId, location, hp, trip, node, leg, fight, outfit }` (`trip` = where you're travelling to, or null; the last three: see Sticking together) |

### Sticking together
The gang moves as one: nobody is ever left at a different location. No server copy; every phone shares `node` (location id) and `leg` (how many times the party has moved) in presence, and keeps both in the registry and on the device (`src/lib/whereabouts.js`).
- **The highest `leg` is right.** A phone that's behind for 2.5s joins the others (`_regroup` → `_joinGang` in `Map.js`). Always move the party through `standAt` in `whereabouts.js`, or friends pull you straight back.
- **Just loaded the page:** `leg` is -1 until you've looked who's here. Anyone already playing beats your saved spot. Nobody there: you're back where you were.
- **They're on the road:** you wait, and land when they do. No arrival events for you, they had those.
- **In a street fight:** `fight` in presence is the `field:start` message, so you walk into the same one.
- **In a boss fight:** `_findFight` asks `GET /api/battle/state`. If it's `live` and somebody here is in it, you join and can act that round. Checked whenever the map opens, and on reconnecting.
- **Lost a boss fight:** everyone picks on their own screen, but the party stays together. Paying to stay adds 2 to `leg`, crawling home 1, so it takes everybody crawling to end up at Paddy's.
- **After being cut off or asleep** `onBack` in `ably.js` fires. Ably replays about two minutes of messages, after that they're gone, so anything that relies on a message should check again there.

### Party HP
**Kevin stays off the screen until he turns up in chat**, on every login: no HP box, party page card or map sprite. `_kevinArrives` in `Map.js` runs 8 to 22s after the map opens, or sooner if he talks in chat or a fight starts, and sets `kevinHere` in the registry. Showing him earlier gives away that he's a bot.

Each browser owns its own hero's HP (`gameState.js`) and publishes it in presence. The only server copy is `battle_sessions`, which starts from what each player walked in with and lasts one boss fight. `HUD.js` sends it whenever it changes, `partyStrip.js` shows everyone's. Fights write HP back when they end, so friends see the result, not each hit. **Kevin is per browser on the map.** In a shared fight there's one Kevin (the host's or the first player's), and everyone keeps his HP afterwards. Max HP and stats are looked up from `heroes.json` by `heroId`.

HP carries through everything. Nobody is ever left at 0 on the map, because nothing there revives them:
- **Lost a street fight** (every player down, Kevin doesn't count): losing screen, then a flash back to the last location with 15% HP (`CRAWL_HP`).
- **Won, but knocked out:** back up with 1 HP, in street and boss fights.
- **Boss fights** start from current HP for you and Kevin. The two random helpers start full and nothing is saved for them.
- **Damage from events and items on the map** stops at 1 HP.

**Poison:** a boss move with `"poison": true` in `bosses.json` (the Landlord's Snake Sandwich) poisons whoever it hits, unless they dodge. It costs 20 HP a round in boss fights (`POISON` in both `Battle.js` and `battleHandler.js`) and 8 HP a step on the road, where it stops at 1 HP. Street fights pause it. It lasts after the fight, as `poisoned` on the party member in `gameState.js` and in presence. The cure is Cat Food and a Beer together: using either from the bag while somebody's poisoned uses up both (`poisonCure` in `items.json`, `_use` in `inventoryPanel.js`). One without the other only heals. It cures you first, then whoever else in the fight needs it, through `cleanse: true` on its `heal_one` effect. Getting knocked out also ends it; resting doesn't.

**Items with a catch:** one upside, one catch, and the catch is always shown first (orange, in the bag and the shop). It's `catch: { text, effects[] }` on an item in `items.json`, or on its `poisonCure`. The effects run after the item's own `effect`, on whoever ate it, or on everyone with `party: true`. A `conditionalUse` match skips the catch, and so does a place that reacts to the item: finding the right place is the reward. Beer has no catch, so there's always a safe pick.
- `poison`: poisoned, as above.
- `side_effect { kind, label, amount, rounds, party? }`: lasts some rounds of a boss fight. Kinds and all their maths are in `worker/src/sideEffects.js`, which the game imports too, so solo and shared fights can't drift apart. The list is `sides` on each fighter in `Battle.js`, on party members in `gameState.js`, and by key in `session_data`.
- Used outside a boss fight, `buff_attack`, Crow Milk and side effects wait for the next one. If the upside does nothing there, the item's side effects don't either. `sides` end with the fight.

### Votes
`votes.cast()` → `POST /api/vote` → saved in D1 → `vote:update`. About 2s after every player present agrees, Kevin chimes in and `vote:resolved` goes out. Rules that matter:
- Count people, not connections: presence lists a player twice for a while after a rejoin.
- Votes from players who have left are ignored. Kevin never counts as a voter.
- Worker code that runs after the response **must** use `ctx.waitUntil`. A bare `setTimeout` is dropped, which is what used to strand votes.

### Places
`place:update { nodeId, chaos, cleared?, install?, controlled? }`, browser → room. Sent on every chaos tick and when a location's boss is beaten. `{ nodeId, revealed }` when somebody finds a secret location.

**Saved for the room** (`src/lib/progress.js`, `worker/src/progressHandler.js`): chaos, location states, what's set up there, and once-only events, in `room_places (room_code, node_id, state, chaos, install)` and `room_events (room_code, event_id)`. Phones read their own game state and hand changes over:
- Change a location in the game state, then call `places.share` from `progress.js` (not `ably.js`): it tells friends and saves. `savePlace` and `saveEvent` only save.
- Map calls `restoreProgress()` every time it opens. It also sends anything the server missed.
- A location only moves forward (`undiscovered` → `active` → `cleared` → `controlled`), so an old copy can't undo a win.
- Without the two tables the Worker says so and each phone keeps its own copy, as it did before they existed.

### Shared inventory
Party gold and inventory are shared per room, stored in D1. All mutations go through the Worker; the Worker broadcasts `inventory:sync` to all room members after every change.

**D1 tables:** `room_gold (room_code, gold)`, `room_inventory (room_code, item_id, qty)`, `room_location_items (room_code, node_id, item_id, qty)`, `shop_stock (item_id, qty)`.

**Flow (buy/sell/use/drop):** browser → `POST /api/inventory/action` → Worker mutates D1 atomically → `ctx.waitUntil` broadcasts `inventory:sync` → all clients call `GS.applyInventorySync()`.

**TAKE** in the shop (`buyback`) buys back something the party sold or dropped there, from `room_location_items`.

**Shop buys:** client awaits `inventory:sync` (3s timeout) before re-rendering. If server rejects (insufficient gold, out of stock), error toast shown.

**Item use / sell / drop from bag:** optimistic — local GS updated immediately, API call fires in background. Race condition (two players use same item simultaneously): second player's server UPDATE hits `AND qty > 0` guard, changes 0 rows; Ably sync corrects everyone's view.

**Fetching on join:** `Map.js` calls `GET /api/inventory?room=CODE` on create + subscribes to `inventory:sync` for the session. `Battle.js` fetches a fresh snapshot at start of every fight.

**Anything else that wins or loses gold or items** (events, secret spots, earnings, resting, the losing screen, item effects) changes the game state first and must then be sent, or the next `inventory:sync` takes it back: `const before = GS.lootNow()`, do it, `saveSince(before)` from `progress.js`. `EventSystem.evaluate` does this for every trigger except `onExplore`, which `locationMap.js` saves.

**Paid once per party:** friends who arrive together each run the arrival events, so loot carries a `claim` and the Worker pays each one once (`room_events`). It's the event id for once-only events, `eventId@trip` for the rest (`trip` comes with `vote:resolved`), and `found:eventId` for something left in a secret spot.

**Limited stock items:** defined by `shopStock` field in `items.json`. D1 `shop_stock` table is authoritative. `restocks: false` items stay depleted until manually reset via wrangler. Seed in `schema.sql` (`rum_ham: 1`). Stock counts included in every `inventory:sync` payload so clients always have current availability.

**`socket.js` status:** `connect()` still never called. `gameRoom.js` still unused. `inventoryActions` from `socket.js` is no longer imported by shop/panel code — both now use `src/lib/api.js` helpers directly. The remaining socket.js exports (`chat`, `votes`, `presence`, `gameEvents`) are also dead; live equivalents are in `src/lib/ably.js`.

### Boss battles (multiplayer)

Simultaneous turns. Each player controls their own hero. Worker resolves combat, broadcasts results.

**D1 tables:** `battle_sessions (room_code PK, boss_id, round, boss_hp, party_hp JSON, session_data JSON, status)`, `battle_picks (room_code, round, user_id, hero_id, action — PK on first three)`.

**Who's in it:** `roster` in `session_data`: up to 4 players, Kevin, and helpers to fill up to 4 fighters. A player who joins takes a helper's place. Entries have a `key` (user id for players, hero id for Kevin and helpers) because two players can bring the same hero. HP, picks and actions all go by `key`. `battle:start` pulls in the whole party. Send `join: true` to enter a fight only if it's still going (409 if not); without it, `start` begins a new one.

**Endpoints:** `POST /api/battle/start` (starts the fight or joins the live one), `POST /api/battle/pick` (upsertable until the round resolves), `GET /api/battle/state`.

**Writes:** several phones change the same row at once, so every update goes through `_write`, which only succeeds if the row is unchanged since it was read. On failure, read again and redo.

**Round resolution:** when every player who is in the fight, alive and still in the room has picked, or 28s after the last round. Phones repeat `pick` every 6s while waiting, which is what moves the round on when somebody leaves, and how a missed `battle:round` is caught up. A phone that was cut off also checks as soon as it's back. Rounds keep counting up across fights in a room.

**Boss tricks:** `worker/src/bossTricks.js`, which the game imports too. `revive: { share, line }` on a boss in `bosses.json` makes it get up once at 0 HP with that share of its HP, and that was its turn (`gotUp` in `battle:round` and `battle:item`). The `boss_skip` item effect makes the boss sit out `turns` turns. A move with `"anim": "defeated"` is playing dead: the boss gets back up by itself.

**Client 20s timer:** auto-submits random action on expiry. No server timer.

**Single-player fallback:** no roomCode, or the server can't start the fight → `turn()` runs locally with two helpers.

**Items:** `POST /api/battle/item` applies them on the server and tells everyone (`battle:item`). The phone that used it rolls any dice and checks the location first. A new item effect that should work in boss fights needs a case in both `_applyBattleEffects` (Battle.js, solo) and `_useItem` (battleHandler.js, shared). It doesn't cost your pick.

**HP order:** messages can arrive out of order, so HP carries a `seq` and phones ignore older ones (`_takeHp`).

**Ably events:**
| Event | Payload |
|---|---|
| `battle:start` | `{ bossId, nodeId, userId }` |
| `battle:roster` | the whole fight: `{ roster[], partyHp, bossHp, round, rev, ... }`, when a friend joins |
| `battle:picked` | `{ key }` — who's ready, not what they picked |
| `battle:round` | `{ round, partyActions[], bossMove, hpAfter, log[], won, lost }` |
| `battle:item` | `{ hpAfter, log, won, lost }` |
| `battle:end` | `{ result, goldReward, message }` |

### Street fights (multiplayer)

`src/lib/fieldNet.js` keeps the phones in step; the "Sharing the fight" part of `Field.js` draws it. No Worker involved.

**Who's in it:** everyone travelling to the same place, or everyone at the location when it came from "Stir Things Up" (`trip` is then `here:<nodeId>`). One phone per trip (lowest user id) rolls the encounters and `field:start` pulls the others in.

**One phone hosts:** it creates and moves the mobs and Kevin, and counts kills. The others draw what it sends and report hits their own hero lands. Each phone owns its own hero's HP. Anything with `net` set is moved by another phone. Check `this.hosting` before changing mobs, Kevin or the score (always true when alone).

**Host goes quiet for 2.5s:** the lowest user id left takes over from the last state it saw and raises `epoch`, so the old host follows when it comes back. A phone that is itself cut off never takes over.

**Positions are a share of the street** (0 to 1), never pixels: every screen's street is a different size.

**Message rate:** about 8 a second per phone. Ably's free plan allows 50 a second per room, so don't raise it much.

| Event | Payload |
|---|---|
| `field:start` | `{ fight, from, trip, nodeId, chaos, mobs?, idx? }` |
| `field:tick` | `{ fight, from, me, hits?, host? }`, `host` = `{ epoch, kills, live, kevin, mobs[] }` |
| `field:clear` | `{ fight, from, won }` |

### Not connected (still)
`socket.js` sends nothing. Its hidden spot calls are replaced by `spot:found` in `progress.js`.

### Auth flow
1. POST `/api/auth/register` or `/api/auth/login` → JWT
2. JWT stored in `localStorage` as `tp_token`
3. `GET /api/ably-token?room=CODE` → Worker verifies the JWT and signs an Ably token for that room only
4. Browser connects to Ably with that token, using the user id as its client id

---

## Kevin (bot)

- Seeded in D1 as a real user row (`id: 'kevin-bot'`)
- Never actually authenticates — server speaks for him directly
- Speaks from the Worker, published to the room's Ably channel: `kevinCron.js` every 2 minutes, `kevinReply.js` when mentioned
- Says a `vote` line about 2s after all players agree, and the trip starts right then. He has no real vote
- Kevin is **never marked as a bot** to clients — appears in presence list normally
- Lines in `worker/src/kevin.js`, contexts: idle / travel / vote / combat / arrive / death / rejoin
- First message in a room uses `rejoin` lines, fires 0–6 min after players join (50% per 2-min cron tick)
- After greeting, idle chatter at ~35% per tick

**Worker → Ably:** always use `worker/src/ably.js`. Ably refuses API-key requests that don't declare `clientType=server`, and the helper throws on any refusal so it shows in the Worker logs.

**LLM chat responses:** Chat goes browser → Ably and never touches the Worker, so when a message matches `/kevin/i` the sender's client (`src/lib/ably.js`) also calls `POST /api/kevin/mention`. `worker/src/kevinReply.js` waits 1–3s, pulls recent chat from Ably history (last 8 messages as context), and asks CF Workers AI (`@cf/google/gemma-4-26b-a4b-it`). If the AI errors or times out he says a canned `mention` line and the error is logged. One reply at a time per room. Cloudflare retires models regularly (llama-3.1-8b was retired May 2026), so check the model first if he only says canned lines. System prompt describes Kevin by character traits only — no Sunny reference (avoids mimicry). `[ai]` binding in `wrangler.toml`, no extra API key needed.

---

## Scenes — current status
All core scenes exist. Key ones:
- `Login.js` / `Lobby.js` / `Select.js` — auth + hero pick flow. Login tabs: "I have a game" / "New game". Register password placeholder: "create a password". Subtitle: "doing a game".
- `Map.js` — world map, travel, encounters, vote system, node visual states (glow/pulse/dim), scheme panel, party sprites (hero + kevin_static, both at 0.1 scale, solo = hero only). Pan and zoom: see Phones below
- `Field.js` — real-time trash mob phase. Opens with "GET READY!" → 5→4→3→2→1 countdown (~6s); player movement and Kevin AI blocked during it, mob spawner starts after. **Virtual joystick + attack button** (`src/lib/joystick.js`): desktop = hold+drag base to steer (right-click anywhere = attack); mobile = left thumb joystick, right thumb button. Physics cranked for chaos (low drag, high bounce, big knockback). Attack has frame-based hit window: first 75% of frames = active hit (mob.hp -2, 580px/s knockback); last 25% = recovery bump (mob.hp -0.25, velocity-proportional pushback); no attack = tiny velocity-based scratch. Desktop canvas events suppressed (no context menu, no text selection, no drag). Sprite-based mobs: walk→attack on proximity, death anim→vanish. Win/loss paintings full-screen on exit.
- `Battle.js` — turn-based boss fight. Party on the left, boss on the right: heroes use their `attack_right` sheets, bosses face left. Actions: **Attack, Ability, Guard, Dodge, Be a Dick** (5 buttons, 2×2 grid + Be a Dick: third row upright, a tall button beside the grid in landscape). Dodge sets `_dodge` flag — boss hit against that hero is skipped this round. Ability plays `id:ability` anim from `abilityFile`; each hero has a distinct ability sheet and a `line` field in heroes.json for the log. Boss moves weighted-random from `bosses.json`. HP bar under each party member. Hit feedback: white flash + recoil tween + floating damage number (red party / gold boss). Attack name flashes center-screen in gold on each boss move. "Be a Dick" drags Kevin forward with `kevin:drag` anim + tween sequence (struggle → drag → hold → slink back). `item:used` event from HUD routes items in mid-fight.
- `Dead.js` — party wipe. Tiered options: **Rejoin ($50)** full heal stay in place (if gold ≥ 50) + **Crawl to Paddy's** (cost scales with resources: free if gold ≥ 50, lose all gold if 0 < gold < 50, lose last item if gold = 0 + items, free floor if truly destitute) + **Bail** (full reset → Select). Crawl revives all party at 15% maxHp, sets currentNode to paddy.
- `HUD.js` — persistent top overlay, dumpster bag button + live gold display (`$N` right of icon, polls update()), never pauses

### Phones
- "Mobile" in CSS = `max-width: 600px` (portrait) and `max-height: 500px` (landscape). In JS, `isTouch()` from `viewport.js`.
- **Map** swaps the 960×540 canvas for one shaped like the screen (`useScreenCanvas`) and restores it when it stops. Login, Lobby and Select keep 960×540.
- **Field, Battle and Dead** use `followScreen(scene, layout)`: `layout(v)` runs at the start and on every rotation, so position things there, never with fixed 960×540 numbers in `create()`. Desktop always gets 960×540.
- **Character sizes in fights** come from the screen: `sprites.json` `scale` is the size on a 960×540 screen, multiplied to fit. A boss is also capped so all of it fits above the panel. Use `placeActor` / `resizeActor` from `actors.js`, not `setScale`, so the shadow and every animation stay matched.
- Map has two cameras: one for the map (pans, zooms) and one fixed for UI. New objects land on the UI camera unless wrapped in `_world()`. UI coordinates stay 960×540 with (480, 270) mid-screen; use `viewRect()` to hug a screen edge.
- **Nothing tappable may sit under the party strip.** Ask `partyStrip.area()` / `headroom()` / `sideroom()` what it covers. The map can be dragged clear of it, and location art moves below it (upright) or left of it (sideways).
- **Hint text** (`hintText` in Map.js) places itself: every frame `_placeHint` keeps it off locations, names, the party, buttons, the party strip and chat. Just call `setText`. A new button on the map has to be added to `_hintObstacles`.
- Drag to pan; pinch, `+`/`−` or mouse wheel to zoom. Tapping picks the nearest location, so party sprites never block it.
- **Dialogs** are full-screen HTML pages on touch devices (`openPhoneDialog` in `src/lib/phoneDialog.js`, `.pd-*` in `game.css`); desktop keeps the small canvas boxes. Any new pop-up needs both. Sizes are in em, so the one font-size on `.pd` scales everything. The shop and choice encounters are HTML everywhere and only get bigger on phones.
- **Hero picker** is a swipeable HTML overlay (`heroCarousel.js`), one hero per screen. Desktop keeps the grid.
- **Loading screen** is HTML in `index.html`, driven by `loadingScreen.js`, so it shows before Phaser loads.
- Phaser listens for touches on `window`. An HTML overlay must `stopPropagation` on touch/mouse events or taps also hit the canvas underneath.
- iPhone browsers don't let a site force landscape. Make both orientations work.

### LocationMap (src/lib/locationMap.js)
Spatial hotspot UI triggered when clicking current node. Shows top-down location background image with pulsing dots at positions defined in `map.json` (`hx`/`hy` normalized). Click dot → confirm modal. Each location's hotspots are fully data-driven.

### Hotspot actions
`install` → setup installation (confirm required)
`collect` → collect earnings + roll return event (no confirm, fires modal with result)
`shop` → opens shop sub-panel
`rest` → heals party for gold (confirm required)
`explore` → opens scheme panel → `onExplore` EventSystem evaluation ("Stir Things Up")
`discover` → fires `onDiscover` EventSystem event for this `hotspotId` — hidden hotspot, reveals on first tap, shows result modal
_(any other string)_ → fires `onAction` EventSystem event with `{ action, hotspotId, nodeId }` — fully config-driven, no code needed

Conditions: `hasInstallation` (shows collect instead of install), `locationCleared` (unlocks post-boss actions).
A hidden hotspot's `label` is the title of its result screen.
Hidden hotspots: `hidden: true` on a hotspot is **always invisible — no dot ever appears.** Tapping the zone fires the `onDiscover` event immediately. `once: true` events fire once then go silent; the zone stays invisible. Players share secret locations in chat. Discovery is word-of-mouth only. See CONTENT_GUIDE.md for full schema.

### Location atmosphere screens
`action: "atmosphere"` hotspot at every location. Tapping opens a full-screen overlay showing 3 generated frames of the location with ambient characters, crossfading every 2.8s. Same pattern as the shop's Artemis animation. Captions cycle every 6s.

**Files:**
- `src/lib/locationScreen.js` — reusable `LocationScreen` class (frames[], captions[], open/close, ESC/✕)
- `src/lib/paddysScreen.js`, `wildwoodScreen.js`, `alleyScreen.js`, `mallScreen.js`, `suburbsScreen.js`, `dairyScreen.js`, `bridgeScreen.js`, `apartmentScreen.js` — singleton exports, each with 3 frames + captions
- CSS: `.loc-screen`, `.loc-frame`, `.loc-frame-a/b`, `.loc-caption`, `.loc-close` in `public/game.css`
- Assets: `paddys_1/2/3.webp`, `wildwood_1/2/3.webp`, `alley_1/2/3.webp`, `mall_1/2/3.webp`, `suburbs_1/2/3.webp`, `dairy_1/2/3.webp`, `bridge_1/2/3.webp`, `apartment_1/2/3.webp` (896×1344 each). Where the location has `looks`, the scene shows the `frames` of its current background instead

Generated via Spiral GPT Image 2.5 Sunburst edit endpoint, using each location's existing `bg_*.webp` as a style reference. All people are random background characters — no named characters. Stationary or cyclical poses only (walking loops look glitchy at 3-frame). Frame 1 is the base; frames 2+3 use frame 1 as reference with subtle pose changes.

### Map data (`public/data/map.json`)
Exists. Nodes: `paddy`, `wildwood`, `alley`, `mall`, `suburbs`, `dairy`, `bridge` (secret). Each node has `hotspots` array (hx/hy normalized, action type). Edges have waypoints + encounterRate. See CONTENT_GUIDE.md for full hotspot schema.

---

## Map loop — intended feel

### Node visual states
- Current location: glows gold
- Reachable (connected) nodes: pulse to show clickable
- Other nodes: dimmed, not clickable yet

### Clicking current location (town)
→ Opens town panel: rest (heal), shop (buy items), "Hit the Road" button
→ Chat stays visible right
→ Close panel → connected nodes pulse again

### Clicking a reachable node
→ Vote cast — pip appears on that node
→ Other players see it, vote
→ Consensus (all players present, same node) → 2s later Kevin chimes in → travel (no scheme panel on travel anymore)
→ Tiny character sprites (hero + Kevin) move step-by-step along waypoints at 1100ms/step
→ Each step: roll encounter → if hit, Field scene → survive → resume
→ Arrive at destination → location panel opens

### Scheme panel (src/lib/schemePanel.js)
**Fires at explore time, NOT before travel.** When player hits "Stir Things Up" at a location: location panel closes → scheme panel → player picks angle → explore event resolves using active scheme.

15s countdown bar (green→yellow→red). First tag pre-selected — timer expiry uses that default. Cancel = close panel, stay at map. Hover a button to see description.

Five tags: `weird` `sneaky` `aggressive` `defensive` `selfish`

**Why moved from travel:** picking a scheme before you know what you'll find is backwards. Sunny formula: show up, see the situation, then decide your angle. Scheme at explore = motivated choice that colors what options appear in the encounter.

### Explore system (src/lib/locationMap.js, public/data/map.json) ✅ wired
`action: "explore"` hotspot ("Stir Things Up") at: Alley, Mall, Suburbs, Ocean Shore (`wildwood`), Under the Bridge (`bridge`), and the Dairy once it's beaten.

Click → location panel closes → scheme panel → `_resolveExplore(node, schemePicked)`:
1. `EventSystem.evaluate('onExplore')` collects every event that could happen here and `pickOutcome` (`src/systems/exploreMix.js`) picks **exactly one**.
2. If it has choices, the player picks one. Effects apply on their phone.
3. What it won or lost is saved to the room (`saveLoot` → `POST /api/inventory/action { action: 'loot', gold, items }`), and the dialog goes to everyone's chat (`chat.narrate`).
4. Healing, damage, buffs and skipped encounters reach everyone at the same location (`gang:effects`, `GANG_EFFECTS` in `EventSystem.js`). Ones that name a hero go to whoever plays them. Resting heals everyone there too.
5. Result page. If the outcome had an `encounter` or `trigger_boss` effect the button reads "it's on" and starts the fight, with everyone at the same location in it. An `encounter`'s `win` effects pay out afterwards, to the phone that started it.

**Chaos sets the mix.** Each event has a kind: `social`, `find`, `fight` or `boss` (`kind` field; default `social` with choices, `find` without). Odds by chaos level at the location, before the angle nudges them (aggressive ×1.6 on fights and bosses, sneaky and defensive ×0.6):

| Chaos | social | find | fight | mini boss |
|---|---|---|---|---|
| 0 | 5 | 4 | 1 | 0 |
| 1 | 4 | 3 | 3 | 1 |
| 2 | 2 | 2 | 4 | 3 |
| 3+ | 1 | 1 | 4 | 4 |

The last 3 events at a location don't repeat, the same kind twice running is less likely, and events written for the chosen angle count triple within their kind.

**Chaos ticks:** `tick_chaos` adds 1 at that location and tells the room (`place:update`). At 3 the next `onArrive` fires the location's boss. Beating that boss sets chaos back to 0 and the location to `cleared`, for everyone in the room, which opens the next one. Saved for the room (see Places).

**Mini bosses** have `mini: true` in `bosses.json`: normal shared boss fights that don't clear the location. Wayne and The Lawyer (Mall), Deacon's Mom (Suburbs), Margaret (Ocean Shore), Paladin's Uncle, The Landlord and The Rat King (Alley), The Bridge Doctor (Under the Bridge, `bridge`). An ordinary rat is a trash mob, never a mini boss. The Rat King is the exception: nine rats knotted together by their tails, with its own art.

### Location bosses
Each location has a boss who shows up after enough explore escalation:
| Location | Boss | Notes |
|---|---|---|
| The Alley | Rickety Cricket ✅ | desperate, keeps getting worse mid-fight |
| The Mall | Foxy ✅ | The Lawyer is a mini boss here |
| The Suburbs | The Snail ✅ | Mac's Mom is a mini boss here |
| Ocean Shore (`wildwood`) | Da' Maniac ✅ | wrestling energy, unpredictable. Fully wired. |
| The Dairy | Milk Brothers ✅ | fight starts on arrival until it's won |
| Under the Bridge (`bridge`) | The Snail ✅ | The Bridge Doctor is a mini boss here |
| Paladin & Baron's Apartment (`apartment`) | The Hallway Guy ✅ | gets up once, see Secret locations |

### The Snail (roaming chaos boss) ✅
`mob_snail`. Godling + Bard's cousin. Oblivious, damp, flicks drool. NOT a trash mob — chaos-triggered boss that appears at any location once chaos escalates enough. The location boss at the Suburbs and Under the Bridge (chaos ≥ 3), and also shows up at mall/alley/wildwood (chaos ≥ 4). `once: false` — she keeps coming back. Boss ID: `mob_snail`.

**Counter:** `salt` item ($8, Corner Store in Suburbs). Base effect: +5 attack. Conditional on `bossId: "mob_snail"` → 999 damage + Godling line. Uses `bossId` condition in ItemSystem (see below).

**Sprites:** static, attack (drool flick), walk-L, walk-R, dead. Scale 0.5, 320×320. Photo ref: `gail the snail.png`.

### Node types on arrival
- **Field node** (Alley, Mall, Suburbs): explore hotspot + travel options. Explore → scheme → encounter.
- **Town node** (Ocean Shore / `wildwood`): rest + shop + explore hotspot
- **Boss node** (The Dairy): boss fight starts on arrival until it's won (`_bossWaiting`), then it opens like any other location
- **Post-boss**: dot stays, location state flips to `cleared`/`controlled`

### Open design questions
1. ~~**Solo play**~~ — solved: solo skips vote, travels directly
2. ~~**Scheme phase**~~ — solved: fires at explore, not travel
3. **Town panel** — currently Phaser overlay via LocationMap ✓
4. ~~**Field nodes**~~ — solved: explore hotspot gives reason to stay

---

## Location states

Every location tracks state, in `gameState.js` and saved for the room (see Places).

```
undiscovered → active → cleared → controlled
```

| State | Meaning |
|---|---|
| `undiscovered` | Not yet visited |
| `active` | Normal — travel here, do stuff |
| `cleared` | Boss beaten / enough encounters done, new things unlock |
| `controlled` | Gang "runs" this place, passive effect each visit |

---

## Locations as evolving places

### Paddy's Pub (always `controlled`, home base)
- Bar mini-game earns gold while waiting for Kevin / other players
- Scheme: "Open for Business" — Charlie Work bonus, discounts
- **Hidden hotspot: Baron's Office** (`paddys_back_office`, hx:0.08 hy:0.22) — once-only find, $35 in seat cushion. Never shows as dot.
- **Hidden hotspot: basement** (`paddys_basement`, hx:0.32 hy:0.92) — small find (gold/item/nothing), once per visit for whoever is there together (`oncePerVisit`). Also a **reactive payload target** — alley cleared, Milk Brothers defeated, and Da' Maniac defeated all load surprises here via `reactTo` events. Players who know the spot keep checking; others miss it entirely.

### The Alley (field → cleared)
- Clear enough encounters: "The Gang Owns This Block"
- Cricket might be here. He's always here.

### The Suburbs (field → cleared)
- After clearing: Mac's mom lives here. Special Mac event unlocks.

### Ocean Shore / Wildwood (`wildwood`, town, recurring)
- "Wildwood" is the old internal name — id is `wildwood`, display name is "Ocean Shore"
- Shop: rum_ham, spray_tan, blowout, sunscreen_tequila
- Hidden hotspot: drop tower (Dee's braid — `once: true` find)
- Explore pool: aggressive (rum ham/Frank dunked), weird (Charlie eats ocean thing), sneaky (Dee distracts/shoplifts), defensive (beach day full heal), selfish (Dennis buff), McPoyle sighting, seagull swarm, Waitress night encounter, kidnapping (boardwalk drug robbery), guidos (Frank+Mac at sea)
- Chaos builds from: aggressive bad outcome, McPoyle sighting, seagull swarm, kidnapping
- Da' Maniac fires at chaos ≥ 3 (`onArrive`, `locationState: active`) → `trigger_boss: "da_maniac"`
- Beach dogs as location-specific mob pool (3× weight vs maureen + rat fillers)
- S7E02 "The Gang Goes to the Jersey Shore" episode reference throughout

### The Mall (field → cleared)
- After clearing: Therapist's office unlocks. "The Gang Gets Analyzed."

### The Dairy (boss → cleared → controlled)
- Frank immediately claims ownership. "This is mine now."
- New name: "Frank's Dairy"
- Shop unlocks: Milk Jar (big heal), Cream Brick (weapon), Lactose Potion (weird speed buff)
- Setting up Baron's Dairy makes it `controlled`. Earns $40 a trip, shown on arrival with anything that went wrong (`showArrival`)
- Event: "The Gang Runs the Dairy" — brief management chaos
- Kevin found the cows and won't stop talking about them

---

## Scheme outcomes (non-combat)

Scheme tags picked at explore time (not travel) → resolve on that explore. No separate success roll — tag + location state = event.

| Location | Scheme tags | Outcome |
|---|---|---|
| Alley | weird | Charlie finds "something in the walls" — random item, amazing or terrible |
| Alley | sneaky | Gang "owns this block" for one trip — skip next encounter |
| Mall | sneaky | Shoplifting run — 2 random shop items, no gold cost |
| Mall | aggressive | Fight the food court — extra gold, lose some HP |
| Mall | defensive | "The Gang Gets Analyzed" — each character gets stat buff based on their damage type |
| Suburbs | defensive | "Normal Life" — full party heal, encounter rate 0 for next trip, crushing ennui |
| Suburbs | selfish | Dennis's childhood home — Dennis gets massive attack buff, everyone else gets nothing |
| Ocean Shore | aggressive | Frank challenges someone. 50/50: rum ham found (big heal) OR Frank gets dunked |
| Ocean Shore | weird | Charlie tries to eat something from the ocean. Random effect. |
| Dairy (with Baron's Dairy set up) | selfish | "Baron's Expansion Plan" — pay 100 gold, passive income doubles, once |
| Dairy (cleared) | weird | Kevin adopts a cow, see Kevin's Cow |

---

## Kevin's Cow

Kevin can adopt a cow at the beaten Dairy (Stir Things Up, `weird` angle: `kevin_adopts_cow`). She's called Sandy. Please don't tell Sandy.

- **Shared and saved** as `open:cow#n` / `shut:cow#n`, like anything set in motion with `open_up`. Ask `GS.hasCow()` and `GS.kevinLeft()`, never `partyEffects`.
- **Street fights:** she wanders, can be shoved, can't fight, and only mobs can hurt her (`COW_HP` in `Field.js`). Kevin goes for whatever gets near her. The host moves her, same as Kevin. She waits outside boss fights.
- **If she dies:** Kevin finishes the fight, then goes home (`open:kevin_home#n`): no map sprite, not in street fights. He's back with a note in chat at the next arrival (`arriveAt`), or right away if a boss fight starts, because boss fights need him.
- **While she's around:** `cow_milk` sometimes gives a Milk Jar on arrival. `dairy_cow_stays` lets her go for good, and he can adopt again.
- **Art:** `cow_*.png`, made with Spiral GPT Image 2.5 Sunburst. 320×320, scale 0.32: static, walk-L, walk-R (redrawn, not mirrored), dead. Five teats on purpose.

---

## The Green Man suit

`green_man_suit` (Mall shop, $40, or a random find). PUT ON / TAKE OFF in the bag, any time except in a fight. Whoever wears it is the same Green Man (`green_man` in `sprites.json`), whichever hero they play: map, party strip, street fights and boss fights. All of it goes through `src/lib/outfit.js`.

- **Their moves are his too:** his sheets, and his ability (`ability` on the suit in `items.json`). HP and attack stay their hero's.
- **They're all called `greenman`**, however many there are: chat, party strip, fights, and lines their hero says. For players use `presence.name(data)`, for heroes `calledNow`. Fixed text in the JSON files still says the hero's name.
- **Drawing a hero anywhere new:** ask `myLook` / `friendLook` which art to use. `memberId` (Field) and `id` (Battle) still say who they are, `artId` and `look` say what to draw.
- Saved per user and room on the device, shared as `outfit` in presence. The suit stays in the bag, one person per suit. If the last one is sold or dropped, it comes off.
- **Art:** `art/green_man-*.png`, Spiral GPT Image 2.5 Sunburst, all sheets drawn from the standing picture. Attack and dead frames are 336 wide.
- Putting it on at a location counts as using it there. Taking it off doesn't.

---

## Async / management layer (Farmville-style)

Locations that reach `controlled` state can have **ongoing things you set and check back on**. Not real-time — resolve on next visit.

Examples:
- Frank's Dairy passive income: accrues gold between sessions, shown on arrival ("The dairy made $240 while you were gone.")
- Paddy's bar mini-game: start a "shift" (costs Charlie), collect earnings next visit
- GTL at Ocean Shore: pay for training → stat buff activates next session, not instant
- Alley racket: set up a scheme, return to collect the take

**Design principle:** these are "set and forget" — you trigger them, leave, come back later. Reward checking in. Gate bigger rewards behind longer waits (real time or in-game travel time). Keep it light — this isn't the main loop, just texture.

---

## Items vs gold — design rule

**Use `item_grant` when:** the gang physically grabbed or found something — stripped copper from walls, looted a kiosk display, grabbed food running out of a brawl, found something in a box. Items add texture: carry them, decide where to sell, discover conditional uses.

**Use `gold_gain` when:** actual cash explicitly changes hands — paid to leave (nuisance settlement), sold something, found a wallet, passive income from an installation, blackmail, explicit financial transaction.

**Red flag:** `gold_gain` with no narrative explanation of where the cash came from (e.g. "fought someone, got $65"). Convert these to items. The question to ask: *what did they physically walk away with?*

**Examples:**
- Fought the food court → `food_court_haul` (grabbed stuff running out), not gold
- Karate'd the kiosk guy → `hand_lotion` (grabbed the display), not gold
- Stripped a house's pipes → `scrap_copper`, not gold
- HOA guy paid them to leave → `gold_gain` (he literally handed them money)
- Baron sold stuff at a garage sale → `gold_gain` (cash transaction)

---

## Implementation shape (map/event system)

### File layout

```
public/data/
  map.json              — nodes, edges, waypoints, encounterRates
  events.json           — all events: conditions + effects, data only
  installations.json    — what you can set up at controlled locations

src/
  systems/
    EventSystem.js      — condition matching, effect dispatch (the hub)
    EventBus.js         — reactive push layer: emit signals, reactTo in events.json
    LocationSystem.js   — state transitions, what's unlocked here
    InstallationSystem.js — tick income, roll complications, collect
    SchemeSystem.js     — tag accumulation, resolveAt tracking
    ItemSystem.js       — resolveItemUse: conditionalUse[] + itemUsed signal
```

### EventBus signals

Emitted automatically — handlers registered via `reactTo` in events.json.

| Signal | Context | Emitted from |
|---|---|---|
| `locationCleared` | `{ nodeId }` | LocationSystem.checkTransition |
| `locationControlled` | `{ nodeId }` | LocationSystem.checkTransition |
| `chaosTick` | `{ nodeId, level }` | EventSystem EFFECTS.tick_chaos |
| `bossDefeated` | `{ bossId, nodeId }` | Battle.finish |
| `itemUsed` | `{ itemId, nodeId, useContext, bossId? }` | ItemSystem.resolveItemUse |

### Items that set things off

`itemUsed` is the one signal whose reactions players see. Content is all in `events.json`; how to write it is in CONTENT_GUIDE.md "Using items in places".

- Flow: bag `_use` → `resolveItemUse` emits `itemUsed` → `emit` runs the matching `reactTo` events and returns what there is to show → `Map.itemReacted` → `LocationMap.play`, which also shows "Stir Things Up" and custom hotspots.
- `useContext` is `map` only at a location with nothing else going on (`Map.atPlace()`), otherwise `road` or `battle`. An `itemUsed` event without a `useContext` condition means `map`.
- Items that aren't `consumable` get a USE button at locations. They only trigger reactions, never their own effects, or The Mop would be free healing.
- When a place reacts to an item, its catch is skipped, same as a `conditionalUse`.
- `open_up` + the `opened` condition: something the party set in motion. It's stored as once-only event names, `open:ID#n` and `shut:ID#n` (`gameState.js`, "Opened up"), so it's saved in `room_events` and shared with `spot:found` without its own table or message.
- Use `tellRoom(id)` from `progress.js` for anything that happened once and counts for everyone.

### gameState shape

```js
{
  currentNode: 'alley',
  gameTick: 156,              // increments each waypoint step during travel
  locationStates: {
    paddys:  'controlled',
    alley:   'active',
    dairy:   'cleared',
    mall:    'undiscovered',
  },
  installations: {
    dairy: {
      type: 'frank_dairy',
      startedAt: 98,
      level: 2,
      complications: ['milk_went_bad']  // resolved on next visit via EventSystem
    }
  },
  activeScheme: { tags: ['weird', 'selfish'], resolveAt: 'dairy' },
  partyEffects: [
    { type: 'stat_buff', target: 'dennis', stat: 'attack', amount: 20, expires: 'next_combat' },
    { type: 'temp_member', id: 'cow', guardianId: 'kevin', hp: 1 }
  ],
  triggeredEvents: ['kevin_adopts_cow']  // once-only events never re-fire
}
```

### events.json shape

```json
[
  {
    "id": "kevin_adopts_cow",
    "trigger": "onArrive",
    "once": true,
    "conditions": { "nodeId": "dairy", "locationState": "cleared", "schemeTag": "weird" },
    "effects": [
      { "type": "add_party_member", "memberId": "cow" },
      { "type": "dialog", "speaker": "kevin", "text": "I named her Waitress." }
    ]
  },
  {
    "id": "dairy_milk_went_bad",
    "trigger": "onArrive",
    "conditions": { "nodeId": "dairy", "complication": "milk_went_bad" },
    "effects": [
      { "type": "clear_complication", "installation": "dairy", "id": "milk_went_bad" },
      { "type": "gold_loss", "amount": 150 },
      { "type": "dialog", "speaker": "baron", "text": "It was fine when I left." }
    ]
  }
]
```

### EventSystem.js (the hub)

```js
function evaluate(gameState, trigger, context) {
  const candidates = events.filter(e => e.trigger === trigger)
  for (const event of candidates) {
    if (matches(event.conditions, gameState, context)) {
      if (event.once && gameState.triggeredEvents.includes(event.id)) continue
      apply(event.effects, gameState)
      if (event.once) gameState.triggeredEvents.push(event.id)
    }
  }
}

// Add new effect types here — one entry per type, nothing else changes
const EFFECTS = {
  gold_loss:          (state, fx) => state.gold -= fx.amount,
  add_party_member:   (state, fx) => state.partyEffects.push({ type: 'temp_member', id: fx.memberId }),
  dialog:             (state, fx) => queueDialog(fx.speaker, fx.text),
  stat_buff:          (state, fx) => state.partyEffects.push({ ...fx, type: 'stat_buff' }),
  clear_complication: (state, fx) => removeComplication(state, fx.installation, fx.id),
}
```

### InstallationSystem.js — ticks on each travel step

```js
function tick(gameState) {
  for (const [nodeId, install] of Object.entries(gameState.installations)) {
    const def = getInstallationDef(install.type)
    const ticks = gameState.gameTick - install.startedAt
    install.pendingGold = ticks * def.incomePerTick * (install.level || 1)
    for (const comp of def.complications) {
      if (Math.random() < comp.chancePerTick && !install.complications.includes(comp.id)) {
        install.complications.push(comp.id)  // fires event on next visit
      }
    }
  }
}
```

### Extension cost

| Addition | Work |
|---|---|
| New event (scheme outcome, complication, NPC encounter) | Add row to `events.json` |
| New installation | Add row to `installations.json` |
| New location | Add node to `map.json` |
| New effect type (e.g. `spawn_npc`) | One handler in `EFFECTS` map |
| New trigger type (e.g. `onDeath`) | One `EventSystem.evaluate()` call at that moment |

## Secret locations

Not on the map until something reveals them. Set `secret: true` on the node in `map.json`, and add it to `locationStates` in `gameState.js` as `undiscovered`.

- The `reveal_location` effect puts it on the map for everyone in the room (`place:update` with `revealed`). A vote for it or arriving there reveals it too, for anyone who joined later.
- The `undiscovered: "<nodeId>"` condition is true while it's still secret, so the lead-in stops coming up once it has worked.
- Saved for the room with the other location states, so it stays found.

| Location | How it opens | What's there |
|---|---|---|
| Under the Bridge (`bridge`) | Stir Things Up in the Alley → Bridge Phil (`alley_bridge_phil`) → follow him home | $5 rest, its own explore events, The Snail at chaos 3 |
| Paladin & Baron's Apartment (`apartment`) | Beat The Landlord: he drops the key (`landlord_drops_the_key`) | The hallway, the walk to the bathroom (`action: "bathroom"`), the pull-out bed (`action: "sleep"`), its own explore events, The Hallway Guy at chaos 3 |

`bg_bridge` and `bg_battle_bridge` have their own art (`bg_bridge.webp` 896×1344 portrait, `bg_battle_bridge.webp` 1792×1024 landscape). Generated via Spiral GPT Image 2.5 Sunburst edit endpoint using `bg_alley.webp` and `bg_battle_alley.webp` as style references.

**The Hallway Guy** (`hallway_guy`) is the dead man with the OUT OF ORDER sign in the hallway pictures. He gets up once. Beating him sets `hallway_guy_sat_down`: his sign reads BACK IN 5 MIN (`bg_apartment_rest`, `bg_apartment_foxy_rest`), the walk to the bathroom is free (`apartment_bathroom_friend`), and on the next visit he hands over `out_of_order_sign`, which works in boss fights only (`battleOnly`).

The apartment's hallway pictures (`apartment_1..3`) are Spiral edits of one image. Only the hallway strip (top 316px of 1344) changes, the room is copied from picture 1 so it stays still. `apartment_foxy_1..3` are the same with the last frame of Foxy's death sheet on the floor.

### Backgrounds that change (`src/lib/backgrounds.js`)

`looks` on a node in `map.json` lists other backgrounds and when to use them. `when` takes the same conditions as events, the first match wins, otherwise it's `bg_<id>`:

```json
"looks": [{ "when": { "happened": ["foxy_heart_attack", "foxy_body_situation"] }, "bg": "bg_apartment_foxy" }]
```

- `bg` is a `sprites.json` entry with `file` and usually `frames`, same size and layout as the usual one.
- Always ask `backgroundOf(node)`, never build `'bg_' + id` yourself.
- What triggers it: any once-only event (`happened`), or `open_up` / `close_up` with `during` for something that can switch back. Both are saved for the room and reach friends straight away, also while they're looking at the place.
- The full-screen atmosphere scene follows it too.
- `battleBg` on a node: boss fights there use this background, whoever the boss is.

**Foxy's body:** beating her sets `foxy_heart_attack`, then she's on Paddy's pool table (`foxy_body_situation`), then in the apartment hallway. She doesn't come back to the Mall.

**Not built:** locations added by the server while the game runs (seasonal, streamer events).

### LLM content generation

Data-driven schema means an LLM can generate new content without touching code.

**Flow:** Haiku (or Cloudflare Workers AI) receives:
- Existing `events.json` rows as few-shot examples
- Current game state (location, party, what just happened)
- Instruction: generate a new event for [trigger/location/scheme]

Output = valid event JSON row. Validate before inserting:
- Required fields present (`id`, `trigger`, `conditions`, `effects`)
- All `effect.type` values exist in `EFFECTS` handler map
- No duplicate `id`

Bad output = reject, not crash. Same upgrade path as Kevin's dialogue — hardcoded content as fallback, generated content layered on top. Build static JSON first, add generation once schema is stable.

---

## Deploy

Both halves deploy themselves when a change is merged to `main`. Cloudflare does it through its GitHub connection, so there are no deploy keys or workflow files in this repo. Each deploy shows as a check on the commit in GitHub.

**Frontend (Cloudflare Pages, `technopacalypse-app`):** build command `npm run build`, output `dist`. By hand:
```bash
npm run build
npx wrangler pages deploy dist --project-name=technopacalypse-app
```

**Backend (Cloudflare Workers, `technopacalypse`):** Workers Builds, set in the Cloudflare dashboard → Workers & Pages → `technopacalypse` → Settings → Builds. By hand: `cd worker && npx wrangler deploy`

| Setting | Value |
|---|---|
| Production branch | `main` |
| Root directory | `worker` |
| Build command | empty |
| Deploy command | `npx wrangler deploy` |
| Builds for other branches | should be off (they would use the live database). On 2026-12-31 they still ran, and failed, on pull requests #31 and #32; the builds on `main` passed |

- Leave the build command empty. `npm run build` is the site's command; the Worker has no build script, so setting it fails every deploy (this happened on the first try).
- A green check means the build finished. To confirm it's live, look for the active version under the Worker's Deployments tab.
- `name` in `worker/wrangler.toml` must stay `technopacalypse`, or the build fails.
- Deploys keep the Worker's secrets (`JWT_SECRET`, `ABLY_KEY`).
- Deploys do not touch the database. Run changes to `worker/schema.sql` by hand before merging code that needs them.

**Frontend env vars:** `VITE_POSTHOG_KEY` must be set as a Pages secret. By hand:
```bash
npx wrangler pages secret put VITE_POSTHOG_KEY --project-name=technopacalypse-app
```
Also set it in `.env` locally. The key is the public `phc_...` project API key from PostHog → Project Settings.

---

## Admin: password reset

No self-serve password reset exists. Use D1 directly via wrangler.

**Option 1 — delete user (they re-register, lose progress):**
```bash
npx wrangler d1 execute technopacalypse --command "DELETE FROM users WHERE username = 'theusername'"
```

**Option 2 — set a known temporary password:**
Passwords use PBKDF2 (Web Crypto). Can't generate a hash from the command line without running the Worker's own code. Easiest workaround: delete + re-register (Option 1), or temporarily deploy a one-off admin endpoint to hash + set a password, then remove it.

**Look up a user:**
```bash
npx wrangler d1 execute technopacalypse --command "SELECT id, username, created_at FROM users WHERE username = 'theusername'"
```

**List all users:**
```bash
npx wrangler d1 execute technopacalypse --command "SELECT username, created_at FROM users ORDER BY created_at DESC LIMIT 20"
```

For production D1 (not local), add `--remote` to any of the above commands.

---

## Worker setup (first time)

```bash
cd worker
npx wrangler d1 create technopacalypse          # copy the database_id into wrangler.toml
npx wrangler d1 execute technopacalypse --file=../schema.sql  # run schema + Kevin seed
npx wrangler secret put JWT_SECRET              # set a strong random secret
npx wrangler dev                                # local dev on :8787
```

Frontend dev (separate terminal):
```bash
# from project root
npm run dev    # Vite on :5173, proxies /api and /ws to :8787
```

---

## Asset generation

**Tool:** RetroDiffusion MCP (pixel art specialist — use this for sprites)
**OpenArt MCP:** available but use for non-sprite assets only (backgrounds, UI, etc.)

**Rules — always follow before generating anything:**
1. State the tool, model, prompt, and any cost/credit impact
2. Wait for explicit user confirmation before submitting
3. Show expected output format (spritesheet dimensions, frame layout) upfront
4. Keep prompts consistent with game tone: dark pixel art, gritty urban fantasy, absurdist Sunny energy
5. RetroDiffusion is finicky and credits are limited — one shot at a time, confirm result before next

**Spiral MCP (GPT Image 2.5 Sunburst):** primary tool for all hero/named-character sprites. ~$0.04–0.07/image. Use edit endpoint (`gpt-image-2.5-sunburst/edit`, provider: `openai`) with uploaded reference image for continuity across sheets. Text-to-image endpoint (`gpt-image-2.5-sunburst`) for characters with no photo ref. Static at `1024x1024`, sheets at `1280x640`. All 7 heroes done with photo refs (frank.png used for both Baron and Furlord, badluckbrian.png for Kevin). Tools: `mcp__spiral__discover`, `mcp__spiral__run`, `mcp__spiral__upload_file`, `mcp__spiral__inspect`, `mcp__spiral__get_run`.

### Battle background generation (boss fight stages)

**Tool:** Spiral / GPT Image 2.5 Sunburst text-to-image (no reference image needed)
**Size:** `1792x1024` (closest to 960×540 game aspect ratio)
**Quality:** `high`
**Cost:** ~$0.047/image
**Naming:** `bg_battle_<location>.png` → add entry to sprites.json + set `bgId` on boss in bosses.json

**Key perspective rule:** Near-vertical top-down camera. Floor occupies 90% of frame. Back wall/set dressing compressed into a razor-thin strip at the very top 10%. This prevents sprites overlapping background props and matches classic JRPG battle stage perspective.

**Prompt template:**
```
[Subject]: [Location] battle stage. The camera looks almost straight down at the ground. The floor is everything — [floor surface, stains, debris details]. At the absolute top edge of the image, a razor-thin strip: [backdrop wall elements, props, lighting source]. Nothing else. Just floor, floor, floor, with one thin backdrop strip pinned to the very top.
[Action]: Static environment, no characters, no people.
[Environment]: Near-vertical top-down camera. Floor is 90% of the image. The backdrop is squashed flat across the top 10% — highly foreshortened. Extreme JRPG overhead battle perspective.
[Cinematography]: Wide landscape frame, near-overhead camera angle. Extreme foreshortening on all vertical surfaces. Floor plane dominates entirely.
[Lighting/Style]: 16-bit SNES RPG pixel art. [palette and light source]. Deep shadows at edges.
[Technical]: Masterpiece pixel art background, crisp pixel clusters, no anti-aliasing, no characters. 90% unobstructed floor.
```

**Existing battle backgrounds:**
| File | Location | Used by |
|---|---|---|
| `bg_battle_alley.png` | Dark alley, cracked concrete, dumpsters, RATS graffiti | Cricket |
| `bg_battle_mall.png` | Dead mall, checkered linoleum, shuttered gate, flickering fluorescent | Foxy, Lawyer |
| `bg_battle_suburbs.png` | Suburban living room, stained carpet, TV static glow, wood paneling | Mac's Mom, Snail |
| `bg_battle_wildwood.png` | Boardwalk at night, wooden planks, carnival string lights, ocean railing | Da' Maniac |
| `bg_battle_paddy.png` | Paddy's Pub, sticky hardwood, bar shelf bottles, green neon | Artemis |
| `bg_battle_dairy.png` | Industrial dairy, wet concrete, drain grates, milk puddles, vats | Milk Brothers |
| `bg_battle_apartment.png` | Tenement hallway, cracked tile, stained runner carpet, apartment doors, bare bulb | Every boss fight in the apartment (`battleBg`) |
| `bg_battle_bridge.png` | Under-bridge cracked wet concrete, oily puddles, broken bottles, drain grate, chalk markings | Bridge Doctor |

---

## IP rule — parody, not reproduction

**All user-facing text must use game character names, not Sunny character names.** The tone, humor, and situations are inspired by the show (parody), but we never directly use the IP names in labels, dialog, item names, or UI copy.

| Sunny name | Game name | Notes |
|---|---|---|
| Charlie | Paladin | — |
| Mac | Deacon | — |
| Dee | Bard | — |
| Dennis | Godling | — |
| Frank | Baron | — |
| Rickety Cricket | Rickety (boss) / The Cleric | "Rickety" alone is fine; "Rickety Cricket" is not |
| The Waitress | Sandy | Side character in Wildwood events |
| Bonnie | Millicent | Paladin's mom |
| Uncle Jack | Paladin's Uncle | Alley mini boss. The joke is his hands and his lawyering, nothing else |
| Z | The Bridge Doctor | Mini boss under the bridge. Baron's friend: calm, kind, not a doctor. No drug, crime or dog-harm jokes |
| Hwang | The Landlord | Alley mini boss. Paladin and Baron's landlord: rent, the broken heat, snake sandwiches. No jokes about his name or accent |
| Da' Maniac | The Mauler | Boss at Ocean Shore |
| Poppins (the dog) | Scraps | — |
| Invigaron | Powervitol | The Mauler's MLM product |

**Products renamed:**
- Wolf Cola → Pack Cola
- Fight Milk → Crow Milk
- McPoyle Milk → Robe Milk
- Kitten Mittens → Cat Mittens
- Bonnie's Casserole → Millicent's Casserole
- Dee's Braid → Bird Braid

**What is fine:** the situations, the humor, the energy, the locations (Paddy's Pub is fine — it's the gang's bar in-world). Character game names can reference show traits (Deacon is religious and does karate, Paladin finds things in walls, etc.). The parody is in the scenarios, not the names.

**What is not fine:** any user-visible label, item name, dialog line, or UI string that uses a Sunny character name instead of the game equivalent.

---

## Always Sunny lens

Apply throughout UI copy, ability names, item names, NPC dialogue, death screens, Kevin lines, loading text, etc. **Always use game names, not Sunny names** (see IP rule above).

- Kevin (`kevin`) = the Waitress (clueless, earnest, chronically unlucky)
- Paladin (`paladin`) = Charlie (Trash Paladin — unhinged, surprisingly competent, does Charlie Work)
- Deacon (`deacon`) = Mac (Karate Deacon — religious, convinced he's a badass)
- Bard (`bard`) = Dee (Bird Bard — trying hard, underestimated, considers herself talented)
- Godling (`godling`) = Dennis (the Golden God — vain, self-obsessed, the best at everything)
- Baron (`baron`) = Frank (Feral Aristocrat — self-interested, always eating something)
- Furlord (`furlord`) = Frank-adjacent / wildcard (Frank energy, different form)
- Cleric (`cleric`) = Cricket (Street Priest — derelict, haunted, religious-adjacent)
- Milk Brothers (`milk`) = the main antagonists of the episode
- Death screen: "You've been curdled." / "You got Milk'd."
- Loading: "Doing a bit."
- Reconnecting: "Getting the gang back together."

---

## Character descriptions (canonical, for art generation)

Used verbatim in RetroDiffusion / OpenArt prompts. Keep these precise.

| ID | Name | Description |
|---|---|---|
| `paladin` | Sewer Paladin | filthy little paladin, army jacket under trash can lid armor, spiked plank as a sword, matted hair, rat on his shoulder, proud idiot expression |
| `deacon` | Karate Deacon | overconfident karate priest, sleeveless gi with clerical collar, black belt tied wrong, giant wooden cross as nunchucks, slicked back hair, flexing |
| `godling` | Golden Godling | vain warlock prince, crooked gold crown, silk shirt open to the navel, hand mirror as a magic focus, perfect hair, dead predatory smile |
| `bard` | Featherless Bard | gangly bird-like bard, patchy feathered cloak, long neck, microphone staff, back brace over medieval dress, desperate showbiz grin |
| `baron` | Gutter Baron | short feral old aristocrat, stained tuxedo, wild side hair, crooked glasses, ham as a mace, pockets full of eggs, delighted expression |
| `cleric` | Street Cleric | ruined street priest, torn cassock, eyepatch, neck brace, bandaged hands, half burned, stray dog at his feet, weak hopeful smile |
| `furlord` | The Furlord | short old goblin man, enormous closed floor-length BLACK fur coat, blue eyeshadow to the eyebrows, smeared red lipstick, heavy blush, bare ankles, regal and unashamed |
| `kevin` | Kevin | average young man, default starter RPG armor slightly too big, oversized tilted helmet (one size too large, slides over brow), gaming headset worn OVER the helmet with mic boom in front of face, wooden sword at hip, guileless happy expression — genuinely happy to be included, has no idea what he's gotten into. Face: Bad Luck Brian likeness. |
| `mob_wayne` | Wayne | stocky 30-something Philly man in a beat-up manual wheelchair, 76ers t-shirt under open zip hoodie, cargo shorts, beat-up New Balances, Cinnabon box wedged under right arm, Wawa coffee in cup holder. Sharp narrowed eyes, strong jaw, 3-day stubble, slightly receding hairline. Flushed with righteous indignation. Attack: Guilt Laser — points finger left, fingertip glows yellow-white, fires, recoils. Death: The Cinnabon Sacrifice — lunges for falling Cinnabon, misses, slumps. Episode ref: "Charlie Gets Crippled" S2E01 — the actual disabled guy at the mall who calls out Mac and Dennis for faking. |
| `mob_lawyer` | The Lawyer | tall lean mid-40s man, rich medium-brown hair side-parted, prominent square chin, angular face, smug predatory smile. Dark charcoal fitted suit, white dress shirt, purple-grey diagonal striped tie. Slim leather briefcase in one hand. Posture: upright and arrogant, slightly tilted back — a man who has never lost a case. Attack: The Deposition — produces legal pad, writes furiously leaning left, tears page off, hurls it as paper shuriken. Death: Bird Law — giant origami crane of legal documents dive-bombs him, pins him to floor. Crane perches on chest. Bird law wins. |
| `paladins_uncle` | Paladin's Uncle | small nervous man in his 50s, thinning brown hair, thick mustache, cheap ill-fitting tan suit, brown tie. Wears GIANT obviously fake pinkish rubber hands over his own, each as big as his torso, visible cuffs at the wrists, and is extremely proud of them. Attack: Big Hands, winds up and slaps left with one giant hand, it wobbles. Death: both rubber hands fly off, he sees his normal small hands, hides them, and collapses into a ball on the ground, hands lying either side. |
| `bridge_doctor` | The Bridge Doctor | tall, broad-shouldered Black man in his 40s, short beard, warm relaxed confident smile. Knit beanie, worn olive work jacket over a grey hoodie, very worn-out patched jean shorts, work boots. Oven mitt on one hand like a surgical glove, small Allen wrench in the other, headlamp worn as a doctor's head mirror. Attack: The Allen Wrench, calmly pulls on the oven mitt, checks an imaginary chart, jabs left with the wrench. Death: sits down, takes off the mitt, gives a friendly wave, lies back and naps with the beanie over his eyes. |
| `landlord` | The Landlord | short, stooped, stubborn South Asian man in his 70s, white hair, large glasses, brown cardigan over a buttoned shirt, slacks, slippers. Enormous ring of keys in one hand, battered rent book under the other arm, wrapped sandwich in the cardigan pocket with a snake's tail sticking out. Attack: Rent Is Due, swings the key ring left. Death: singed banknotes flutter down, he drops everything to catch them and ends up sitting on the ground, happily counting. |
| `hallway_guy` | The Hallway Guy | bald man with ashen skin and sunken cheeks, one eye wide open and the other half shut, slack mouth, mildly apologetic. Rumpled dirty brown suit, white shirt, crooked red tie, scuffed shoes, cardboard OUT OF ORDER sign on a string around his neck, three flies. Everyone assumed he was dead, including him. Attack: Dead Weight, tips over like a plank and belly flops left, waves sorry. Death: checks his watch, sits down, straightens his sign, closes his eyes smiling. |
| `rat_king` | The Rat King | a real rat king: nine mangy sewer rats in one heaped, wriggling mass, joined by their long tails in one huge filthy knot in the middle, each facing a different way with its own expression, moving as a single creature. The biggest rat sits on top wearing a tiny crown of bent bottle caps. Attack: The Big Roll, the mass heaves up and lunges left, all mouths biting. Death: the knot comes undone and the rats run off in every direction, leaving the bottle cap crown on the ground. |

---

## Trash mobs — design backlog

Grouped by location. Not yet implemented — sprites needed.

### The Alley
- **Dumpster Rat** — Charlie's friends gone feral. Swarms. Individually weak, terrifying in groups.
- **Crackhead** — erratic movement, unpredictable lunge, occasionally trips over nothing
- **Underage Drinker** — stolen from Paddy's tab, stumbling, hits surprisingly hard
- **Health Inspector** — clipboard as a weapon, wins by paperwork, nightmarish for the Baron
- **Jabroni** — no special abilities, just vibes, somehow keeps getting back up

### The Mall
- **Wayne** ✅ — real wheelchair user from "Charlie Gets Crippled" S2E01. Mini-boss. Full sprite set built. Guilt Laser attack, Cinnabon Sacrifice death.
- **The Lawyer** ✅ — roaming mini-boss. Full sprite set built. Deposition attack, Bird Law death (origami crane). Wins by litigation, drains gold every turn.
- **Kiosk Guy** — can't be ignored, slows party with hand lotion samples, won't stop talking
- **Mall Cop on Segway** — can't turn left, devastating if you're directly in front of him
- **Karen** — demands to speak to your manager, stuns the whole party
- **Shoplifter** — fast, cowardly, bites
- **Food Court Worker (Day 6)** — completely dead inside, somehow that makes them dangerous

### The Suburbs
- **HOA Board Member** — passive aggressive aura, drains gold over time
- **Neighborhood Watch Guy** — calls for backup every few seconds
- **Mac's Mom** — barely moves, smoking, shrugs off everything, somehow wins
- **Feral Golden Retriever** — just a dog, undefeatable, nobody wants to fight it

### Wildwood / Ocean Shore
- **Guido** — GTL-buffed, high speed, weak to insults about his hair
- **Drunk Beachgoer** — extremely high HP, feels no pain, holding a rum ham
- **McPoyle Brother** — throws milk, travels in pairs, unsettling eye contact
- **Aggressive Seagull (swarm)** — individually 1 HP, there are forty of them

### The Dairy
- **Security Cow** — Kevin refuses to fight it
- **Health Department Inspector** — worse than the alley one, has jurisdiction
- **Disgruntled Dairy Worker** — knows exactly where everything valuable is, steals from the bag
- **McPoyle Cousin** — feral, milk-based abilities, somehow there's always more of them

### Anywhere / Roaming
- **The Snail** ✅ — `mob_snail`. Chaos-triggered boss (not trash mob). See Location bosses section above.
- **The Lawyer** — can't be killed, wins by litigation, drains gold every turn
- **Da' Maniac** — pro wrestling energy, bounces off walls, blood on him, unclear if his
- **Psycho Pete** — the party is scared, Kevin is very scared
- **Country Mac** — better than Mac at everything, Mac loses his mind, everyone else is fine
- **Rickety Cricket Disciple** — priest who followed Cricket's path, somehow even worse off than Cricket
- **Bill Ponderosa** — unclear what he's on, immune to 3 random damage types, changes each fight

---

## Sprite generation prompts

### Static sprites (RetroDiffusion)

**Master base:**
```
16-bit SNES RPG sprite, chibi with oversized head, full body, front facing, idle pose, face fully visible, bold dark outline, limited palette, grimy colors, single character, centered, transparent background, [CHARACTER]
```

**Attack spritesheets (RetroDiffusion):**
```
pixel art character spritesheet, 4 columns 2 rows, 8 frames, transparent background, attack animation sequence, dark gritty urban fantasy RPG style, earthy muted color palette, strong black outlines, semi-realistic proportions, facing right, detailed shading, 16-bit style, dark pixel art, [CHARACTER]
```

### Spiral / GPT Image 2.5 Sunburst workflow (for named mobs/bosses)

Use the structured 6-section prompt format — all sections required, only [Subject] and [Action] change per character:

```
[Subject]: [character — chibi with large naturalistic adult head, specific costume, props, expression]
[Action]: [static front-facing idle OR facing-left 3/4 JRPG battle stance with specific animation frames]
[Environment]: Isolated on a pure transparent background, devoid of any props or scenery.
[Cinematography]: Full body shot, [front-facing orthographic OR classic JRPG 3/4 perspective, slightly elevated], centered.
[Lighting/Style]: Authentic 16-bit SNES RPG pixel art style. Limited, grimy color palette, muted dingy tones. Bold dark outlines.
[Technical]: Masterpiece pixel art, crisp pixel-perfect rendering, clean pixel clusters, no anti-aliasing on outer edges, sprite-sheet ready.
```

**Spritesheet canvas sizes:**
- Static idle: `"1024x1024"` — single frame, resize to 320×320 nearest-neighbor before saving
- Attack / walk / dead sheets: `"1280x640"` — 4 cols × 2 rows = 8 frames at 320×320 each
- frameWidth: 320, frameHeight: 320 in sprites.json

**Enemy sprite orientation:**
- Enemies face LEFT (toward player party on left side of screen)
- Walk-right sheets must be genuinely redrawn facing right — NOT mirrored (breaks asymmetric prop placement)
- Character anchored center-right of cell; action space to the left

**Continuity across sheets:**
1. Upload approved static as reference: `mcp__spiral__upload_file`
2. Use edit endpoint with `image_urls: [uploaded_url]` for all subsequent sheets
3. File expires 24h — re-upload if starting a new session

**Mob character descriptors:**
| Mob | Descriptor |
|---|---|
| Crackhead | scraggly hollow-eyed man in torn dirty hoodie and stained sweatpants, shaking slightly, wild hair |
| Mall Cop | pudgy security guard in ill-fitting khaki uniform, badge, riding a segway, smug expression |
| Margaret McPoyle | pale gaunt woman in a white bathrobe, holding a glass of milk, dead-eyed stare, greasy hair — Margaret McPoyle specifically (deaf, had a thing with Mac) |
| Karen | middle-aged woman in business casual, highlighted hair, clipboard, furious expression, pointing finger |
| Da' Maniac | wild-eyed pro wrestler in torn singlet, face paint half-smeared, arms raised, blood of unclear origin |
| Dumpster Rat | large fat city rat standing upright, beady red eyes, holding a chicken bone, menacing |
| The Snail | round-faced woman, slightly protruding teeth, damp stringy hair, oblivious cheerful expression, ill-fitting blouse and wide-leg pants, faint moisture sheen around her — Godling and Bard's cousin, completely unaware she is unwelcome |

---

## Future features backlog

### Global chat channel
Cross-room chat so players can talk across groups. Ably already supports multiple channels — global would be a second channel (e.g. `global`) all rooms subscribe to simultaneously.

**Preferred approach:** tab switcher in the chat panel — "room" / "global" tabs at top. Active tab shows that channel's messages, input sends to that channel. Same input area, just switches which Ably channel it reads/writes. No backend changes needed — pure client-side Ably subscription to a second channel.

**Avatar heroId in presence:** ✅ Fixed. `presence.share({ heroId, location, hp })` in `ably.js` merges what you pass into what the room already knows about you, so one update never wipes another. Map.js calls it on create.

### Shop overlay (`src/lib/shopOverlay.js`) ✅ Built
Full-screen overlay replaces the old Phaser sub-panel shop.
- **Left 60%:** Artemis pixel art background cycling through 3 animation frames every 2.6s (opacity crossfade). Frames: `shop_artemis_1/2/3.webp` in `public/assets/`.
- **Right 40%:** scrollable item list — shop items (buy) + returned location items (take) + party inventory (sell).
- **Buy flow:** `POST /api/inventory/action {action:'buy'}` → Worker checks gold + stock → D1 mutation → Ably `inventory:sync` → client re-renders. Shop waits up to 3s for sync before re-rendering.
- **Race-condition-safe sell:** checks local GS before confirming. If item gone (another player sold it), shows toast "already gone — somebody got there first". Sell fires `POST /api/inventory/action {action:'sell'}`, awaits sync.
- Art generated via OpenArt (Nano Banana 2 image2image from GPT Image 2.5 Sunburst base). Artemis: long curly red hair, behind a counter, pixel art shop shelves with Sunny items.
