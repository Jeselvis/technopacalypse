# Build Log

Reverse-chronological. Each entry: what shipped, why the decision was made that way.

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
