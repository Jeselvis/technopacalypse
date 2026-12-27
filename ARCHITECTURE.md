# Technopacalypse — Architecture Map

---

## Stack at a glance

```
Browser (Phaser 3 + HTML overlays)
    │
    ├── REST  POST /api/auth/register|login → JWT
    ├── REST  POST /api/rooms/create|join
    └── WS    wss://host/ws?token=JWT&room=CODE
                   │
         Cloudflare Worker (index.js)
                   │
         Durable Object per room (gameRoom.js)
                   │
         Cloudflare D1 SQLite (users, rooms)
```

**Auth:** PBKDF2 (Web Crypto) + hand-rolled HS256 JWT stored in `localStorage` as `tp_token`.  
**Real-time:** native WebSockets via Durable Objects — no Socket.io, no Ably.  
**Deploy:** frontend (Cloudflare Pages) and backend (Cloudflare Workers) both deploy automatically on merge to `main`. Settings and manual commands are in CLAUDE.md under Deploy.

---

## Scene graph

```
Boot
 └─ Login ──→ Lobby ──→ Select
                            └─ Map ◄────────────────┐
                                │                    │
                                ├─ Field ────────────┘  (encounter mid-travel or explore)
                                └─ Battle ───────────→ Dead
                                                         └─ Map (rejoin $50) or Select (bail)

HUD  (always-on overlay, stacked above all scenes)
```

**Boot.js** — preloads all spritesheets/images driven by `sprites.json`. Registers all Phaser animations. Transitions to Login.

**Login.js / Lobby.js / Select.js** — auth (register/login), room create/join, hero pick. JWT goes to localStorage, roomCode to Lobby.

**Map.js** — the hub. World map, travel voting, waypoint movement, encounter rolls, location panel, scheme panel, chat. Launches Field (encounter) or Battle (boss) as child scenes, wakes itself on return.

**Field.js** — real-time trash mob brawl. Physics-based. Mouse swipe = movement direction. Click = attack. Mobs walk → attack on proximity. Win/lose paintings on exit.

**Battle.js** — turn-based boss fight. Boss moves from `bosses.json`, weighted random pick each turn. Item use via HUD routes through `item:used` event. Emits `bossDefeated` to EventBus on win.

**Dead.js** — party wipe. Rejoin ($50, heals party) or bail to Select.

**HUD.js** — persistent Phaser scene stacked on top of everything. Dumpster bag button opens inventory panel. Gold display polls GS.getGold() every frame. Never pauses underlying scenes.

---

## Frontend: lib + systems

```
src/
├── actors.js              makeActor(), play() — sprite creation + animation helpers
├── scenes/                (see Scene graph above)
└── lib/
│   ├── gameState.js       client-side GS: party HP, gold, inventory, locationStates, chaos, schemes
│   ├── api.js             fetch wrapper (auth, rooms) — handles safeJson() for empty responses
│   ├── socket.js          WebSocket wrapper — chat, votes, presence, exploreActions, gameEvents
│   ├── locationMap.js     hotspot UI — location background + dot overlay, action dispatch
│   ├── schemePanel.js     15s countdown scheme picker, fires at explore not travel
│   ├── shopOverlay.js     full-screen HTML shop (Artemis bg, scrollable item list, race-safe sell)
│   ├── socialEncounter.js HTML overlay for NPC encounter modal (portrait + choices)
│   ├── inventoryPanel.js  HUD bag contents: USE/SELL/DROP (map), USE (battle)
│   └── chatPanel.js       real-time chat, presence chips, gang name, mobile bottom-sheet
└── systems/
    ├── EventSystem.js     pull model: evaluate(trigger, context) → scan events.json, apply effects
    ├── EventBus.js        push model: emit(signal, ctx) → fire all reactTo handlers
    ├── LocationSystem.js  state transitions (undiscovered→active→cleared→controlled), reachable nodes
    ├── InstallationSystem.js tick income per travel step, roll complications
    ├── SchemeSystem.js    tag accumulation, lockToDestination
    └── ItemSystem.js      resolveItemUse(itemDef, useContext) — conditionalUse matching
```

### GameState (src/lib/gameState.js)

Client-side module. Server is authoritative for inventory and gold — `inventory:sync` overwrites local state. Everything else (locationStates, chaos, schemes, partyEffects) is local + synced via specific messages.

```js
{
  currentNode, gameTick,
  locationStates: { paddy: 'controlled', alley: 'active', ... },
  installations: { dairy: { type, startedAt, level, complications[] } },
  activeScheme: { tags[], resolveAt },
  partyEffects: [{ type: 'stat_buff'|'temp_member', ... }],
  triggeredEvents: ['kevin_adopts_cow', ...]    // once-only events never re-fire
}
```

### EventSystem (pull)

`evaluate(trigger, context)` scans `events.json`, matches conditions, applies effects, returns scene events (dialog/notify) for the caller to show visually. The hub for all data-driven game logic.

Condition fields: `nodeId`, `locationState`, `schemeTag`, `chaosLevel`, `complication`, `hasInstallation`, `hotspotId`, `action`, `hasItem`.

Effect types: `dialog`, `gold_gain/loss`, `heal_party`, `damage_party/member`, `stat_buff`, `add_party_member`, `encounter_skip`, `item_grant`, `random_item`, `random_shop_items`, `clear_complication`, `installation_upgrade`, `collect_installation`, `random_outcome`, `notify`, `remove_item`, `tick_chaos`, `trigger_boss`, `encounter`/`combat`, `load_hidden_spot`.

### EventBus (push)

`emit(signal, ctx)` → fires all `reactTo` handlers registered from `events.json`. No wiring needed per consequence — add a row with `reactTo` and it fires automatically.

Active signals: `locationCleared`, `locationControlled`, `chaosTick`, `bossDefeated`, `itemUsed`.

### ItemSystem — conditionalUse

`resolveItemUse(itemDef, useContext)` checks `conditionalUse[]` in order, first match wins, replaces base effect. `useContext` accepts string (`'map'`/`'battle'`) or rich object (`{ context: 'battle', bossId: 'mob_snail' }`). Object fields spread into ctx — any field matchable as a condition. Add new fields: one line in `_matches` + pass the field from the caller.

Supported condition fields in `conditionalUse.conditions`: `nodeId`, `schemeTag`, `locationState`, `chaosLevel`, `useContext`, `bossId`.

---

## Sprite system

All driven by `public/data/sprites.json`. Boot.js reads it once and loads everything.

| sprites.json field | Loads as | Registers as |
|---|---|---|
| `file` | `id` spritesheet | `id:attack` anim |
| `staticFile` | `id_static` image | idle (setTexture in play()) |
| `deadFile` | `id_dead` spritesheet | `id:defeated` anim (once) |
| `altFile` | `id_alt` spritesheet | `id:attack2` anim (once) |
| `walkFile` | `id_walk` spritesheet | `id:walk` anim (loop) |
| `walkRightFile` | `id_walk_right` spritesheet | `id:walk_right` anim (loop) |
| `attackRightFile` | `id_attack_right` spritesheet | `id:attack_right` anim (once) |

**mob: true** — all anims loop (attack loops while in range), walk anim enabled.  
**Scale hierarchy:** heroes 320×320 scale 0.3 (96px). Named mobs/mini-bosses 320×320 scale 0.5 (160px). Trash mobs scale 0.2–0.4, various frame sizes. Bosses scale 2–4.  
**Origin:** always (0.5, 1) — bottom-center prevents vertical jump on texture swap.

### Field.js directional logic (heroes + named mobs)
- `_facingRight` tracked on each player sprite from `_dirX` (local) or `dx` (Kevin)
- Walk: `walk_right` used if `_facingRight && anim exists`, else `walk` + flipX
- Attack: `attack_right` if `_facingRight && anim exists`, else `attack` (Furlord alt still takes 30% priority)
- Mobs with `walkRightFile`: directional walk sheets, no flip. Others: flip only.

---

## Data files (`public/data/`)

| File | Purpose |
|---|---|
| `sprites.json` | Sprite config — files, frame sizes, scale, anim ranges |
| `heroes.json` | Hero stats (HP, attack, speed) |
| `bosses.json` | Boss HP, moves (weighted), win/lose text, bgId |
| `map.json` | Nodes (x/y, type, shop items, hotspots), edges (waypoints, encounterRate) |
| `events.json` | All events: trigger/conditions/effects. Add a row = new content, no code |
| `installations.json` | Installation defs: income per tick, complications, return events |
| `items.json` | Item defs: cost, effect, conditionalUse[], sellPrices, returnChance |

**Extension cost:** new event = one JSON row. New installation = one JSON row. New location = one map.json node. New effect type = one handler in EventSystem EFFECTS map + one line in CONTENT_GUIDE.

---

## Backend: Cloudflare Worker + Durable Objects

```
worker/
├── wrangler.toml          CF config, D1 binding, [ai] binding for Kevin LLM
├── schema.sql             D1 schema (users, rooms) + Kevin seed row
└── src/
    ├── index.js           Worker entry: auth routes, room routes, WS upgrade
    ├── gameRoom.js        Durable Object: WebSocket hub, inventory, chaos, Kevin alarm
    ├── auth.js            register/login: PBKDF2 hash, JWT sign/verify
    └── kevin.js           Kevin bot lines by context, CHARACTER_NAMES map
```

### Durable Object (gameRoom.js)

One DO instance per room, named by room code. Persistent storage via `this.state.storage`. Handles:
- WebSocket connections (all 4 players + Kevin)
- Authoritative inventory: `inventory:action` → mutate storage → broadcast `inventory:sync`
- Chaos counters: `chaos:tick` → broadcast `chaos:update`
- Explore outcomes: `explore:resolved` → apply gold/items → broadcast `inventory:sync` + dialog as `chat:message`
- Kevin alarm: fires every 2–3 min, 35% chat / voting / stealing
- Kevin LLM: detects `/kevin/i` in chat, calls `@cf/meta/llama-3.1-8b-instruct`, 1–3s delay, `_kevinReplyPending` flag prevents pile-up

### WebSocket message types

| Type | Direction | Payload |
|---|---|---|
| `chat:send` | client→server | `{ text }` |
| `chat:message` | server→all | `{ userId, username, text, ts }` |
| `vote:location` | client→server | `{ nodeId }` |
| `vote:update` | server→all | `{ votes }` |
| `vote:resolved` | server→all | `{ nodeId }` |
| `presence` | server→all | `{ users: [{userId, username, heroId}] }` |
| `game:state` | server→new joiner | `{ currentNode, party }` |
| `party:update` | server→all | `{ party }` |
| `inventory:action` | client→server | `{ action, itemId, nodeId }` |
| `inventory:sync` | server→all | `{ inventory, gold }` |
| `explore:resolved` | client→server | `{ goldDelta, itemGrants, dialogs, chaosTick }` |
| `chaos:update` | server→all | `{ nodeId, level }` |
| `game:field` | server→all | triggers Field scene for all players |
| `hidden_spot:load` | client→server | `{ spotId, effects, notify }` |
| `hidden_spot:loaded` | server→all | `{ spotId, payload }` |
| `hidden_spot:clear` | client→server | `{ spotId }` |
| `hidden_spot:cleared` | server→all | `{ spotId }` |

---

## Kevin (bot)

Kevin is a real D1 user row (`id: 'kevin-bot'`). Never authenticates. Server speaks for him.

- **DO alarm** fires every 2–3 min: 35% chance idle chat, votes with majority after 15–40s delay, 15% chance item steal (silent, confesses via chat 2–5 min later)
- **LLM replies** when `/kevin/i` in chat: last 8 messages as context, CF Workers AI `llama-3.1-8b-instruct`, `_kevinReplyPending` flag
- **Presence:** appears in presence list normally — never flagged as bot to clients
- **Field.js:** Kevin controlled by AI wander logic, targets mobs 65% of the time, random wander 35%

---

## Map loop

```
Map.js (idle, nodes visible)
    │
    ├── click current node → LocationMap opens (hotspot UI)
    │       ├── shop → ShopOverlay (HTML)
    │       ├── rest → confirm → heal
    │       ├── explore → SchemePanel → EventSystem.evaluate('onExplore') → result modal
    │       │                └── chaos tick → chaos ≥ threshold → trigger_boss on next onArrive
    │       ├── discover → EventSystem.evaluate('onDiscover') → result modal (hidden spots)
    │       └── install/collect → InstallationSystem
    │
    └── click reachable node → vote cast
            └── consensus → travel
                    └── per waypoint step:
                            ├── gameTick++
                            ├── InstallationSystem.tick()
                            ├── roll encounter (encounterRate)
                            │       └── hit → Field scene → return to Map.resumeTravel()
                            └── arrive → EventSystem.evaluate('onArrive') → location panel opens
```

**Scheme:** fires at explore (not travel). Scheme tag colors which `onExplore` event choices appear.  
**Chaos:** per-location counter. `tick_chaos` effect increments it. At threshold: next `onArrive` fires `trigger_boss`.  
**Hidden hotspots:** always invisible. Tap zone → `onDiscover` fires immediately. `once: true` = fires once then silent. `load_hidden_spot` effect pre-loads payload; fires when player next taps that zone.

---

## Location states

```
undiscovered → active → cleared → controlled
```

Each location tracks its own state in GS. State gates hotspot visibility, boss triggers, installations, and event conditions. LocationSystem.checkTransition() emits `locationCleared`/`locationControlled` signals on the EventBus.

---

## Asset generation

**Spiral MCP (GPT Image 2.5 Sunburst):** all hero + named character sprites. Edit endpoint (`gpt-image-2.5-sunburst/edit`, provider `openai`) with photo reference for likeness continuity. Static at `1024x1024`, sheets at `1280x640` (4×2 = 8 frames at 320×320). Static resized to 320×320 nearest-neighbor before saving.

**OpenArt MCP:** non-sprite assets (backgrounds, UI, Artemis shop frames, item icons).

All 7 heroes regenerated (320×320, scale 0.3): paladin, bard, deacon (mac.png), baron (frank.png), furlord (frank.png), godling (dennis.png), cleric (cricket.png), kevin (badluckbrian.png).

---

## Locations summary

| id | Name | Type | State path | Boss |
|---|---|---|---|---|
| `paddy` | Paddy's Pub | town | always `controlled` | — |
| `alley` | The Alley | field | active → cleared → controlled | Rickety (chaos ≥ 3) |
| `mall` | The Atrium Mall | field | active → cleared → controlled | The Lawyer (planned) |
| `suburbs` | The Suburbs | field | active → cleared → controlled | Mac's Mom (chaos boss, planned); The Snail (chaos ≥ 3, roaming) |
| `wildwood` | Ocean Shore | town | active → cleared → controlled | The Mauler (chaos ≥ 3) |
| `dairy` | The Dairy | boss | active → cleared → controlled | Milk Brothers (auto on arrive) |

**The Snail** (`mob_snail`) is a roaming chaos boss — appears at suburbs ≥ 3, all others ≥ 4. `once: false`. Counter: `salt` item (bossId-conditional, 999 damage).
