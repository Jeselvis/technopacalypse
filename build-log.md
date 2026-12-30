# Build Log

Reverse-chronological. Each entry: what shipped, why the decision was made that way.

---

## 2026-12-30 — PostHog analytics, atmosphere screens, bridge art, runoff crab

### PostHog analytics wired (`src/lib/analytics.js`)

`posthog-js` added. Single shared PostHog project with `app: 'technopacalypse'` super-property filters it from other products. Key events tracked: `auth` (login/register), `hero_selected`, `fight_started`, `fight_ended`, `party_wiped`, `dead_choice`. Players identified by user id on login. `VITE_POSTHOG_KEY` env var set in `.env` and as a Cloudflare Pages secret.

**Why shared project:** free plan allows one project. Super-property filters keep the data clean without a second project.

### Location atmosphere screens (`src/lib/locationScreen.js` + 7 wrappers)

New `action: "atmosphere"` hotspot at every location. Tapping opens a full-screen overlay with 3 generated frames crossfading every 2.8s, same pattern as the shop's Artemis animation. Each frame shows the location with ambient background characters (random people, no named characters). Captions rotate every 6s.

21 new webp assets (3 per location × 7 locations, 896×1344). Generated via Spiral GPT Image 2.5 Sunburst edit endpoint using each location's existing `bg_*.webp` as style reference. All characters are stationary or cyclical poses — walking/running poses look glitchy when looping 3 frames.

**Why frame 1 as reference for 2+3:** using the approved frame (not the original bg) as the reference for subsequent frames guarantees subtle consistent variation. Using the bg directly drifted too much.

### Under the Bridge backgrounds

`bg_bridge.webp` (896×1344 portrait location view) and `bg_battle_bridge.webp` (1792×1024 battle stage) generated and wired. Used `bg_alley.webp` and `bg_battle_alley.webp` as style references via edit endpoint to match gritty visual tone.

Previously these borrowed the Alley's images as a placeholder.

### Runoff Crab (`bridge_runoff_crabs` event, `runoff_crab` item)

S5E03 "The Great Recession" reference: Baron and Bard sell Delaware runoff crabs from the docks, Paladin lives in a cardboard box by the river. `onExplore` event at the bridge with 4 choices: buy a crab ($4), help run the operation (aggressive, earns $18), Paladin already has one (weird, 2× crab), or hard pass.

`runoff_crab` item: heals 40 HP, 50% poison catch, Bridge Doctor conditionalUse (prescribes it, cures instead of poisoning).

### New item icons

6 missing icons generated and wired: `icon_runoff_crab` (sickly green-brown crayfish with lesion), `icon_cat_food` (dented tin can), `icon_hand_lotion`, `icon_food_court_haul`, `icon_scrap_copper`, `icon_salt`. All 128×128 pixel art via Spiral.

---

## 2026-12-28 — The gang moves as one

**What was wrong:** every phone kept its own idea of where the party was. Reloading or joining late put you at Paddy's while everyone else was across the map, and missing one message left you behind for good. Either way you were out of their fights, with no way back in.

**Now:** phones share where they are and how many times the party has moved, and whoever is behind joins the others. That includes the street fight or boss fight they're in, ready for the next turn.

**Why a move counter and not the server:** a counter settles any disagreement without a new table or a request per step. The device's own copy covers everyone dropping at once.

**Why paying to stay beats crawling home:** each player picks on their own losing screen. Somebody who paid $50 to stay shouldn't be dragged to Paddy's.

---

## 2026-12-28 — Mini boss frames no longer cut off

- **Cut-off frames:** the four mini boss sheets spilled over their 320 grid, so feet and props were clipped or showed up in the next frame. Every frame now sits in a wider cell (336 tall, 368 to 464 wide), with the feet on one line. Nothing was repainted.
- **Bosses standing back up:** a boss hit just before dying went back to its standing picture after the death animation. `play()` in `actors.js` now only reacts to its own animation ending.
- **"{target}" in boss lines:** only the first one was filled in, so Artemis and The Snail showed the raw word. Fixed in `Battle.js` and `battleHandler.js`.

---

## 2026-12-29 — Hero ability animations play properly

- **Often didn't show at all:** boss fights never loaded the ability art, so it only played if a street fight had loaded it first. `Battle.js` now loads it (`PARTY_ART`).
- **Replaced by the normal attack:** in solo fights a damaging ability started its own animation, then `hit()` started the normal attack over it. Only Attack does that now.
- **Cut short:** everyone was put back to standing after 0.7s, halfway through. Moves now finish by themselves. Looping ones (Wayne, the Lawyer) are still stopped.
- **Cut-off frames:** 6 ability sheets and 25 attack, walk, death and drag sheets ran over their 320 grid. Frames now sit in wider cells, set per sheet with `widths` in `sprites.json`. Nothing was repainted. `matchFrame()` keeps the street fight body centred, or a wide frame would shift who bumps into whom.
- **"Be a Dick" was off the screen** on desktop and sideways phones once Dodge made it five buttons. In landscape it's now a tall button beside the other four.

---

## 2026-12-29 — Older bosses and street enemies no longer cut off

- 19 sheets (Milk Brothers, Foxy, Artemis, The Snail, Wayne, The Lawyer, The Mauler, Maureen, cat Maureen, beach dog) ran over their 320 grid. Same fix as the heroes: same pixels, wider frames.
- **Taller frames:** some losing animations are taller than 320, so `sprites.json` also takes `heights`. `matchFrame()` leaves those at their own size, or the character would shrink as they fall.
- Street enemies re-centre their body when they switch between walking and attacking, like heroes do.

---

## 2026-12-28 — Mini-boss sprites, ability animations, Dodge action

### Four new mini-bosses fully sprited (art/, public/assets/, sprites.json, bosses.json)

Paladin's Uncle, The Landlord, The Bridge Doctor, The Rat King. Each has static + attack + dead sheets at 320×320, scale 0.5. Generated via GPT Image 2.5 Sunburst edit endpoint with actor photo references: Uncle Jack (Paladin's Uncle), Hwang (Landlord), Z (Bridge Doctor). Rat King needs no photo — nine mangy rats joined by a tail knot, biggest one wears a bottle-cap crown.

Landlord gets a snake_bite alt move (`landlord_attack2.webp`) wired via the `moves` array in sprites.json (same pattern as Da' Maniac). `bosses.json` Snake Sandwich move updated to `anim: "snake_bite"`.

Entries for all four were already stubbed in `sprites.json` and `bosses.json` on the branch — this commit adds the actual art and wires the snake_bite move.

### Ability animations for all 8 heroes

New `abilityFile` field in sprites.json — loads as `id_ability` spritesheet, registers `id:ability` anim. `assets.js` updated to load and register it. `Battle.js` plays `id:ability` anim in both solo (`act()`) and multiplayer (`_applyServerRound()`).

Each ability is visually distinct from the attack sheet:

| Hero | Ability | Visual |
|---|---|---|
| Paladin | Wildcard | Reaches into jacket, pulls out something just off the right edge of the frame |
| Deacon | Holy Roundhouse | Drops to knee, cross glows white-gold, spinning kick right |
| Godling | The Implication | Raises one finger, dark violet pulse radiates right. Mirror clamped under other arm, never moves |
| Bard | Open Mic | Throws the mic like a javelin toward the right |
| Baron | Meat of Rum | Holds ham aloft facing the party (LEFT), golden glow radiates outward — heals |
| Cleric | Deterioration | Full-body dive right, dog grabs cassock trying to stop him |
| Furlord | The Flash | Opens coat, blinding white-gold light erupts right — now the ability, not the attack |
| Kevin | uhh | Swings wrong way, stumbles right, headbutts boss by accident |

**Furlord swap:** dual revolvers are now the primary attack (`file`). Coat flash moved to `abilityFile`. The random 30% alt-attack is gone — `altFile` removed.

### Ability flavor log lines (heroes.json `ab.line`)

Each hero ability now has a `line` field. Battle.js and battleHandler.js use `ab.line ?? auto-generated` for the log. Examples: "Baron holds the ham aloft. It glows. The gang is healed." / "Kevin swings. Misses. Stumbles. Hits the boss on the way down."

### Dodge action in boss battles

Fifth battle action added: Dodge. Sets `h._dodge = true`; existing damage resolution in both solo and multiplayer already checked `_dodge` and skipped the hit. Code was wired in a previous session via `dodge_once` item effect — just needed the button exposed.

Button layout is now 2×2 (Attack/Dodge, Ability/Guard) + Be a Dick alone on the third row. Portrait `panelH` updated to fit three rows. AI pick pool and auto-submit pool both include Dodge.

---

## 2026-12-28 — "Stir Things Up" gets a real mix, driven by chaos

**What was wrong:** the Alley had one fixed outcome per angle. Outcomes that called for a fight started nothing. Chaos was only counted on the phone that caused it. Beating a location's boss was recorded under the boss's name, so nothing was ever cleared and the road past Ocean Shore never opened. Gold and items won were wiped by the next inventory sync. Attack buffs and "skip an encounter" were stored and never used.

**Now:** each go is one of four kinds (social, find, street fight, mini boss) and chaos at the location sets the odds. 29 new events, four mini bosses made from art we already had. Fights start for everyone at the location and pay out on a win.

**Why chaos sets the odds instead of fixed weights:** it was already the counter that brings the location's boss at 3. Tying the mix to it makes a place go from chatty to dangerous on the way there, and calm down after.

**Why most mini bosses have a way out:** you walk in with whatever HP you have left. Being dropped into a boss fight at 40 HP with no choice isn't funny.

---

## 2026-12-28 — Shared fights really shared

**Street fights:** each phone was making its own mobs with its own ids, so a kill sent to a friend never matched anything, and nothing ever sent `field:clear`. Positions were in pixels, which put friends in the wrong spot on a different screen. Each phone also rolled its own encounters, so friends often weren't in a fight at the same time. Now one phone hosts the fight for everyone on the trip, and another takes over if it drops out. Going down no longer ends the fight for you: it's lost when every player is down.

**Boss fights:** the server only knew the first player's lineup, so a friend's picks did nothing. Everyone now joins with their own hero and HP. Also fixed on the way: two picks at the same moment could play a round twice, a player elsewhere in the room could hold a round up forever, and an abandoned fight was picked up by the next boss.

**Items in boss fights:** they only changed the screen of whoever used them, and the next round put it all back. The server applies them now. Also fixed: from your second boss fight on, one item counted twice, and "dodge the next attack" never did anything.

**Why host on a phone and not the Worker:** mobs need moving many times a second. That would need a Durable Object; Ably plus one phone needs nothing new.

---

## 2026-12-27 — Multiplayer battles (boss + trash mob)

### Boss battles — simultaneous turns via Worker

Each player in a room now controls their own hero in boss fights. The Worker resolves combat and broadcasts results.

**D1 tables:** `battle_sessions` (one per room, overwritten when new fight starts), `battle_picks` (per-round picks, cleared after resolution).

**Flow:**
1. First player into Battle scene calls `POST /api/battle/start` — creates session in D1, broadcasts `battle:start` to room. Late-joiners get current state.
2. Each player picks an action (Attack / Ability / Guard / Be a Dick). Submits via `POST /api/battle/pick`. Worker broadcasts `battle:picked` so everyone sees who's ready.
3. When all present players have picked: Worker resolves the round — applies all party actions, picks Kevin's action randomly, runs boss move, updates D1 HP, broadcasts `battle:round` with full results.
4. 20s client-side countdown timer — if player doesn't pick in time, client auto-submits a random action. No server timer needed.
5. Worker broadcasts `battle:end { result, goldReward, message }` on win/lose.

**Single-player fallback:** no roomCode → `turn()` runs locally, unchanged from before.

**Rejoin mid-fight:** `GET /api/battle/state` returns current bossHp, partyHp, round. Applied on create.

### Trash mob brawl — real-time shared field

Each connected player now appears in Field.js as a semi-transparent sprite. Mob kills are shared.

**Position sync:** local hero position broadcast at ~10fps via Ably `field:move`. Remote sprites created/updated on receipt. Cleans up on exit.

**Mob kill sharing:** each mob gets a stable `mobId` on spawn. When local player kills a mob, `field:hit { mobId }` is broadcast. Remote clients apply the kill to their local mob. Prevents double-kill issues via `isDying` flag.

**Field clear:** killing the last mob broadcasts `field:clear`. All clients exit on receipt.

---

## 2026-12-27 — Multiplayer inventory, shop fixes, hero picker overhaul, Field countdown

### Shared inventory wired (Worker + D1 + Ably)

The shop buy button did nothing. Root cause: `inventoryActions` in `socket.js` called `ws.send()` on a WebSocket that was never connected. Every buy/sell/use/check was a silent no-op; `_waitForSync` waited 4 seconds then gave up.

Inventory is now server-authoritative and shared per room. All mutations go through `POST /api/inventory/action` (Worker), which writes to D1 and broadcasts `inventory:sync` to all room members via Ably. `GET /api/inventory` fetches current state on join. Battle.js fetches a fresh snapshot before the first turn.

**New D1 tables:** `room_gold`, `room_inventory`, `room_location_items`, `shop_stock`.

**Client flow — shop buy:** call API → await Ably `inventory:sync` (3s timeout) → re-render. Server rejects insufficient gold or out-of-stock atomically (`UPDATE ... AND qty > 0 / AND gold >= ?`).

**Client flow — bag use/sell/drop:** optimistic — local GS updated immediately, API fires in background. Race condition (two players use same item simultaneously) is handled server-side: second player's UPDATE hits `AND qty > 0` guard, Ably sync corrects everyone's view.

**Limited stock items:** `shopStock` + `restocks` fields in `items.json`. D1 `shop_stock` table is authoritative; counts travel in every `inventory:sync` payload. `rum_ham` seeded at qty 1. `restocks: false` items stay depleted until manually reset via wrangler. `shopStock.js` (localStorage approach) deleted.

`socket.js` inventory exports (`inventoryActions`) no longer imported by shop or bag panel — both use `src/lib/api.js` helpers directly. The WebSocket was never connected and is still dead for other features.

### Hero picker — full-screen carousel on all devices

Desktop was showing a small Phaser sprite grid with a hover description strip. Replaced with the same swipeable carousel already used on mobile, now shown everywhere. Desktop layout: landscape split (art left, rich info right). Stat bars (HP/ATK/SPD) added to all screen sizes. Keyboard left/right/enter navigation on desktop.

The Phaser grid was removed from `Select.js` entirely — the carousel handles all picks. `Select.js` is now 10 lines.

### Field.js — virtual joystick + attack button, cranked physics

Replaced the old swipe-direction-latch control scheme with a virtual joystick component (`src/lib/joystick.js`).

**Desktop:** hold + drag the joystick base to steer (direction + speed from knob offset). Release = spring back to center with `Back.Out` overshoot ("fwack"). Right-click anywhere = attack. Canvas mousedown, contextmenu, selectstart and dragstart are all preventDefault'd — no browser interference during play.

**Mobile:** same joystick bottom-left (larger, thumb-sized). Attack button bottom-right so a second thumb can reach it without crossing.

**Attack hit window:** first 75% of attack animation frames = active hit (mob.hp -2, strong 580px/s knockback + flash). Last 25% = recovery bump (mob.hp -0.25, velocity-proportional pushback). No attack = tiny velocity-based scratch proportional to run speed — running alone barely hurts mobs, attack is now the primary kill method.

**Physics cranked:** `PLAYER_DRAG 900→350`, `MOB_DRAG 500→180`, `MOB_BOUNCE 0.55→0.78`, `KNOCKBACK_MULT 3.2→5.5`. Mobs sail much farther, chain reactions are more dramatic.

**Sprites:** 4 pixel art assets generated via Spiral/GPT Image 2.5 Sunburst (~$0.26 total): `joystick_base.webp`, `joystick_knob.webp`, `attack_btn_idle.webp`, `attack_btn_pressed.webp`. Component falls back to colored geometry if sprites not loaded.

### Field.js — "Get Ready!" countdown before mobs spawn

Previously mobs started spawning 700ms after the scene loaded, before the player had oriented themselves. Now a "GET READY!" → 5 → 4 → 3 → 2 → 1 countdown runs first (~6s total). Player movement and Kevin AI are blocked during the countdown. Mob spawner starts only after the countdown completes.

---

## 2026-12-27 — Full-screen dialogs on phones (src/lib/phoneDialog.js)

Pop-ups were drawn on the game canvas, so they shrank with it. On touch devices each one now opens as a full-screen HTML page: vote, location confirm and results, scheme picker, bag, bail check. The shop and choice encounters were already HTML and got bigger text. Desktop is unchanged. Checked in simulated phones only.

Bugs found on the way, fixed for desktop too:

- Choices in encounters did nothing: the callback was cleared just before it was called.
- The angle picked in "Stir Things Up" was never passed on, so no angle-specific outcome ever fired. More explore events will show up now than before.
- The shop list couldn't scroll on an upright phone.

---

## 2026-12-27 — Phone overhaul, votes and Kevin fixed, fast loading, auto deploys

Came out of Tim testing on a phone. Checked in simulated phones and stubbed setups; not all of it has been confirmed on a real phone yet.

### Kevin answers in chat again (PR 1: src/lib/ably.js, worker/src/kevinReply.js)

Chat goes straight from the browser to Ably, but Kevin's reply code was still in the old Durable Object, which nothing connects to. He never saw a message. His AI model had also been retired by Cloudflare in May.

The sender's browser now pings `POST /api/kevin/mention` when a message says "Kevin". The Worker reads recent chat and answers with a current model (`@cf/google/gemma-4-26b-a4b-it`). If the AI fails he says a canned line, so he is never just silent.

### Rejoining remembers your hero (PR 2: src/lib/heroPick.js, Lobby.js, Select.js, Dead.js)

The pick only lived in memory, so closing the page lost it. It is now saved in the browser per player and room, and the lobby goes straight to the map. Bailing after a wipe or leaving with "Actually Never Mind" clears it.

**Limit:** saved per device. Rejoining on a different phone asks again.

### Location votes start the trip (PR 3: worker/src/index.js, src/scenes/Map.js)

When everyone agreed, the Worker replied and then waited 8–20s for Kevin before sending the party off. Cloudflare stops a Worker once it has replied, so the trip never came, and the votes were already wiped.

- `ctx.waitUntil` keeps the Worker alive; the wait is now 2s
- Counts people, not connections, so a player who rejoined isn't counted twice
- Ignores votes from players who have left
- Two last votes landing together start one trip, not two
- A player standing somewhere else walks to the voted location instead of staying put
- The map says so when a vote didn't go through

### Map works on phones (PR 4: src/lib/viewport.js, src/scenes/Map.js, locationMap.js, HUD.js)

The map was the desktop canvas shrunk to fit, so locations were about 15px wide.

- On touch devices the map fills the screen in either orientation. Drag to move, pinch or `+`/`−` to zoom, and the view follows the party if zoomed in
- Taps pick the nearest location, so characters standing on a spot no longer block it
- Location maps open as a full page with bigger labels and tap areas
- One-time tip suggests turning the phone sideways, because iPhone browsers don't let a site force it
- Chat starts closed on touch devices; in landscape it covered a third of the map
- Also fixed: the game froze after winning a "Stir Things Up" fight, because the map tried to resume a journey that didn't exist

**Why only the map gets a new canvas shape:** every other scene is laid out for 960×540. Fights still use it, so they are small in portrait.

### Phone character picker (PR 5: src/lib/heroCarousel.js, Select.js, public/game.css)

One hero per screen with art, description, stats and ability. Swipe or use the arrows; nothing is picked until "My Problem Now". Descriptions used to show only on mouse hover, so phones never saw them. Desktop is unchanged.

### Fast loading (PR 6: tools/compress_art.py, src/lib/assets.js, src/lib/loadingScreen.js)

Phones downloaded about 200 MB before the login screen. On a simulated iPhone, login went from 41s to 1.4s.

- Art went from 233 MB to 16 MB: compressed WebP copies in `public/assets/`, originals in `art/` (not shipped)
- Each scene loads its own art. While you're on the map, the likely next fight and location art download in the background
- The loading screen is now part of the page, so it fills the phone and shows immediately. It was a small strip on the game canvas before
- Browsers keep art for an hour (`public/_headers`)

### Game server deploys on merge (PR 7: CLAUDE.md, ARCHITECTURE.md)

The Worker now deploys from GitHub through Cloudflare Workers Builds, like the site already did. No deploy keys in the repo. The first builds failed because the build command was `npm run build`, which the Worker doesn't have; it must be empty.

### Loose ends

- Shop buy/sell, shared inventory, explore results, chaos and hidden spot sync still send through `socket.js`, which never connects. Found by reading the code, not yet confirmed in play
- Fights are small in portrait
- The Mauler's standing picture is 1024px instead of 320px, so he fills the screen between attacks

---

## 2026-12-27 — Fights and the wipe screen fit phones (Battle.js, Field.js, Dead.js, viewport.js, actors.js)

These were still the desktop picture shrunk to fit. They now lay themselves out for the screen, either way up, and re-fit when the phone is turned mid-fight. Checked in simulated phones only.

- Bosses and heroes are sized from the screen, and a boss can never be bigger than the space above the panel. This applies on desktop too: the Milk Brothers' heads used to be cut off
- The Mauler and Rickety changed size between moves because their standing pictures are bigger files than their attack frames. Every picture is now drawn at frame height
- The bag used to sit on top of Guard and Be a Dick. The buttons are now beside it, or above it when upright
- The party's moves run together in the fight log, so it stays readable

**Street fights upright:** the street picture is cropped to the road, so the whole street is on screen and nothing has to scroll.

---

## 2026-12-26 — Items vs gold design rule, suburbs + mall content

### Items vs gold design rule

Established a content principle: `gold_gain` only when cash explicitly changes hands (paid to leave, sold something, blackmail). When the gang physically grabbed something — stripped copper, looted a kiosk, grabbed food running out of a brawl — use `item_grant` with a sellable item instead. Items add carry/sell/conditional-use texture that instant gold doesn't.

**Converted:**
- `mall_kiosk_guy` aggressive: $35 → 2× `hand_lotion` (grabbed the display on the way out, sells $40 at Wildwood, throws for 20 dmg in battle)
- `mall_explore_aggressive`: $65 → `food_court_haul` (grabbed running out, heals party 50 HP)
- `suburbs_explore_aggressive`: gold kept but dialog updated — HOA guy paid a "nuisance settlement"

**New items:** `hand_lotion`, `food_court_haul`, `scrap_copper` (from suburbs extreme home makeover)

Rule documented in CLAUDE.md (Items vs gold section) and CONTENT_GUIDE.md (gold_gain effect type note).

### Suburbs explore pool completed

Added 3 missing scheme explores + 2 weighted pool events:
- `weird` → Extreme Home Makeover (Paladin spotted a house that needed attention, 4 choices including stripping copper)
- `sneaky` → Godling's fence-gap routes, cash in a lawn chair
- `aggressive` → HOA karate escalation, nuisance settlement
- `suburbs_garage_sale` (weight 2) — Baron sells other people's stuff
- `suburbs_backyard_pool` (weight 1) — Mac and Charlie White Trash energy; Kevin just asks and gets lemonade (999 HP)

### Mall content

8 explore events added (5 scheme + 3 weighted pool): kiosk guy, food court worker Day 6, Wayne again, therapist's office (defensive), Paladin's maintenance tunnels (weird), Godling's food court throne (selfish), shoplifting run (sneaky). Mall shop added: spray_tan, blowout, beer, wolf_cola.

---

## 2026-12-25 — Battle hit feedback, Kevin drag anim, Dead.js crawl options

### Battle.js hit feedback (src/scenes/Battle.js)

Three-layer hit feel on every boss move:

1. **White flash** — `setTint(0xffffff)` on the hit sprite for 85ms then cleared. Applies to both party (boss hits them) and boss (party hits it).
2. **Floating damage number** — text object spawned at sprite position, rises 60px, fades over 850ms, destroys itself. Red (`#ff4f6a`) for party hits, gold (`#ffc93b`) for boss hits. AoE moves spawn a number per target simultaneously.
3. **Recoil tween** — 20px push away from attacker (party recoils left, boss recoils right), yoyo back over 75ms.

**Attack name flash** — boss move name appears center-screen (480, 240) in 28px gold with black stroke. Fades in 120ms, holds 300ms, fades out 500ms. Also prepended to log text above the flavor line. `m.name` was always in `bosses.json` but never displayed.

`_showHit(sprite, damage, color, dir)` and `_flashAttackName(name)` are standalone methods — call them anywhere a hit lands.

### Kevin drag animation

`kevin-drag.png` — 8-frame sheet (1280×640, 320×320 frames): collar grabbed, struggle, airborne flailing, exposed, nervous thumbs up, eyes-shut brace. Generated via Spiral GPT Image 2.5 Sunburst edit with both Kevin refs.

Wired via `moves: [{ "id": "drag", "file": "kevin-drag.png" }]` in sprites.json — loads as `kevin_drag`, registers `kevin:drag` anim automatically through existing Boot.js moves pipeline. `_dragKevinForward` now plays `kevin:drag` concurrent with the position tween.

### Dead.js tiered FPK options

Replaced binary (rejoin or bail) with tiered crawl system:

| gold | crawl label | cost |
|---|---|---|
| ≥ 50 | "Crawl to Paddy's — 15% HP, free" | nothing |
| 1–49 | "Stumble to Paddy's — lose $X, 15% HP" | all gold |
| 0 + items | "Drag yourselves home — lose [item], 15% HP" | last item |
| 0 + no items | "Crawl to Paddy's — 15% HP" | floor, free |

Crawl: revives all party members at 15% of their own maxHp, `setCurrentNode('paddy')`, starts Map. `$50 Rejoin` still present when affordable (full heal, stay in place). Bail still resets to Select. Kevin death lines now randomized from a 4-line pool.

**Why tiered:** removes hard "game over" wall for broke players. Richer players still have incentive to pay $50 (full heal, no travel back). The floor (truly nothing) means you can always keep playing.

---

## 2026-12-25 — The Snail boss, salt item, ItemSystem rich useContext

### The Snail — chaos-triggered roaming boss (`mob_snail`)

Godling + Bard's cousin. Not a trash mob — chaos boss that escalates into any location. Suburbs at chaos ≥ 3, all others (mall, alley, wildwood) at chaos ≥ 4. `once: false` on all arrival events so she keeps coming back after each defeat.

**Sprites** (5 files, 320×320, scale 0.5): static (photo ref: `gail the snail.png`), attack (drool flick), walk-L, walk-R, dead. Added to sprites.json as `mob_snail`.

**Boss entry** (`bosses.json`): 900 HP, bgId `bg_suburbs`, 4 moves — Drool Flick (3×), She Asks How You're Doing (0 dmg stun energy, 2×), Unsolicited Hug (AoE, 2×), She Doesn't Get The Hint (1×). Win text: Godling disavows her, Bard conflicted, Kevin concerned.

**4 chaos arrival events** appended to `events.json`. All `trigger_boss: "mob_snail"`.

**Suburbs Corner Store** added to `map.json` — shop hotspot at hx:0.75 hy:0.4, sells `salt`, `beer`, `kitten_mittens`.

### Salt item + ItemSystem `bossId` condition

**Salt** (`items.json`): $8, base +5 attack (useless). Conditional: `useContext: "battle" + bossId: "mob_snail"` → 999 damage + Godling line "i've been waiting to do this since the third grade."

**Why 999:** salt is the only counter to The Snail. Finding it, holding it, using it in the right fight is the entire payoff. It should end the encounter.

**ItemSystem rich useContext** (`src/systems/ItemSystem.js`, `src/scenes/Battle.js`): `resolveItemUse` now accepts string OR object for `useContext`. Object form spreads into `ctx` — any field available to `_matches`. Battle passes `{ context: 'battle', bossId: this.bossId }`. Added `bossId` check to `_matches`. Fully backwards-compatible — existing `useContext: "battle"` string conditions still work. New condition fields: add one line to `_matches` + pass the field in the caller's useContext object.

### CONTENT_GUIDE.md fix: missing effect types

`combat` and `load_hidden_spot` were used in examples but absent from the effect types table. Both added with full param docs.

---

## 2026-12-25 — Full hero sprite regeneration + directional attack system

### All 7 heroes regenerated (public/assets/, public/data/sprites.json)

Every hero sprite set rebuilt from scratch at 320×320, scale 0.3, using Spiral GPT Image 2.5 Sunburst edit endpoint with actor photo references. Each hero gets 6 files: static (320×320), attack-L, attack-R, walk-L, walk-R, dead. Furlord gets a 7th: attack2 (dual revolvers, fires 30% of attacks).

**Photo references used:**
- Deacon → mac.png (karate dance attack, theatrical not lethal)
- Godling → dennis.png (mirror blast attack, never exerts himself)
- Baron → frank.png (ham mace swing, eating simultaneously, eggs fly)
- Furlord → frank.png (coat flash attack + dual revolver alt)
- Cleric → cricket.png (desperate flailing, dog scrambles out of the way, neck brace flies off on death)
- Kevin → badluckbrian.png (accidentally effective attack, helmet covers eyes mid-swing)

**Why regenerate:** old sprites were 48–80px frames at scale 1.5 — visual mismatches with the new 320×320 heroes (Paladin/Bard done last session). Full roster now consistent.

**Workflow:** upload photo → edit endpoint static (1024×1024) → resize to 320×320 → upload 1024 as reference → fire all 5 sheets in parallel (1280×640 each). ~$0.35/hero total.

### Boot.js: attackRightFile loading + attack_right anim

`attackRightFile` entries in sprites.json now loaded as `id_attack_right` spritesheets in preload. `id:attack_right` anim registered in create (8 frames, plays once). Same pattern as walkRightFile/walk_right.

### Field.js: directional attack + walk for heroes

Heroes now use dedicated right-facing sheets instead of flip when available.

- `_facingRight` tracked on each player sprite whenever `_dirX !== 0` (local player) or `dx !== 0` (Kevin)
- `setFlipX` only called for heroes without `walkRightFile` — new heroes never flip
- Attack on click picks `attack_right` if `_facingRight && anim exists`, else `attack` (Furlord alt still takes priority)
- `updateAnimations()` switches between `walk`/`walk_right` on direction change mid-walk; `isWalking` check covers both keys

**Why dedicated sheets over flip:** asymmetric props (cross nunchucks on one side, hammer-hand on one side) mirror wrong when flipped. Genuinely redrawn facing-right sheets look correct at all times.

---

## 2026-12-25 — IP audit: game names replace Sunny names across all user-facing text

Full audit and replacement of IASIP character names in all user-facing content (labels, dialog, item names, flavor text, install titles, loading messages). Parody approach: the humor stays, the IP names go.

**Boss renames:** "Rickety Cricket" → "Rickety", "Da' Maniac" → "The Mauler".
**Side character renames:** The Waitress → Sandy, Bonnie → Millicent, Poppins (dog) → Scraps, Invigaron → Powervitol, McPoyles → anonymized to "robed family" in text.
**Product renames:** Wolf Cola → Pack Cola, Fight Milk → Crow Milk, McPoyle Milk → Robe Milk, Kitten Mittens → Cat Mittens, Bonnie's Casserole → Millicent's Casserole, Dee's Braid → Bird Braid.
**Main gang:** Frank/Charlie/Mac/Dee/Dennis/Cricket replaced with Baron/Paladin/Deacon/Bard/Godling/The Cleric throughout dialog, flavor text, loading messages, install events, and UI labels.

Rule documented in CLAUDE.md (IP rule section) and CONTENT_GUIDE.md (IP rule table). Item/boss IDs unchanged — only display text changed.

---

## 2026-12-25 — Paddy's basement, Ocean Shore complete, Da' Maniac wired, mobile fixes

### Paddy's basement hidden hotspot + reactive payload target

Second hidden spot at Paddy's (`paddys_basement`, hx:0.32 hy:0.92). `once: false` discover event — small random find each visit (gold/item/Kevin confused). No visible dot ever.

Three `reactTo` loaders pre-load the basement with better rewards when things happen elsewhere: alley cleared (Frank's contraband, $80), Milk Brothers defeated (2× Fight Milk), Da' Maniac defeated (2× Sunscreen Tequila + Kevin dialog about thoughtfulness). Players who know the spot check it after major events; others miss it entirely.

Establishes the basement as the game's persistent "mailbox" — any future event can silently pre-load it. Add rows to events.json with `reactTo` and `load_hidden_spot` targeting `paddys_basement`.

---

## 2026-12-25 — Ocean Shore complete, Da' Maniac wired, mobile fixes

### Ocean Shore fully populated (public/data/events.json, items.json, map.json)

Da' Maniac escalation path wired end-to-end. Chaos now builds at Wildwood via: `wildwood_aggressive` bad outcome, `wildwood_mcpoyle_sighting`, `wildwood_seagull_swarm`. At chaos ≥ 3 on `onArrive`: `wildwood_da_maniac_arrives` fires → dialog → `trigger_boss: "da_maniac"`. Gated by `locationState: active` so doesn't re-trigger after clearing.

New events: `wildwood_kidnapping` (boardwalk drug robbery — Dennis + Dee, 4 choices, weight 1, ticks chaos) and `wildwood_guidos` (Frank + Mac rescued at sea, 3 choices, weight 1). Both weighted explore pool. Social encounter format with choices + scheme-required options.

`sunscreen_tequila` added to items.json and Wildwood shop. 50/50 massive buff OR party damage. Icon generated.

### Mobile fixes (public/game.css, src/lib/chatPanel.js)

**Shop overlay:** Portrait mobile now stacks vertically (Artemis 35% strip top, shop list fills rest). BUY/SELL buttons upgraded to 44px min-height. Modal confirm buttons stack on mobile.

**Chat:** Bottom sheet on mobile (`max-width: 600px`). Closed by default — game takes full screen. Toggle moves to bottom-right corner (horizontal, 44px, proper touch target). Slides up 55vh when open. Unread badge: "chat ●3" on toggle when messages arrive while closed, resets on open. Unread counter is module-level in chatPanel.js.

---

## 2026-12-23 — EventBus, hidden spot payloads, itemUsed signal

### EventBus reactive layer (src/systems/EventBus.js)

Push-based signal/listener layer alongside EventSystem's pull model. Events in events.json with `reactTo` instead of `trigger` fire automatically when signals are emitted — no manual wiring. Initialized in Map.create() via `initReactiveEvents()` which loads events.json and registers handlers for every `reactTo` event.

Active signals: `locationCleared`, `locationControlled` (LocationSystem.checkTransition), `chaosTick` (EventSystem EFFECTS.tick_chaos), `bossDefeated` (Battle.finish), `itemUsed` (ItemSystem.resolveItemUse — itemId, nodeId, useContext).

**Why:** "when alley clears → load Frank's office with surprise" should be one event row, not code. Data-driven reactive chains, no plumbing required for each new consequence.

### Hidden spot payload system (src/lib/gameState.js, worker/src/gameRoom.js)

`load_hidden_spot` effect type: stashes `{ effects, notify }` keyed by spotId in GS. `_doDiscover` drains payload + fires normal `onDiscover` events. Any event can silently pre-load a hidden spot; player finds it next visit with no indication anything changed.

**Multiplayer broadcast:** fully server-authoritative. `load_hidden_spot` → GS locally + `hidden_spot:load` to server → DO stores + broadcasts `hidden_spot:loaded` to ALL clients. Consume → `hidden_spot:clear` → DO removes + broadcasts `hidden_spot:cleared`. New joiners receive all active payloads on connect.

### itemUsed signal (src/systems/ItemSystem.js)

`resolveItemUse` emits `itemUsed` on the EventBus before returning resolved effects. Context: `{ itemId, nodeId, useContext }`. Enables `reactTo: "itemUsed"` events that fire unseen consequences when specific items are used at specific locations — emergent, discoverable through play.

---

## 2026-12-23 — Hidden hotspots: no dot, fire immediately, secrets stay secret

### Hidden hotspot UX (src/lib/locationMap.js)

Previous behavior: tap invisible zone → `discoverHotspot()` → refresh → visible dot appears → tap dot → fire event. Two-step, and the secret became public (visible dot).

New behavior: tap invisible zone → fire `onDiscover` event immediately → no dot ever. Zone stays invisible permanently. `once: true` events (Frank's office) fire once then go silent; subsequent taps do nothing. The invisible zone is always present regardless of prior discovery.

**Why:** discovery is the secret, not just the content. Players who find a hidden spot share the location in chat in their own words ("top left corner of Paddy's under the staircase"). Other players have to actually find it. Adds surprise and genuine word-of-mouth social play without any additional UX complexity.

Removed `isHotspotDiscovered`/`discoverHotspot` from `_visibleHotspots` and hidden zone handler. `_hiddenHotspots` helper removed entirely — hidden hotspots now rendered directly from `node.hotspots.filter(h => h.hidden)`.

---

## 2026-12-23 — Social encounter UI, conditional item use, Wally + Bonnie

### Social encounter system (src/lib/socialEncounter.js, src/systems/EventSystem.js, src/lib/locationMap.js)

New mid-tier encounter format between auto-resolve text events and full Battle.js boss fights. When an `onExplore` event has `choices[]`, EventSystem returns a `social_encounter` scene event instead of auto-resolving. `locationMap._resolveExplore` detects it, opens `SocialEncounter` HTML overlay (portrait left, speaker + text + choice buttons right), waits for player pick, then applies the chosen choice's effects via `applyChoiceEffects` and continues normal server sync.

Mobile: portrait stacks on top, buttons full-width, 44px+ touch targets, slides up from bottom. Landscape: portrait narrows to 140px, padding compressed.

**Why HTML not Phaser:** same reason as shop overlay — scrollable, event-driven, easier to maintain than Phaser containers.

### EventSystem weighted explore pool (src/systems/EventSystem.js)

`onExplore` evaluation now splits events into two buckets: weighted (have `weight` field — compete for a single slot per explore) and scheme-specific (no `weight` — fire whenever scheme tag matches). Weighted events go through `_pickWeighted()`. This lets encounter events like Wally and Bonnie appear randomly without every explore spawning all of them at once. Scheme-specific events (alley_explore_sneaky etc.) still fire whenever their condition matches.

**Why:** without the split, all matching onExplore events would fire simultaneously — Wally AND Bonnie AND the scheme outcome in one explore. Weighted pool = one surprise per explore, scheme events = always your scheme's consequence.

### Conditional item use (src/systems/ItemSystem.js, src/scenes/Battle.js, src/lib/inventoryPanel.js)

Items can now have `conditionalUse[]` in `items.json`. Each entry has `conditions` (nodeId, schemeTag, locationState, chaosLevel, useContext) and `effects[]` + `notify`. First matching condition wins and replaces the base effect entirely. Players don't see conditions — they discover them through play.

`resolveItemUse(itemDef, useContext)` checks conditions against current GS (node, scheme, etc.) and returns `{ effects, notify, isConditional }`. Battle._applyItem now calls this and routes to `_applyBattleEffects` (handles all effect types including random_outcome, legacy conditional_effect). inventoryPanel map USE now applies effects via `applyItemEffectsMap` (GS-based) and shows a toast before closing.

**Why:** some items should seem useless until you figure out the right context. Fits the Sunny formula — Charlie's mop is a weapon, Wally's lemonade is a miracle, Bonnie's casserole is dangerous unless you're at Paddy's. Discovery is the reward, not the item itself.

### New sprites: Mac's Mom, Bonnie Kelly, Wally (public/assets/, public/data/sprites.json)

Mac's Mom (`mob_macs_mom`): static + attack (shrug/smoke, 8 frames) + death (burns down like a cigarette, ash flies away). Suburbs location boss, scale 0.5, not in MOB_TYPES random pool.

Bonnie Kelly (`portrait_bonnie`): 1024×1024 portrait, bust crop, worried/warm expression. Social encounter talking head.

Wally (`portrait_wally`): 1024×1024 portrait, enormous smile, aggressively cheerful. Social encounter talking head. Generated via Spiral GPT Image 2.5 Sunburst edit with two reference photos each.

### Wally + Bonnie events (public/data/events.json)

`suburbs_wally` (weight 2) and `suburbs_bonnie` (weight 1) — `onExplore` social encounters at Suburbs. Both have 4 choices, scheme-required choices for sneaky/aggressive/defensive/selfish/weird. Grants encounter items: `wallys_lemonade` (Wally), `bonnies_casserole` / `kitten_mittens` (Bonnie).

### New encounter items (public/data/items.json)

`wallys_lemonade`: heals 5 HP base. Conditional: suburbs + defensive scheme = full party heal (999 HP). "It was incredible lemonade."

`bonnies_casserole`: damages party 10 HP base. Conditional: at Paddy's = heal party 60 HP. Conditional: weird scheme = random item. "Charlie thought it was incredible."

Conditional use added to existing weird items: `rat_king_crown` (alley = encounter skip), `huffing_bag` (alley+weird = +50 attack +30 speed), `dumpster_peach` (alley = heal+random_item), `charlie_work_mop` (paddy = +40 attack + party heal), `paint_thinner` (alley+aggressive = double damage).

---

## 2026-12-22 — Explore system wired, multiplayer broadcast

### _resolveExplore fully wired (src/lib/locationMap.js, src/systems/EventSystem.js, src/lib/gameState.js)

Explore is now a real multiplayer event. When any player hits "Stir Things Up" and picks a scheme, the outcome affects the whole group and everyone sees it.

**Flow:**
1. Clicking player picks scheme tag → `_resolveExplore` fires
2. EventSystem evaluates `onExplore` locally (optimistic gold/item update)
3. Client diffs state before/after evaluate → extracts goldDelta, itemGrants, dialogs, chaosTick
4. Sends `explore:resolved` to server
5. Server applies gold/items to DO storage → broadcasts `inventory:sync` to all players
6. Server broadcasts each dialog line as `chat:message` → all players see the story in chat
7. Server broadcasts `chaos:update` → all clients sync chaos counter
8. If event has `encounter` effect → server broadcasts `game:field` → all players launch Field

**Why snapshot + diff instead of parallel client/server event evaluation:** EventSystem lives client-side and already applies effects optimistically to local GS. Diffing state before/after is cleaner than duplicating event logic server-side. Server receives the delta, applies authoritatively, inventory:sync overwrites the optimistic local state.

**What players see:**
- Clicking player: scheme panel → result modal + chat
- Other players: dialog lines appear in chat mid-session, gold/items sync, encounter launches without warning

The surprise is intentional. Someone stirs things up, everyone's suddenly in it. No vote, no warning.

### New effect type: encounter (src/systems/EventSystem.js)
Returns `{ type: 'encounter' }` scene event. Server checks for it in `explore:resolved` handler and broadcasts `game:field` to all clients. No existing events use it yet — hook ready for future event additions.

### Chaos system live (src/lib/gameState.js, src/systems/EventSystem.js, worker/src/gameRoom.js)
`chaosCounts` added to GS initial state. `getChaosLevel` / `setChaosLevel` / `tickChaos` exports. `tick_chaos` and `trigger_boss` effects added to EFFECTS map. `chaosLevel: { gte, lt }` condition matching added to `matchesConditions`. Server maintains authoritative chaos counts in DO storage, broadcasts `chaos:update` on each tick — all clients stay in sync.

`alley_cricket_arrives` will now fire correctly on `onArrive` once chaos reaches 3 — boss fight trigger is wired.

### CHARACTER_NAMES (worker/src/kevin.js)
Lookup map of heroId → display name used when server broadcasts dialog lines as chat messages. Paladin → "Trash Paladin", etc. Chat panel shows the character name as sender.

### socket.js: exploreActions + gameEvents
`exploreActions.resolved()` sends explore payload to server. `gameEvents.onField()` / `gameEvents.onChaos()` let Map.js subscribe to server-pushed game events. Map.js calls `subscribeGameEvents()` on create.

---

## 2026-12-21 — Kevin LLM chat responses

### Kevin replies when addressed (worker/src/gameRoom.js, worker/wrangler.toml)

Kevin now responds when players mention his name in chat. Detection is `/kevin/i` on every incoming `chat:send`. If matched, `scheduleKevinReply()` fires: 1.2–3.2s human-feeling delay, then calls Cloudflare Workers AI (`@cf/meta/llama-3.1-8b-instruct`) with the last 8 chat messages as context, broadcasts the reply as a normal `chat:message`.

`chatHistory` array added to the DO constructor — capped at 20 messages, pushed on every `chat:send` broadcast. Provides Kevin context without exposing anything beyond the current session.

`_kevinReplyPending` flag prevents pile-up if Kevin is mentioned multiple times quickly — only one reply queues at a time. If the AI call fails or returns nothing, Kevin stays silent (graceful fallback; hardcoded line pool still fires on the alarm schedule as before).

**`[ai]` binding** added to `wrangler.toml` — CF Workers AI requires this to expose `env.AI` inside the DO.

**Why CF Workers AI over Claude Haiku:** already on Cloudflare, no extra API key, free tier (10k neurons/day) is sufficient for occasional chat replies. Downside is weaker schema adherence than Haiku, but Kevin's replies are freeform text — schema adherence doesn't matter here.

**Why no Sunny reference in the system prompt:** naming the show makes the LLM mimic catchphrases and quote the IP. Character traits alone (earnest, clueless, unlucky, misses the point, lowercase texting voice) produce the same energy without the parody feel.

### Autonomous background DM — designed, not yet built

Architecture sketched: instead of a live human DM, an LLM fires at key game moments (room creation, arrival, boss kill) with low probability and injects subtle variation — hidden locations, shop item seeds, Kevin quirks, one-off dialog. Each room gets a "run seed" on creation. Players never know if something unexpected is emergent or scripted.

New effect types needed: `reveal_location`, `set_location_state`, `inject_npc`, `show_asset`. Asset system: ~25 pre-generated reusable images categorized by type (location_reveal, encounter, complication, reward, mystery) and variant (dark/light/neutral) — covers infinite events without per-event art.

---

## 2026-12-20 — New mobs, shop overlay, bug fixes, mobile

### New mob sprites (public/assets/, public/data/sprites.json, raw/)
Four new mob types built and wired into Field.js — margaret, maureen, lepercorn, rickety. `MOB_TYPES` now has all five (rat + four new). Sprites generated from raw source art using three Python processing scripts in `raw/`:

- `process_margaret.py` — gray bg removal + 4×2 grid extraction from source PNGs
- `process_new_mobs.py` — boundary-based frame slicing from 1×6 horizontal strips, using JSON configs in `raw/frame_configs/`
- `process_splits.py` — assembles individual pre-split frames from `raw/splits/` into 4×2 sheets with uniform frame canvas across all animations for a mob (fixes the per-sheet frame size mismatch that was causing walk/attack misalignment)

**Why uniform canvas:** original processing gave different frameWidth per animation sheet (walk 472px, attack 479px). Boot.js uses one frameWidth/frameHeight per sprite ID for all sheets — using the per-sheet max meant Phaser sliced walk frames wrong. New script measures max content dims across all animations first, then uses that as the shared frame canvas.

Rickety's attack frames only existed as left-facing source art — `process_splits.py` flips them horizontally to produce a right-facing spritesheet. `mob: true` flag in sprites.json handles the rest (looped anims, walk registration).

### Shop overlay (src/lib/shopOverlay.js, public/game.css)
Full-screen HTML overlay replaces the old Phaser sub-panel shop. Artemis from Always Sunny behind a pixel art counter on the left 60%, scrollable item list on the right 40%.

**Artemis animation:** 3 static frames (shop_artemis_1/2/3.png) generated via OpenArt (GPT Image 2.5 Sunburst base → Nano Banana 2 image2image edits by user, then two animation variants from that). Frames cycle every 2.6s with opacity crossfade — subtle idle animation.

**Sync flow:** `inventoryActions.check(nodeId)` fires before display, awaits `inventory:sync` before rendering. Same pattern after every buy/sell transaction so the display stays current.

**Race-condition-safe sell:** distributed data problem — two players with the same item, one sells while the other has the picker open. Fix: right before `inventoryActions.sell()` fires, re-fetches state via another `check()` + sync await. If the item is gone (qty 0), shows toast "already gone — somebody got there first" and refreshes without selling. Prevents double-sell and stale-state errors.

**Why HTML not Phaser:** scrollable item list with dynamic row count, item icons, and a crossfading background image is much cleaner in HTML/CSS than Phaser containers. Consistent with the existing lobby/login overlay pattern.

### Worker error handling (worker/src/index.js)
Global try/catch wrapped around the fetch handler. Unhandled exceptions now return `{ error: "message" }` JSON 500 instead of an empty 500 body. Previously caused "Unexpected end of JSON input" in the client's `res.json()` call. `api.js` also updated with `safeJson()` helper — gracefully handles empty/non-JSON responses with a fallback `{}`.

### Chat avatar heroId (src/lib/ably.js, src/scenes/Map.js)
`ably.js` now stores `_heroId` and exposes `presence.setHero(heroId)` — calls `channel.presence.update({ username, heroId })`. `updateLocation()` also includes heroId so it persists through location changes. Map.js calls `presence.setHero()` on create. chatPanel.js was already reading `m.data?.heroId` from presence — fix was purely on the publish side.

### Schema sync (worker/schema.sql)
`kevin_greeted INTEGER DEFAULT 0` added to rooms table. Column had been added locally via ALTER TABLE but was missing from schema.sql — fresh `wrangler d1 execute` would have created rooms without it, breaking the Kevin cron.

### Mobile landscape (public/game.css)
`@media (max-height: 500px)` rule shrinks panel padding, font sizes, room code display, buttons, inputs. Overlay gets `overflow-y: auto`. Prevents login/lobby panels from overflowing viewport on landscape phone. Phaser canvas was already correctly configured (`Scale.FIT + CENTER_BOTH`).

### Lobby copy
"Start a New Bit" → **"Start a New Hustle"** (CTA was too cryptic even for Sunny fans — "bit" reads as comedy bit, not game session). "or join one already in progress" → **"or crash one in progress"** (shorter, more Sunny).

### Loose ends noted for next session
- `_resolveExplore` still a placeholder (launches Field); EventSystem + events.json are ready, wire-up pending
- `tick_chaos` and `trigger_boss` effect types not yet in EventSystem EFFECTS map
- Global chat tab (cross-room) — still backlog

---

## 2026-12-18 — Explore system, scheme redesign, gameplay loop

### Scheme panel moved to explore (src/scenes/Map.js, src/lib/locationMap.js, public/data/map.json)
Scheme panel no longer fires before travel. Travel is now instant — click a node, go. Instead, scheme fires when you hit "Stir Things Up" at a location: location panel closes → scheme panel → scheme tags color the encounter.

**Why:** picking a scheme before you know what you'll find is backwards. The Sunny formula is: show up, see the situation, THEN decide your angle. Scheme at explore makes it a motivated choice ("we're going to blackmail them") rather than an abstract pre-trip toggle. Also removes the awkward timer-staring-at-map moment.

**Explore hotspot** added to The Alley, The Mall, The Suburbs, Ocean Shore. `action: "explore"` in map.json. `_doExplore()` in locationMap.js: closes panel, opens scheme, then `_resolveExplore()` (currently launches a Field encounter as placeholder — full event pool next).

**Explore event pool (not yet built):** `_resolveExplore()` will call `EventSystem.evaluate('onExplore', { nodeId, schemeTag })`. Events use `trigger: "onExplore"` and `schemeRequired` condition to unlock scheme-specific options. See CONTENT_GUIDE.md for schema.

### Gameplay loop design decisions
Boss-per-location design chosen: each location has a "field boss" — recurring Sunny character who shows up after enough explore events escalate things. Alley → Cricket, Mall → The Lawyer, Suburbs → Mac's Mom, Wildwood → Da' Maniac, Dairy → Milk Brothers (existing). Explore events accumulate a hidden chaos counter; enough escalation spawns the boss.

---

## 2026-12-18 — Trash mob sprites, death system, mouse controls, gang name, art

### Sprite-based trash mobs (src/scenes/Field.js, public/data/sprites.json)
Replaced placeholder circles with proper animated sprites. Mobs now have walk, attack, and death animations driven by sprites.json. `mob_rat` is first type. `MOB_TYPES` array makes adding new types one line.

Mob behavior: walk animation toward nearest active player, flip when `mob.x > target.x` (sprite faces right by default). Within 55px: switch to looping attack anim, halt movement, deal contact damage. Knocked back past range → resumes walk. Kill → death anim plays once, 200ms hold, then destroy.

**Why:** circles were placeholder. The sprite system already supported spritesheets — extending it for mobs with `mob: true` flag + `walkFile`/`deadFile` fields was minimal code. `mob: true` makes all anims loop, correct for mobs.

### Death animation system (src/scenes/Field.js, src/actors.js, src/scenes/Boot.js)
Players and mobs now have death animations. When a character hits 0 HP: `downPlayer()` plays `id:defeated` anim once (using `id_dead` texture), waits 1s, fades to alpha 0. Body disabled immediately. Downed characters ignored by mobs and by animation updates.

Local player death → 2800ms delay then `exit(false)` (enough time to see the anim). Kevin/others down → fight continues. Win → all downed members revive at 1 HP.

Furlord has alternate attack sheet (`furlord-attack2.png`) — 30% chance to fire instead of normal attack. `altFile` field in sprites.json, registered as `id:attack2` anim.

`play()` in actors.js simplified — removed manual `setTexture` pre-switch. Phaser auto-switches texture via each AnimationFrame's `textureKey`. Cleaner and handles multi-texture anims correctly.

**Why:** death feedback was completely absent. `downPlayer` → `_vanishPlayer` gives clear visual signal without destroying the object (still needed for HP sync in `exit()`). `deadFrames` field handles sheets with non-8-frame counts (rat dead = 10 frames).

### Victory/defeat paintings (src/scenes/Field.js, public/assets/)
Two Frank Frazetta-style oil paintings generated via OpenArt GPT Image 2.5 Sunburst with all 7 character sprites as references + Sunny actor likeness anchors (Charlie Kelly, Mac McDonald, etc.). Win = triumphant gang on rain-slicked street. Loss = everyone humiliated, arguing, blaming each other, Frank sitting in puddle still eating the ham.

`exit()` fades in the painting full-screen, 45% dark overlay, text at bottom, holds 2200ms then transitions.

**Why:** silent cut after encounter felt broken. Full-screen art makes the win/loss moment land.

### Mouse controls (src/scenes/Field.js)
Replaced virtual joystick with direction-latch mouse input. `pointermove` computes mouse velocity direction (threshold 4px); character accelerates in that direction and holds it. Direction clears 300ms after mouse stops moving — physics drag decelerates naturally. Click restarts attack animation from frame 0.

**Why:** joystick was touch-first, felt wrong on desktop. Direction-latch is more natural: swipe to set heading, stop moving to decelerate. Click-to-attack gives intentional combat feel.

### Player downed → gang name chat box (src/lib/chatPanel.js, public/game.css)
Gang name box added to chat panel (between header and presence chips). Click to edit inline, confirms on Enter/blur/Escape to cancel. Saves to `localStorage` as `tp_gang_name`. On set: broadcasts `/gang:name` via chat; all clients intercept prefix, update display, suppress raw message, show system line `"X named the gang 'Y'"`.

**Why:** wanted a named gang moment. Syncing via the existing chat channel (intercepted prefix) avoids any new backend message types.

### Boot.js loading line
"Mac is protecting the gang" → "Mac is performing an ocular pat-down." More Sunny, more accurate.

---

## 2026-12-17 — Scheme panel UX, party sprites, UI polish, gold HUD

### Scheme panel (src/lib/schemePanel.js) — full rewrite
- **Timer bar:** full-width animated bar shrinks L→R over 15s. Starts green, turns yellow at 10s, red at 5s. Replaces the small dim timer text.
- **Default selection:** first tag pre-highlighted on open. If timer expires, picks the highlighted tag and travels — player always gets a scheme.
- **Cancel:** renamed from "skip". Cancel closes the panel and stays put (no travel). Timer expiry = travel with selected scheme.
- **Description area:** hovering a tag button shows a one-line description of what that scheme type does. Clears back to default-selected description on mouse out.
- **Text colors:** all dim purple text lightened across dialogs (`#3a2a5a`/`#5a4a7a` → `#7a6a9a`/`#8a7aaa`). Applies to scheme panel, vote dialog, inventory panel, locationMap confirms, shop.

### Party sprites on map (src/scenes/Map.js)
Replaced plain green circle with a `Phaser.GameObjects.Container` holding tiny scaled-down character sprites (`id_static` texture at scale 0.16). Hero + Kevin appear as a small group walking the path. Falls back to colored circles if textures aren't loaded. Ground ring (pulsing green) kept as a scene-level object alongside the container.

Solo play: Kevin sprite only shown if `roomCode` is set. No roomCode = solo = one sprite.

Travel speed: `STEP_MS` 600 → 1100ms per waypoint step (slower, more legible movement).

### HUD gold display (src/scenes/HUD.js)
Gold amount (`$240`) shown to the right of the dumpster icon. Polls `GS.getGold()` in `update()` — updates the moment gold changes with no event wiring needed.

### Shop layout fix (src/lib/locationMap.js)
Price and BUY button were colliding at the same vertical position. Fixed: price at top-right (`rowY+10`), BUY at bottom-right (`rowY+58`) of each 70px item row. No overlap at any screen size.

### Chat join notifications (src/lib/chatPanel.js)
Presence updates now detect new arrivals. First update silently seeds the known-member set (no noise on load). Any subsequent new member (Kevin or real player) appends an italic system line: *"Kevin joined the gang."* Kevin's normal `rejoin` chat line still fires 0–6 min later as usual.

---

## 2026-12-17 — Mobile touch, docs, commit

### Mobile touch targets
All interactive elements audited and fixed:
- **Hotspot dots** — 14px visual circle replaced with 48×48 invisible Zone on top. Dot stays visual-only. Touch lands reliably anywhere near the dot or label.
- **Confirm modal buttons** ("Do it." / "Never mind.") — font 14, padding {x:16, y:12} → ~48px tall target
- **Shop BUY/TAKE** — padding {x:10, y:8}, vertically centered in row
- **Scheme panel tag buttons** — height 32→44px, panel height adjusted
- **Scheme skip button** — padding {x:20, y:12}
- **Battle action menu** — padding {x:8, y:6} on each action text
- **Inventory USE/SELL/DROP** — font 12, padding {x:10, y:10}, vertically centered in row
- **Drop confirm YES/NO** — same padding, vertically centered
- **Close ✕ buttons** — font 18, padding {x:10, y:8} (previous session)
- **Dumpster BAG button** — 54×54 image with 62×62 backing (previous session)

Rule going forward: minimum 44px touch target on any interactive element. Phaser text with `padding: {x:10, y:10}` on font 12-14 hits this reliably.

---

## 2026-12-17 — Location map, HUD, farming, items, loading screen, polish

### LocationMap (src/lib/locationMap.js)
Replaced the button-list LocationPanel with a spatial hotspot system. Clicking a node opens the location background image (top-down pixel art) with pulsing dots at defined positions. Each dot click shows a confirm modal ("Do it." / "Never mind.") before executing. Shop opens as a sub-panel. Hit the Road at the bottom.

**Why:** "Locations as evolving places" needs spatial UI, not a menu. Hotspot positions in `map.json` (`hx`/`hy` normalized 0–1) so they're tunable without code changes. Sets up the mini-game slot pattern — any new activity at a location = new hotspot entry in map.json.

### HUD scene (src/scenes/HUD.js)
Persistent top-level Phaser scene. Launches from Map.create() once, never stops. Renders over Field, Battle, and Map. Dumpster icon button (bottom-left, 54px, purple backing) opens the inventory panel without pausing anything underneath. Battle routes item use back through `item:used` event — fight keeps running.

**Why:** The user wanted a bag that's always accessible, doesn't pause trash mob fights. HUD scene stacked on top of all other scenes is the clean Phaser answer. No per-scene bag buttons, no pause logic needed.

### Installation farming — return events with item grants
`returnEvents` array on each installation def. On collect, roll one event by weight. Multiplier (0–2.2×) on base income. `itemGrants: [ids]` on events that yield items. Modal shows what happened before refreshing the panel. Hardcoded content is fully configurable via `installations.json` — no code change to add new outcomes.

**Paddy's bar shift events:** bar ran fine (Wolf Cola), great night (beer ×2), fire (trash bag), monkey (kitten mittens), health inspection, Frank's friend tab, Cricket in back (beer), Dennis showed up (spray tan).

**Frank's Dairy events:** normal ops (Wolf Cola), bulk order, milk went bad, Kevin's cow incident (Fight Milk), health dept, McPoyle tourism (McPoyle Milk ×2), Fight Milk production (×2), Fight Milk sold well (case), cows with opinions, Frank tried to expand.

### New Sunny items
Wolf Cola, Green Man Suit, Kitten Mittens, McPoyle Milk, Fight Milk, Fight Milk Case — all with icons generated via OpenArt, sell prices per location, return chances, and return chance formula: `base × (1 - sellPrice/100)` so high-value items get stolen more.

### Character mapping correction
Previous mapping was wrong. Correct: Charlie=`paladin`, Mac=`deacon`, Dee=`bard`, Dennis=`godling`, Frank=`baron`/`furlord`, Cricket=`cleric`. Fixed in CLAUDE.md, CONTENT_GUIDE.md, events.json (suburbs_selfish → targets godling), installations.json (bar shift requiresCharacter: paladin).

### Map node visual states
Current node: gold glow pulsing. Reachable: expanding pulse ring (stops while panel open). Others: dimmed. `updateNodeStates()` called on arrive, panel open/close, create. Dynamic import of LocationSystem.getReachable() per update.

### Map pin on current node
Removed top location label. Gold triangle+circle pin drawn above current node circle, redraws on arriveAt(). Clean, spatial.

### Location presence in chat
Players show `"(in Paddy's Pub)"` in presence chips while at a location. Clears while traveling. `presence.updateLocation(name)` calls Ably `channel.presence.update()`. CSS `.presence-loc` italic dimmed style.

### Scheme panel (src/lib/schemePanel.js)
15s optional window fires after vote resolves, before travel. Five tag buttons + skip. Countdown timer. Auto-skips on timeout. Locks scheme to destination on pick. Travel starts either way.

### Dead.js
Party wipe scene. Random Sunny death line. Lists fallen heroes. Rejoin costs $50 (heals party). Bail goes back to Select. Kevin's last words.

### Bug fixes
- Boss win → `checkTransition(bossId, 'boss_cleared')` in Battle.js finish()
- Gold sync: `_serverSynced` flag prevents init() overwriting server inventory state
- Close button touch targets: font 18 + padding {x:10,y:8} across all panels

### Loading screen (Boot.js)
Dark background, TECHNOPACALYPSE title in gold, "Doing a bit." subtitle, thin gold progress bar, character messages cycling every 1.5s (12 Sunny-flavored lines), Kevin's "ok im here. what did i miss" fades in on complete.

---

## 2026-12-17 — Inventory, location panels, event system, assets

### Server-side inventory (gameRoom.js, socket.js, gameState.js)

Moved inventory from client-only Phaser registry to DO storage. Server is now authoritative; all clients receive `inventory:sync` on connect and after every action. Kevin steals directly from server state.

**Why server-side:** multiplayer inventory was desyncing — any player could act on stale state. Kevin's steal mechanic requires server visibility into the bag. With server authority, every player sees the same bag instantly.

**Sell prices per location:** `items.json` defines `sellPrices: { nodeId: price }`. Item with no price at a location can't be sold there. Reflects the Sunny logic — rum ham is worth more at Wildwood (ocean, Frank energy) than at a suburban strip mall.

**Return chance formula:** `effectiveChance = baseChance * (1 - sellPrice/100)`. Expensive items get stolen more. A rum ham sold at Wildwood ($65) has 12% return chance. A beer dropped in the alley ($5) has 55%. Stored in `locationItems` per node in DO storage. Rolls on next visit via `inventory:action { action: 'check' }`.

**Drop confirm:** inline confirm in inventory panel (no scene change). "drop [item]? gone forever. YES / NO". Drop puts item into `locationItems` with no gold change, high base return chance (0.5).

---

### Location + event system (src/systems/)

Built four systems as pure data-driven modules:

- **EventSystem.js** — condition matching hub. `evaluate(trigger, context)` scans `events.json`, matches conditions (nodeId, locationState, schemeTag, complication, hasInstallation), applies effects, returns scene events (dialog/notify) for caller to handle visually. Effects are a plain object map — adding new types is one line.
- **InstallationSystem.js** — ticks income per travel step, rolls complication chances. `setup()`, `collect()`, `getAvailable()`.
- **LocationSystem.js** — state transitions (`active → cleared → controlled`), reachable node lookup.
- **SchemeSystem.js** — tag accumulation, `lockToDestination()` when travel confirmed.

**Why data-driven:** wanted LLM-generatable content later. `events.json` rows + a schema validator = Claude Haiku can generate new events without touching code. See `CONTENT_GUIDE.md`.

**Scheme outcome mechanic:** no success roll. Tag + location state = event. Deterministic, readable, and easy to extend. The surprise is in which tags the party picked, not a dice roll.

---

### Location panel + shop (src/lib/locationPanel.js)

Panel framework drives all location interactions:

- Opens automatically on arrival and on clicking current node
- Actions determined by `buildActions(node, locationState)` — no special-case code per location
- `NODE_INSTALLATIONS` maps nodeId → installation type for setup/collect buttons
- Shop shows standard items + "found here:" section for returned locationItems
- Background strip uses `bg_[nodeId]` texture if loaded, falls back to dark rectangle

**Why panel not scene:** avoiding scene transitions for every location interaction. Panel sits at depth 10, chat stays visible right, map partially visible behind. Faster feel, easier to dismiss.

---

### Inventory panel (src/lib/inventoryPanel.js)

Persistent `[ BAG ]` button on Map (bottom-left) and battle panel (bottom-right corner). Single class, context-aware:

- `mode: 'map'` — USE, SELL (if priced at current node), DROP (with confirm)
- `mode: 'battle'` — USE (triggers `onUse` callback, Battle.js applies effect to local party)

Sell and drop both send to server, triggering `inventory:sync` to all clients. Other players see the bag shrink with no announcement — intentional. If someone notices, they notice.

---

### Kevin theft (worker/src/kevin.js, worker/src/gameRoom.js)

Kevin has a 15% chance per alarm tick to steal a random item. Theft is server-side only — item removed from DO storage, `inventory:sync` broadcast. No client notification of the theft itself.

Kevin confesses 2–5 minutes later via chat with a sincere, earnest apology and an absurd excuse. Confession lines are item-specific where possible (rum ham, beer, spray tan, blowout, trash bag) with a pool of generic weird excuses for unknown items.

**Why silent theft:** fits the Waitress character. The discovery is the moment — someone goes to use the rum ham and it's gone. Kevin's confession arrives later, unprompted, full of regret and a weird reason involving his dog or landlord.

---

### Assets (OpenArt — GPT Image 2.5 Sunburst)

Generated 11 assets, 110 credits total:

**Location backgrounds (6):** top-down pixel art, 2:3 portrait, used as dimmed strip behind location panel. Perspective chosen to match the game's top-down map view — side-view bar would be a different genre.

**Item icons (5):** 1:1 square pixel art icons for shop/inventory rows. `icon` field added to `items.json`; Boot.js loads `icon_*` as plain images (same path as `bg_*`).

Files go in `public/assets/` per naming in `sprites.json`. Panel falls back to no-icon if texture not loaded — won't crash on missing files.

---

### Map loop design (CLAUDE.md, not yet fully built)

Documented the intended loop: panel opens on arrival, "Hit the Road" closes it and enables voting, vote consensus triggers travel, travel ticks installations and rolls encounters. Field nodes open panel with flavor text only. Boss nodes skip panel and auto-launch battle.

Open design questions still pending: solo play voting, scheme phase timing, town panel vs. mini-scene decision.

---

### Secret/dynamic locations (CLAUDE.md, not yet built)

Design note: `hidden: true` nodes skipped in `drawMap()`, revealed by `reveal_location` effect or server-pushed `map:add_node` message. Cricket's Corner unlocks after clearing The Alley. Admin can inject locations live per room.

---

## Prior — 2026-12-17 initial commit (595cde7)

Initial codebase: Phaser 3 scaffold, Boot/Login/Lobby/Select/Map/Field/Battle scenes, actor system, Ably real-time, basic Kevin bot, map data, hero/boss/item JSON, sprite system.
