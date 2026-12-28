# Technopacalypse — Architecture Map

---

## Stack at a glance

```
┌─────────────────────────────────────────────────────────────────┐
│                    BROWSER                                        │
│                                                                   │
│  Phaser 3 canvas          HTML overlays                          │
│  (scenes, sprites)        (chat, shop, bag, carousel)            │
│        │                        │                                 │
│        └──────────┬─────────────┘                                │
│                   │                                               │
│           src/lib/api.js          src/lib/ably.js                │
│           (REST calls)         (real-time events)                │
└───────────────┬───────────────────────┬─────────────────────────┘
                │ HTTPS                 │ WebSocket (Ably)
                ▼                       ▼
┌─────────────────────────┐   ┌─────────────────────────┐
│   Cloudflare Worker     │   │        Ably Cloud        │
│   (index.js)            │   │   channel: room:CODE     │
│                         │──▶│   (subscribe/publish)    │
│  auth  inventory        │   └─────────────────────────┘
│  rooms battle           │             ▲
│  votes kevin            │             │ ablyPublish()
└───────────┬─────────────┘             │
            │                           │
            ▼                           │
┌─────────────────────────┐             │
│   Cloudflare D1         │   Worker publishes to Ably
│   (SQLite)              │   after every D1 mutation.
│                         │   All room members get sync.
│  users   rooms          │
│  votes   room_gold      │
│  room_inventory         │
│  shop_stock             │
│  battle_sessions        │
│  battle_picks           │
└─────────────────────────┘
```

**Auth:** PBKDF2 (Web Crypto) + hand-rolled HS256 JWT → `localStorage` as `tp_token`. All non-auth routes verify JWT.

**Real-time:** Ably (`@ably/pubsub-device` in browser, Ably REST from Worker). One channel per room: `room:CODE`. Browser subscribes; Worker publishes after every server mutation.

**Deploy:** auto on merge to `main`. Frontend → Cloudflare Pages (`technopacalypse-app`). Backend → Cloudflare Workers (`technopacalypse`). Manual: `npm run build && npx wrangler pages deploy dist` / `cd worker && npx wrangler deploy`.

**Dead code (not removed):** `socket.js` `connect()` never called. `gameRoom.js` no binding, no route. Everything now goes through REST + Ably.

---

## Scene graph

```
  Boot ──────────────────────────────────────────────────────────────────────────────
   │  loads sprites.json, registers all anims
   ▼
  Login ─── register/login ──→ JWT ──→ Lobby ──→ Select (hero carousel)
                                                     │
                               ┌─────────────────────┘
                               ▼
                    ┌─────── Map ◄──────────────────────────────┐
                    │  world map, travel,                        │
                    │  votes, encounters,                        │  resume after fight
                    │  shop, scheme, chat                        │
                    │                                            │
                    ├─────── Field ──────────────────────────────┘
                    │  real-time brawl                (encounter mid-travel or standalone)
                    │  GET READY countdown
                    │  joystick + attack button
                    │  mob physics + kill sharing
                    │
                    └─────── Battle ──────────────────────────→ Dead
                       turn-based boss fight                      │
                       each player picks own action               ├─ Rejoin ($50, stay)
                       Worker resolves rounds                      ├─ Crawl to Paddy's
                       20s timer per round                        └─ Bail → Select

  ════════════════════════════════════════════════════════════════════════
  HUD  (persistent Phaser scene layered above everything — never pauses)
  ════════════════════════════════════════════════════════════════════════
       dumpster bag button │ gold display │ routes item:used to Battle
```

**Boot.js** — preloads all spritesheets/images driven by `sprites.json`. Registers all Phaser animations. Transitions to Login.

**Login.js / Lobby.js / Select.js** — auth (register/login), room create/join, hero pick. JWT + roomCode to localStorage. Hero picker is a full-screen HTML carousel (`heroCarousel.js`) on all screen sizes; desktop gets landscape split layout with stat bars.

**Map.js** — the hub. World map, travel voting, waypoint movement, encounter rolls, location panel, scheme panel, chat. On create: fetches current inventory from `/api/inventory`, subscribes to `inventory:sync`. Launches Field (encounter) or Battle (boss) as child scenes, wakes itself on return.

**Field.js** — real-time trash mob brawl. Opens with "GET READY!" → 5→4→3→2→1 countdown. Virtual joystick + attack button (`joystick.js`). Physics-based with high chaos constants (low drag, high bounce, strong knockback). Frame-based attack damage window (first 75% of anim = active hit, last 25% = recovery bump). In multiplayer: broadcasts position at 10fps, shares mob kills via `field:hit`, renders remote player sprites. Win/lose paintings on exit.

**Battle.js** — turn-based boss fight. Single-player: runs locally (unchanged). Multiplayer: each player controls their own hero; Worker resolves rounds via `/api/battle/pick`; 20s pick timer auto-submits if player doesn't respond; `battle:round` Ably event drives all animations and HP updates. Item use via HUD routes through `item:used` event. Emits `bossDefeated` to EventBus on win.

**Dead.js** — party wipe. Rejoin ($50, full heal, stay in place) / Crawl to Paddy's (tiered cost) / Bail (full reset).

**HUD.js** — persistent Phaser scene stacked on top of everything. Dumpster bag button opens inventory panel. Gold display polls GS.getGold() every frame. Never pauses underlying scenes.

---

## Frontend: lib + systems

```
src/
├── actors.js              makeActor(), play(), placeActor(), resizeActor()
├── scenes/                (see Scene graph above)
└── lib/
│   ├── gameState.js       client GS: party HP, gold, inventory, shopStock, locationStates, chaos, schemes
│   ├── api.js             fetch wrapper (auth, rooms, inventory, battle)
│   ├── ably.js            Ably client: chat, votes, presence, inventory, battle, field events
│   ├── socket.js          ⚠️ DEAD — WebSocket wrapper, connect() never called
│   ├── joystick.js        virtual joystick + attack button (desktop drag + right-click / mobile touch)
│   ├── heroCarousel.js    full-screen hero picker (HTML overlay, all screen sizes)
│   ├── locationMap.js     hotspot UI — location background + dot overlay, action dispatch
│   ├── schemePanel.js     15s countdown scheme picker, fires at explore not travel
│   ├── shopOverlay.js     full-screen HTML shop (Artemis bg, buy/sell via /api/inventory/action, Ably sync)
│   ├── inventoryPanel.js  HUD bag: USE (optimistic local + background API) / SELL/DROP
│   ├── socialEncounter.js HTML overlay for NPC encounter modal (portrait + choices)
│   └── chatPanel.js       real-time chat, presence chips, gang name, mobile bottom-sheet
└── systems/
    ├── EventSystem.js     pull model: evaluate(trigger, context) → scan events.json, apply effects
    ├── EventBus.js        push model: emit(signal, ctx) → fire all reactTo handlers
    ├── LocationSystem.js  state transitions (undiscovered→active→cleared→controlled)
    ├── InstallationSystem.js tick income per travel step, roll complications
    ├── SchemeSystem.js    tag accumulation, lockToDestination
    └── ItemSystem.js      resolveItemUse(itemDef, useContext) — conditionalUse matching
```

### GameState (src/lib/gameState.js)

Client-side module. `applyInventorySync({ inventory, gold, locationItems, shopStock })` overwrites those fields from server — called on join and on every `inventory:sync` Ably event. Everything else (locationStates, chaos, schemes, partyEffects) is local only.

```js
{
  gold, inventory: [{ id, qty }],
  shopStock: { rum_ham: 1 },      // from server — Infinity if no limit
  locationItems: { wildwood: [{ id, qty }] },
  currentNode, gameTick,
  locationStates: { paddy: 'controlled', alley: 'active', ... },
  installations: { dairy: { type, startedAt, level, complications[] } },
  activeScheme: { tags[], resolveAt },
  partyEffects: [{ type: 'stat_buff'|'temp_member', ... }],
  triggeredEvents: ['kevin_adopts_cow', ...]
}
```

---

## Backend: Cloudflare Worker

```
worker/
├── wrangler.toml          CF config, D1 binding (DB), [ai] binding for Kevin LLM
├── schema.sql             All D1 tables + Kevin seed row
└── src/
    ├── index.js           Worker entry — route dispatch, JWT verify
    ├── auth.js            register/login: PBKDF2 hash, JWT sign/verify
    ├── ably.js            ablyPublish() / ablyPresence() helpers (REST, requires clientType=server)
    ├── inventoryHandler.js  buy/sell/use/drop/check → D1 → broadcast inventory:sync
    ├── battleHandler.js   start/pick/state → D1 → resolve rounds → broadcast battle:round
    ├── kevinCron.js       Kevin cron (every 2 min): idle chatter, vote line, greeting
    ├── kevinReply.js      Kevin LLM reply on mention — CF Workers AI gemma-4-26b-a4b-it
    ├── kevin.js           Kevin bot lines by context
    └── gameRoom.js        ⚠️ DEAD — Durable Object, no binding, no route
```

### D1 schema (all tables)

| Table | Key columns | Purpose |
|---|---|---|
| `users` | id, username, pass_hash, salt | auth |
| `rooms` | code, created_by, kevin_greeted | room registry |
| `votes` | room_code, user_id, node_id | travel votes per room |
| `room_gold` | room_code, gold | shared party gold |
| `room_inventory` | room_code, item_id, qty | shared party bag |
| `room_location_items` | room_code, node_id, item_id, qty | sold-then-returned items per location |
| `shop_stock` | item_id, qty | global limited-stock items (rum_ham: 1) |
| `battle_sessions` | room_code, boss_id, round, boss_hp, party_hp JSON, session_data JSON, status | active boss fight |
| `battle_picks` | room_code, round, user_id, hero_id, action | per-round picks (cleared after resolution) |

**Schema migration:** `cd worker && npx wrangler d1 execute technopacalypse --remote --file=schema.sql`. All statements are `IF NOT EXISTS` / `OR IGNORE` — safe to re-run.

---

## Live messages (Ably)

All on `room:CODE` channel. Browser subscribes; Worker publishes.

| Event | Published by | Payload |
|---|---|---|
| `chat:message` | browser directly, or Worker for Kevin | `{ userId, username, text, ts }` |
| `vote:update` | Worker | `{ votes: {userId→nodeId} }` |
| `vote:resolved` | Worker | `{ nodeId }` |
| `inventory:sync` | Worker (after every mutation) | `{ inventory, gold, locationItems, shopStock }` |
| `battle:start` | Worker | `{ bossId, bossHp, bossMax, roster[] }` |
| `battle:picked` | Worker | `{ userId, heroId }` — who's ready, not what they picked |
| `battle:round` | Worker | `{ partyActions[], bossMove, hpAfter, log[], won, lost, goldReward }` |
| `battle:end` | Worker | `{ result, goldReward, message }` |
| `field:move` | browser | `{ heroId, x, y }` — position at ~10fps |
| `field:hit` | browser | `{ mobId }` — player-initiated mob kill |
| `field:clear` | browser | `{}` — all mobs dead, exit |
| presence | browser | `{ username, heroId, location, hp }` |

---

## Shared inventory

```
  SHOP BUY
  ────────
  Player clicks BUY
       │
       ▼
  POST /api/inventory/action { action:'buy', itemId, price }
       │
       ▼
  Worker:  UPDATE room_gold  SET gold = gold - price  WHERE gold >= price  → 0 rows? reject
           UPDATE shop_stock SET qty  = qty  - 1      WHERE qty  > 0       → 0 rows? refund + reject
           INSERT/UPDATE room_inventory
       │
       └──▶ ctx.waitUntil → ablyPublish inventory:sync → ALL room members
                                                              │
                                              GS.applyInventorySync()  ◄──── shop re-renders

  BAG USE / SELL / DROP  (optimistic)
  ───────────────────────────────────
  Player taps USE
       │
       ├─▶ GS.useItem() immediately  (feels instant)
       │
       └─▶ POST /api/inventory/action { action:'use' }  (background, no await)
                │
                └──▶ inventory:sync → all clients confirm
                     (race: second player same item → UPDATE qty-1 WHERE qty>0 → 0 rows → sync corrects)
```

**Limited stock:** `shopStock` field in `items.json` → tracked in D1 `shop_stock`. `restocks: false` stays depleted until manually reset via wrangler. Currently: `rum_ham: 1`.

---

## Multiplayer boss fights

```
  ┌─────────────────────────────────────────────────────────────────────────┐
  │                      BOSS FIGHT ROUND LIFECYCLE                          │
  └─────────────────────────────────────────────────────────────────────────┘

  Player 1 arrives      Player 2 arrives
  at boss node          at boss node
       │                     │
       ▼                     ▼
  POST /api/battle/start   POST /api/battle/start
  (creates session)        (session exists → returns current state)
       │
       └──▶ ablyPublish battle:start { bossId, bossHp, roster }
                 │
                 ▼ (all players receive)
       ┌─────────────────────────────────┐
       │  PICK PHASE  (20s countdown)    │
       │                                 │
       │  Player 1: [Attack] [Dodge]     │
       │             [Ability] [Guard]   │
       │             [Be a Dick]         │
       │  Kevin:    (auto-picked later)  │
       └─────────────────────────────────┘
              │                   │
              ▼                   ▼
       POST /api/battle/pick   POST /api/battle/pick
       { action, heroId }      { action, heroId }
              │                   │
              └───────┬───────────┘
                      │  (both picked → all present players done)
                      ▼
              Worker _resolveRound():
                 1. Apply party picks (Attack/Ability/Guard/Be a Dick)
                 2. Kevin's random pick (Attack-weighted)
                 3. Boss picks weighted random move
                 4. Calculate all damage / heals
                 5. UPDATE battle_sessions (boss_hp, party_hp, round+1)
                 6. DELETE battle_picks for this round
                      │
                      └──▶ ablyPublish battle:round { partyActions, bossMove,
                                                      hpAfter, log, won, lost, goldReward }
                                 │
                                 ▼ (all players receive)
                       Animate actions + update HP
                       ──────────────────────────
                       Round done? → new PICK PHASE
                       Won?  → battle:end + finish()
                       Lost? → battle:end + finish()

  Timer expires without pick → client auto-submits random action
  Single-player (no roomCode) → turn() runs entirely local, unchanged
```

---

## Field multiplayer (trash mobs)

```
  Player A (local)                 Player B (remote)
  ────────────────                 ─────────────────
  Moves hero                       Moves hero
      │                                │
      ▼ 100ms interval                 ▼ 100ms interval
  field:move { heroId, x, y } ──▶  Ably  ◀── field:move { heroId, x, y }
      │                                │
      ▼                                ▼
  (ignored, own broadcast)      Semi-transparent sprite
                                 updated each message

  Player A hits mob #abc
      │
      ▼
  killMob(mob, fromLocal=true)
      │
      ├─ mob.isDying = true  (local, immediate)
      │
      └──▶ field:hit { mobId:'abc' } ──▶ Ably ──▶ Player B
                                                        │
                                                 killMob(mob, fromLocal=false)
                                                 (isDying guard prevents double)

  kills >= target on any client
      │
      └──▶ field:clear ──▶ Ably ──▶ all clients exit
```

---

## Kevin (bot)

Kevin is a real D1 user row (`id: 'kevin-bot'`). Never authenticates. Server speaks for him via Ably.

- **Cron** (every 2 min via `wrangler.toml`): `kevinCron.js` — first message in room uses `rejoin` lines, idle chatter at ~35% per tick
- **Vote line** ~2s after consensus resolves (`resolveVote()` in index.js via `ctx.waitUntil`)
- **LLM reply** when `/kevin/i` in chat: `POST /api/kevin/mention` → `kevinReply.js` → 1–3s delay → CF Workers AI `@cf/google/gemma-4-26b-a4b-it` → reply or canned fallback. One reply at a time per room.
- **Field.js:** AI wander logic — targets mobs 65% of the time, random wander 35%. All local.
- **Battle.js:** Worker picks his action each round (Attack-weighted random).
- **Presence:** appears in Ably presence list normally — never flagged as bot to clients.

---

## Map loop

```
  ┌─────────────────────────────────────────────────────────┐
  │  MAP (idle)                                              │
  │                                                          │
  │  ● current node (gold glow)                             │
  │  ○ reachable nodes (pulsing)                            │
  │  · other nodes (dimmed)                                 │
  └──────────────┬──────────────────────────────────────────┘
                 │
     ┌───────────┴────────────┐
     │                        │
  tap current              tap reachable
  node                     node
     │                        │
     ▼                        ▼
  LocationMap opens        POST /api/vote
  (hotspot UI)             → vote:update → Ably → all players
     │                        │
     ├── shop ──────────────  └── consensus (all present agree)
     │   ShopOverlay HTML          │
     │   /api/inventory/action     ▼
     │   Ably sync            Kevin quip (~2s)
     │                             │
     ├── rest ─────────────────────▼
     │   heal party           TRAVEL BEGINS
     │                             │
     ├── explore                   └── per waypoint step:
     │   SchemePanel (15s)              ├── gameTick++
     │   → EventSystem                 ├── InstallationSystem.tick()
     │     'onExplore'                 ├── roll encounter
     │   → result modal                │       └── hit → Field scene
     │                                 │             └── Map.resumeTravel()
     ├── discover (hidden spot)        │
     │   EventSystem                   └── arrive at destination
     │   'onDiscover'                        │
     │   → result modal                      ▼
     │                               EventSystem 'onArrive'
     └── install/collect             → location panel opens
         InstallationSystem          → chaos? → trigger_boss
```

---

## Sprite system

All driven by `public/data/sprites.json`.

| Field | Loads as | Registers as |
|---|---|---|
| `file` | `id` spritesheet | `id:attack` anim |
| `staticFile` | `id_static` image | idle (setTexture in play()) |
| `deadFile` | `id_dead` spritesheet | `id:defeated` anim (once) |
| `altFile` | `id_alt` spritesheet | `id:attack2` anim (once) |
| `abilityFile` | `id_ability` spritesheet | `id:ability` anim (once) — plays when player picks Ability in boss battle |
| `walkFile` | `id_walk` spritesheet | `id:walk` anim (loop) |
| `walkRightFile` | `id_walk_right` spritesheet | `id:walk_right` anim (loop) |
| `attackRightFile` | `id_attack_right` spritesheet | `id:attack_right` anim (once) |

**mob: true** — all anims loop. **Scale hierarchy:** heroes 320×320 scale 0.3 (96px). Named mobs 320×320 scale 0.5 (160px). Trash mobs scale 0.2–0.4. Bosses scale 2–4. **Origin:** always (0.5, 1).

---

## Data files (`public/data/`)

| File | Purpose |
|---|---|
| `sprites.json` | Sprite config — files, frame sizes, scale, anim ranges |
| `heroes.json` | Hero stats (HP, attack, speed, ability) + picker descriptions |
| `bosses.json` | Boss HP, moves (weighted), win/lose text, bgId |
| `map.json` | Nodes (x/y, type, shop items, hotspots), edges (waypoints, encounterRate) |
| `events.json` | All events: trigger/conditions/effects. Add a row = new content, no code |
| `installations.json` | Installation defs: income per tick, complications, return events |
| `items.json` | Item defs: cost, effect, conditionalUse[], sellPrices, returnChance, shopStock, restocks |

---

## Location states

```
undiscovered → active → cleared → controlled
```

| id | Name | Type | Boss |
|---|---|---|---|
| `paddy` | Paddy's Pub | town (always controlled) | — |
| `alley` | The Alley | field | Rickety (chaos ≥ 3) |
| `mall` | The Atrium Mall | field | The Lawyer (planned) |
| `suburbs` | The Suburbs | field | Mac's Mom (chaos boss, planned); Snail (chaos ≥ 3, roaming) |
| `wildwood` | Ocean Shore | town | The Mauler (chaos ≥ 3) |
| `dairy` | The Dairy | boss | Milk Brothers (auto on arrive) |

**The Snail** (`mob_snail`) — roaming chaos boss, `once: false`. Counter: `salt` item (999 damage conditional on `bossId: "mob_snail"`).
