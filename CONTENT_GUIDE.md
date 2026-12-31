# Technopacalypse — Content Generation Guide

Use this doc to generate new events, installations, and schemes that import directly into the game. All output is JSON. Paste the relevant schema + examples into any LLM and ask it to generate more rows.

---

## Tone

**Writing voice:** *It's Always Sunny in Philadelphia* — absurd, self-serving, earnest idiots. Characters genuinely believe they are correct and competent. No ironic distance. Dialogue is lowercase, run-on, slightly chaotic.

**Character voices:**
| ID | Character | Voice |
|---|---|---|
| `kevin` | The Waitress (bot) | Sincere, clueless, chronically unlucky. Apologizes a lot. Things happen to him. |
| `paladin` | Charlie | Unhinged, surprisingly competent. Does Charlie Work. No concept of normal. |
| `deacon` | Mac | Religious, convinced he's a physical badass. Does karate. Not always wrong. |
| `bard` | Dee | Trying hard, underestimated. Convinced she's talented. |
| `godling` | Dennis | The Golden God. Vain, self-obsessed, convinced he is the best at everything. |
| `baron` | Frank | Greedy, blunt, always eating something. Considers himself a genius. |
| `cleric` | Cricket | Derelict Street Priest. Haunted. Things keep going wrong for him. |
| `paladins_uncle` | Jack Kelly | Small, nervous, deeply proud of his giant fake hands. Hopeful in a way that makes it worse. |
| `landlord` | Hwang | Stubborn, unimpressed, has seen everything and is done with it. The snake is just there. |
| `bridge_doctor` | Z | Warmest man alive. No medical training. Completely confident. |
| `rat_king` | — | Nine rats, one will. The crowned rat gives orders. The others mostly comply. |

### IP rule — game names only

**Never use Sunny character names in generated content.** Always use the game names. The humor comes from the situations, not the names.

| Use this | Not this |
|---|---|
| Paladin | Charlie |
| Deacon | Mac |
| Bard | Dee |
| Godling | Dennis |
| Baron | Frank |
| The Cleric / Rickety | Cricket / Rickety Cricket |
| Sandy | The Waitress |
| Millicent | Bonnie |
| The Mauler | Da' Maniac |
| Scraps | Poppins |
| Crow Milk | Fight Milk |
| Pack Cola | Wolf Cola |
| Robe Milk | McPoyle Milk |
| Cat Mittens | Kitten Mittens |
| Millicent's Casserole | Bonnie's Casserole |
| Bird Braid | Dee's Braid |
| Powervitol | Invigaron |

Speaker IDs in dialog (`"speaker": "paladin"`) already use game names — these are correct. The rule applies to all visible text: dialog content, flavor text, item names, choice labels, notify strings, event flavor lines.

---

## World context

A short survival RPG set in the Sunny universe. The gang plus Kevin (the Waitress) stumble through Philly's worst locations, pick fights, run scams, and somehow keep going. Players travel between locations, trigger encounters, and slowly take over the city through a mix of violence, manipulation, and spectacular failure.

**The locations and what they feel like:**

| id | Display name | Vibe |
|---|---|---|
| `paddy` | Paddy's Pub | Home base. Always controlled. The gang always comes back here. Bar mini-games, Charlie Work, Frank's schemes. Comfortable chaos. |
| `alley` | The Alley | Charlie's territory. Rats, dumpsters, the drain pipe, Cricket's shrine. Gross but familiar. Things in the walls. |
| `bridge` | Under the Bridge | Secret. A camp by the river: barrel fires, bean night, the blue tarp. Baron used to live here and is proud of it. The regulars are kind and reasonable. The gang is the problem. |
| `apartment` | Paladin & Baron's Apartment | Secret. One pull-out bed, a hot plate, cat food. The bathroom is at the far end of a horrible hallway full of bodies and people on something. Grim, never gory. Nobody who lives there finds it strange. |
| `mall` | The Atrium Mall | 2000s Philly mall energy. Kiosk guys, food courts, the Lawyer who you can never beat. Wayne is here. Dennis is in his element. |
| `suburbs` | The Suburbs | Mac and Charlie's childhood neighborhood. Deceptively normal. Wally is nice. Bonnie is there. Mac's mom barely moves. |
| `wildwood` | Ocean Shore | Wildwood NJ boardwalk energy. Frank loves the beach. Dennis does too. Dee does not look good in a bikini. The McPoyles vacation here. Da' Maniac is a real problem. |
| `dairy` | The Dairy | Frank's dairy empire. Cows, milk, the Milk Brothers, Kevin's cow. Industrial, damp, smells bad. Frank considers it his life's greatest achievement. |

**The tone in one sentence:** everyone genuinely believes they are the hero of this situation. No one is correct. Kevin is probably right but won't say it.

---

## Events (`public/data/events.json`)

### Schema

```ts
{
  id: string
  trigger: "onArrive" | "onExplore" | "onDiscover" | "onAction" | "next"
  // onArrive: fires when party reaches this node
  // onExplore: player hits "Stir Things Up" at a location
  // onDiscover: player finds a hidden hotspot by tapping its invisible zone. Can have choices.
  // onAction: player taps a hotspot with a custom action
  // next: never starts by itself, only through a next_event effect
  once?: boolean          // default false — if true, fires once per game ever
  oncePerVisit?: boolean  // onDiscover and onAction: one find per visit, shared by whoever is there together
  weight?: number         // onExplore: how likely among events of the same kind (default 1)
  kind?: "social" | "find" | "fight" | "boss"  // onExplore: chaos sets the odds between kinds.
                          // Default: social if it has choices, find if not. Set it on every fight or mini boss.
  conditions: {
    nodeId?: string       // location id (see Locations below)
    locationState?: "active" | "cleared" | "controlled"
    schemeTag?: string    // fires only if this scheme tag is active
    complication?: string // installation complication id
    hasInstallation?: string
    hotspotId?: string    // matches the hotspot's id field (use with onDiscover / onAction)
    action?: string       // matches the hotspot's action field (use with onAction)
    chaosLevel?: { gte?: number, lt?: number }  // matches chaos counter at nodeId
    undiscovered?: string    // fires only while this secret location isn't on the map yet
    hasItem?: string         // fires only if party currently holds this item id
    opened?: string          // only once something has opened this up (see Using items in places)
    during?: string          // like opened, but doesn't use it up: `cow` while Kevin's cow is around
    notDuring?: string | string[]  // the opposite: `cow`, or `kevin_home` while he's away
    happened?: string | string[]     // these once-only events have all happened (event ids)
    notHappened?: string | string[]  // none of these have
    thisVisit?: string | string[]    // one of these oncePerVisit events already happened this visit.
                                     // Put the "already did that" event above the one it's about.
    minGold?: number         // party has at least this much. Put it on choices that cost money
    maxInstallLevel?: number // what's set up here is at most this level
    itemId?: string          // reactTo: "itemUsed" only: which item
    bossId?: string          // reactTo: "bossDefeated" only: which boss
  }
  // onExplore events: array of choices shown to player
  // schemeRequired on a choice = only appears if that scheme tag active
  choices?: [
    {
      label: string
      schemeRequired?: string   // only show if active scheme matches
      conditions?: { ... }      // only show if these match, same fields as above (hasItem and opened are the useful ones)
      effects: Effect[]
    }
  ]
  // If no choices: event auto-resolves with effects
  effects?: Effect[]
}
```

### Changing a location's background

Add `looks` to the node in `map.json`: `[{ "when": { "happened": "some_once_event" }, "bg": "bg_mall_burnt" }]`. `when` takes any event conditions, first match wins, and `bg` is an entry in `sprites.json`.

A `notify` effect on a `reactTo: "bossDefeated"` event is shown at the end of the fight. Dialog there isn't.

### Hotspot schema (in `public/data/map.json`, under each node's `hotspots` array)

All hotspot behavior is config-driven. No code changes needed to add new hotspots.

```ts
{
  id: string               // unique within the game — used by events.json (hotspotId condition)
  hx: number              // normalized x position (0–1) within the location image
  hy: number              // normalized y position (0–1) within the location image
  label: string           // text shown above the dot
  action: "shop" | "rest" | "collect" | "explore" | "install" | "discover" | "atmosphere"
  hidden?: boolean        // if true: ALWAYS invisible — no dot ever appears. Player taps the zone to discover.
  condition?: "hasInstallation" | "locationCleared"  // hide until condition met (normal gating)
  cost?: number           // gold cost (rest action, default 20)
  healAmount?: number     // HP restored (rest action, default 60)
  installType?: string    // installation id (install action)
  confirm?: { title: string, body: string }  // confirmation modal before action fires
}
```

#### Action types

| action | behavior |
|---|---|
| `shop` | opens Artemis shop overlay for this node's item list |
| `rest` | spends `cost` gold, heals party `healAmount` HP |
| `collect` | collects pending installation earnings |
| `install` | sets up installation (`installType`) at this node |
| `explore` | opens scheme panel → `onExplore` EventSystem evaluation |
| `discover` | fires `onDiscover` EventSystem event for this `hotspotId` — shows result modal |
| `atmosphere` | opens the location atmosphere overlay (3-frame crossfade, ambient characters). One per location, pre-wired in map.json — no new hotspot needed. |
| _(any other string)_ | fires `onAction` EventSystem event with `{ action, hotspotId, nodeId }` — fully config-driven, no code needed |

#### Hidden hotspot full example

```json
// In map.json, inside a node's hotspots array:
{ "id": "alley_drain_pipe", "hx": 0.15, "hy": 0.80, "label": "The Drain",
  "action": "discover", "hidden": true }

// In events.json:
{
  "id": "alley_drain_discover",
  "trigger": "onDiscover",
  "once": true,
  "conditions": { "nodeId": "alley", "hotspotId": "alley_drain_pipe" },
  "effects": [
    { "type": "dialog", "speaker": "paladin", "text": "i knew this was here. i've been keeping an eye on this drain for years." },
    { "type": "item_grant", "itemId": "trash_bag" },
    { "type": "notify", "text": "found something in the drain" }
  ]
}
```

After discovery the hotspot stays invisible. Set `once: false` on the event for it to fire again on subsequent taps.

#### Custom action full example (zero code)

```json
// In map.json — any string works as action:
{ "id": "alley_rat_shrine", "hx": 0.3, "hy": 0.9, "label": "Rat Shrine",
  "action": "pray" }

// In events.json — trigger: "onAction", conditions.action matches the action string:
{
  "id": "alley_pray_at_shrine",
  "trigger": "onAction",
  "once": false,
  "conditions": { "nodeId": "alley", "action": "pray" },
  "effects": [
    { "type": "dialog", "speaker": "paladin", "text": "i prayed to them. they heard me. i can tell." },
    { "type": "heal_party", "amount": 15 }
  ]
}
```

No code change required. Any unknown `action` value routes through `onAction` → EventSystem → result modal.

### Effect types

| type | params | what it does |
|---|---|---|
| `dialog` | `speaker: string, text: string` | Shows a character line in the UI |
| `gold_gain` | `amount: number` | Adds gold — use only when cash explicitly changes hands (paid to leave, sold something, found a wallet). If the gang grabbed physical stuff, use `item_grant` instead. |
| `gold_loss` | `amount: number` | Removes gold |
| `heal_party` | `amount: number` | Heals all living party members (use 999 for full heal) |
| `damage_party` | `amount: number` | Damages all active party members |
| `damage_member` | `target: string, amount: number` | Damages one character by id |
| `stat_buff` | `target: string, stat: "attack"\|"speed", amount: number, expires: "next_rest"\|"next_combat"` | Buffs one character |
| `add_party_member` | `memberId: "cow"` | Kevin's cow joins, for the whole room |
| `remove_party_member` | `memberId: "cow"` | She leaves, and Kevin stays |
| `encounter_skip` | `count: number` | Skips next N encounters during travel |
| `item_grant` | `itemId: string` | Adds item to shared inventory |
| `random_item` | _(none)_ | Grants a random item from the pool |
| `random_shop_items` | `count: number` | Grants N random shop items |
| `clear_complication` | `installation: string, id: string` | Resolves an installation complication |
| `installation_upgrade` | `installation: string` | Upgrades installation to next level |
| `collect_installation` | `installation: string` | Collects pending income from installation |
| `random_outcome` | `outcomes: [{weight: number, effects: Effect[]}]` | Picks one outcome by weight |
| `notify` | `text: string` | Shows a brief toast notification to the initiating player (not a character voice line) |
| `remove_item` | `itemId: string` | Removes one copy of this item from shared inventory |
| `tick_chaos` | `nodeId: string` | Increments hidden chaos counter at location (triggers boss after threshold) |
| `reveal_location` | `nodeId: string` | Puts a secret location on the map for the whole party. Pair it with a `notify` |
| `trigger_boss` | `bossId: string` | Starts a boss fight. onArrive and onExplore |
| `encounter` | `mobs?: string[], win?: Effect[]` | onExplore only. Street fight for everyone at the location. `mobs`: who shows up (repeat an id to make it likelier; default is the location's usual crowd). `win`: applied if they win, include a dialog |
| `next_event` | `eventId: string` | Goes straight on to another event, so choices can lead to more choices. Give that event the trigger `next`. See `apartment_bathroom_toll`. `eventId` can be a list: the first one whose conditions fit |
| `close_up` | `id: string` | Undoes `open_up` |
| `load_hidden_spot` | `spotId: string, effects: Effect[], notify: string` | Silently pre-loads a hidden hotspot with a payload; fires when player next discovers that spot |
| `open_up` | `id: string` | Sets something in motion for the whole party. Whatever has the condition `opened: id` can now happen, once. See Using items in places |

### Locations

| id | name | type |
|---|---|---|
| `paddy` | Paddy's Pub | town (always `controlled`) |
| `wildwood` | Ocean Shore | town |
| `alley` | The Alley | field |
| `bridge` | Under the Bridge | field, secret (opens from the Alley) |
| `apartment` | Paladin & Baron's Apartment | field, secret (opens when The Landlord is beaten) |
| `mall` | The Atrium Mall | field |
| `suburbs` | The Suburbs | field |
| `dairy` | The Dairy | boss / post-boss |

### Boss IDs (for `trigger_boss` / `bossDefeated` signal)

| id | Character | Location |
|---|---|---|
| `cricket` | Rickety Cricket | The Alley |
| `da_maniac` | Da' Maniac | Ocean Shore |
| `milk` | Milk Brothers | The Dairy |
| `mob_snail` | The Snail | Suburbs and Under the Bridge ≥3 chaos; Mall, Alley and Ocean Shore ≥4 (roaming) |
| `foxy` | Foxy | The Mall |
| `artemis` | Artemis | roaming |
| `hallway_guy` | The Hallway Guy (gets up once) | Paladin & Baron's Apartment |
| `mob_wayne` | Wayne (mini) | The Mall |
| `mob_lawyer` | The Lawyer (mini) | The Mall |
| `mob_macs_mom` | Deacon's Mom (mini) | The Suburbs |
| `margaret` | Margaret (mini) | Ocean Shore |
| `paladins_uncle` | Paladin's Uncle (mini) | The Alley |
| `landlord` | The Landlord (mini) | The Alley |
| `rat_king` | The Rat King (mini) | The Alley |
| `bridge_doctor` | The Bridge Doctor (mini) | Under the Bridge (`bridge`) |

Mini bosses (`mini: true` in `bosses.json`) are for `onExplore`. Beating one doesn't clear the location. An ordinary rat is a trash mob, never a mini boss. The Rat King is the exception: nine rats knotted together by their tails, with its own art. Give the player at least one way out that isn't fighting.

### Portrait IDs (for social encounters)

| id | Character |
|---|---|
| `portrait_wally` | Wally (nice neighbor) |
| `portrait_bonnie` | Bonnie (Charlie's mom) |
| `portrait_waitress` | The Waitress |

### Hidden hotspot IDs (for `load_hidden_spot` targeting)

| id | Location | Notes |
|---|---|---|
| `paddys_back_office` | Paddy's Pub | Baron's Office — once-only $35 find |
| `paddys_basement` | Paddy's Pub | Small find, once per visit; reactive payload target |
| `wildwood_drop_tower` | Ocean Shore | Dee's braid — once-only find |
| `apartment_hall_floor` | Apartment | Baron's cone, later Foxy and her ring |
| `apartment_wall_hole` | Apartment | Paladin's wall bank — once-only find |

### Scheme Tags

`weird` `sneaky` `aggressive` `defensive` `selfish`

### Items

| id | name | base effect | primary source |
|---|---|---|---|
| `rum_ham` | Rum Ham | Heals party 180 HP | Wildwood shop |
| `beer` | Beer | Heals one member 60 HP | Paddy's shop, bar events |
| `cat_food` | Cat Food | Heals one member 10 HP; together with a beer, cures poison | Paddy's shop, Corner Store |
| `trash_bag` | Trash Bag | Heals one member 20 HP | Paddy's shop, fire event |
| `spray_tan` | Spray Tan | +15 attack, one battle | Wildwood shop, Dennis event |
| `blowout` | The Blowout | +20 speed, one battle | Wildwood shop, random |
| `wolf_cola` | Pack Cola | +10 attack, one battle | Farming (bar/dairy) |
| `foxys_ring` | Foxy's Ring | Nothing. Sell it, or use it at the apartment to put it back | Apartment hallway |
| `green_man_suit` | Green Man Suit | Wear it: you look and move like the Green Man, with his ability, until you take it off | Mall shop, random finds |
| `kitten_mittens` | Cat Mittens | Dodge one enemy attack | Monkey event, random |
| `mcpoyle_milk` | Robe Milk | Heals party 90 HP | Dairy farming (McPoyle event) |
| `fight_milk` | Crow Milk | +25 attack AND heals 40 HP | Dairy farming |
| `fight_milk_case` | Case of Crow Milk | Converts to $80 gold on use | Dairy farming (Crow Milk sold well) |
| `huffing_bag` | Huffing Bag | Random: big buff OR damage party | Alley explore |
| `rat_king_crown` | Rat King Crown | Paladin +15 attack | Alley explore |
| `dumpster_peach` | Dumpster Peach | Heals one 50 HP | Alley explore |
| `charlie_work_mop` | The Mop | Paladin +20 attack (reusable) | Alley explore |
| `paint_thinner` | Paint Thinner | -40 HP all enemies | Alley explore |
| `wallys_lemonade` | Wally's Lemonade | Heals one 5 HP | Suburbs: Wally encounter |
| `bonnies_casserole` | Millicent's Casserole | Damages party 10 HP | Suburbs: Bonnie encounter |
| `sunscreen_tequila` | Sunscreen Tequila | 50/50: huge buff OR party damage | Wildwood shop |
| `denim_chicken` | Denim Chicken | Wildcard: +45 attack, party +120 HP, $40, or party -25 HP (even odds) | Mall explore, random |
| `meat_cube` | Meat-Cube | Wildcard: party +200 HP, +50 attack, or +30 HP and poisoned (even odds) | Alley explore, random |
| `salt` | Salt | +5 attack (base); 999 dmg vs `mob_snail` boss | Suburbs Corner Store |
| `dees_braid` | Bird Braid | Nothing (it's a braid) | Wildwood: drop tower hidden spot |
| `beach_treasure` | Beach Treasure | Nothing (mystery junk) | Wildwood: Waitress night encounter |
| `poppins` | Scraps | Causes events passively, runs away | Suburbs: Poppins encounter |
| `out_of_order_sign` | Out of Order Sign | Boss fights only: the boss sits out a turn. Catch: -10 HP a round for 2 rounds | The Hallway Guy, on the visit after beating him |
| `food_court_haul` | Food Court Haul | Heals party 50 HP | Mall and street events |
| `scrap_copper` | Scrap Copper | Nothing. Sell it | Anywhere with pipes in the walls |
| `hand_lotion` | Hand Lotion | Nothing. Sell it | Mall kiosk |
| `runoff_crab` | Runoff Crab | Heals one 40 HP, 1 in 2 chance of poison | Under the Bridge |
| `milk_jar` | Milk Jar | Heals party 140 HP. Catch: hits do 20% less for 2 rounds | Dairy shop, Kevin's cow |
| `cream_brick` | Cream Brick | +35 attack, one battle. Catch: boss hits do 25% more for 3 rounds | Dairy shop |
| `lactose_potion` | Lactose Potion | +35 speed, one battle. Catch: -12 HP a round for 3 rounds | Dairy shop |

### Items for boss fights only

`"battleOnly": true` hides USE everywhere else, so nobody wastes it. The effect `{ "type": "boss_skip", "turns": 1 }` makes the boss sit out that many turns (`out_of_order_sign`).

### Items with a catch

An item can have one downside, shown to players before they use it:

```json
"catch": {
  "text": "Stomachache: -10 HP a round for 3 rounds.",
  "effects": [{ "type": "side_effect", "kind": "ache", "label": "Stomachache", "amount": 10, "rounds": 3 }]
}
```

| kind | what it does for `rounds` rounds of a boss fight |
|---|---|
| `weak` | hits do `amount`% less |
| `drunk` | hits miss `amount`% of the time |
| `ache` | lose `amount` HP a round, never the last one. Adds up if you have several |
| `exposed` | boss hits do `amount`% more |
| `target` | the boss goes for you first (`amount` 0) |
| `wired` | can't Guard or Dodge, attacks instead (`amount` 0) |

`"party": true` gives it to everyone. `label` is the word shown on the fighter, so keep it to one word. `{ "type": "poison" }` also works, inside `random_outcome` for a chance of it. Items with one now: Rum Ham, Spray Tan, Pack Cola, Cat Mittens, Robe Milk, Crow Milk, Dumpster Peach, Paint Thinner, and the poison cure. Plain Beer never gets one. A `conditionalUse` match skips the catch, and so does using the item where it sets something off (see Using items in places).

### Conditional item use

Items can have a `conditionalUse[]` array in `items.json`. First matching condition wins and **replaces** the base effect. Players don't know conditions exist until they discover them through play.

```ts
{
  id: string
  effect: ItemEffect          // base use — fires when no condition matches
  conditionalUse?: [
    {
      conditions: {
        nodeId?: string        // must be at this location
        schemeTag?: string     // active scheme must have this tag
        locationState?: string // location must be in this state
        chaosLevel?: { gte?: number, lt?: number }
        useContext?: "battle" | "map"
        bossId?: string        // current boss id — only matches during that boss's fight
        // Any field passed in the useContext object by the caller is available here.
        // Add new fields to ItemSystem._matches (one line) + pass them in resolveItemUse call.
      }
      effects: ItemEffect[]   // array of effects to apply instead
      notify: string          // shown to player on trigger
    }
  ]
}
```

**Examples in the wild:**

| Item | Base | Condition | Conditional effect |
|---|---|---|---|
| `wallys_lemonade` | Heals 5 HP | suburbs + defensive scheme | Full party heal (999 HP) |
| `bonnies_casserole` | Damages 10 HP | weird scheme | Random item |
| `bonnies_casserole` | Damages 10 HP | at Paddy's | Heals party 60 HP |
| `rat_king_crown` | Paladin +15 attack | at Alley | Skip next encounter |
| `huffing_bag` | Random buff/damage | Alley + weird scheme | Massive buff (+50 attack, +30 speed) |
| `dumpster_peach` | Heals 50 HP | at Alley | Heal + find random item |
| `charlie_work_mop` | Paladin +20 attack | at Paddy's | +40 attack + party heals 30 |
| `paint_thinner` | -40 HP enemies | Alley + aggressive scheme | -80 HP enemies |

**Design rule:** base effects should be underwhelming or weird. Conditional effects reward knowing your character, your location, and your scheme. The discovery is the game.

### Multiplayer note — explore outcomes

`onExplore` events are **group events**. When any player hits "Stir Things Up":
- `dialog` effects → broadcast as chat messages to **all players** (everyone sees the story)
- `gold_gain` / `item_grant` etc. → saved for the whole room
- `heal_party`, `damage_party`, `encounter_skip` → **everyone at that location**, each on their own hero (and Kevin)
- `damage_member`, `stat_buff` → whoever at that location plays the named hero. Nobody plays them: nobody feels it. `self` is the player who stirred
- `encounter` and `trigger_boss` → start the fight for **everyone at that location**
- `tick_chaos` → shared with the room. Put one on anything loud: chaos is what brings fights, mini bosses and then the location's boss

Write dialog lines knowing every player will read them in chat. They're the communal record of what happened.

### Social encounter format

`onExplore` events that feature an NPC can include three optional top-level fields that render a character portrait + intro line before showing choices:

```ts
{
  id: string
  trigger: "onExplore"
  portrait?: string    // portrait id (see Portrait IDs above) — renders NPC image
  speaker?: string     // NPC display name shown above the flavor line
  flavor?: string      // NPC's opening line — shown as a quote in the encounter modal
  choices: [...]       // same as normal onExplore
}
```

**Example — Wally, the nice neighbor:**
```json
{
  "id": "suburbs_wally",
  "trigger": "onExplore",
  "weight": 2,
  "conditions": { "nodeId": "suburbs" },
  "portrait": "portrait_wally",
  "speaker": "Wally",
  "flavor": "Sure is a hot one today!",
  "choices": [
    { "label": "Oh hey Wally.",
      "effects": [
        { "type": "dialog", "speaker": "kevin", "text": "hi wally. yeah it really is hot." },
        { "type": "item_grant", "itemId": "wallys_lemonade" }
      ]
    },
    { "label": "Pretend you don't see him.",
      "schemeRequired": "sneaky",
      "effects": [
        { "type": "dialog", "speaker": "godling", "text": "we don't make eye contact. we keep moving." },
        { "type": "encounter_skip", "count": 1 }
      ]
    }
  ]
}
```

Any character's standing picture also works as a portrait, by file name without the extension: `cleric-static`, `mob_wayne_static`, `mob_lawyer_static`, `mob_macs_mom_static`, `mob_margaret_static`, `paladins_uncle_static`, `landlord_static`, `rat_king_static`, `bridge_doctor_static`.

Portraits are pre-rendered pixel art images. Only use portrait IDs from the table above — generating a new NPC portrait requires art + a new ID added to that table first.

### onExplore example (Wildwood — the boardwalk)

```json
{
  "id": "wildwood_boardwalk",
  "trigger": "onExplore",
  "weight": 1,
  "conditions": { "nodeId": "wildwood" },
  "flavor": "Under the boardwalk you find three men doing things you can't unsee. Mac recognizes this spot immediately.",
  "choices": [
    { "label": "Fight them out",
      "effects": [{ "type": "encounter" }] },
    { "label": "Pay them $20 to stop",
      "effects": [{ "type": "gold_loss", "amount": 20 },
                  { "type": "dialog", "speaker": "baron", "text": "worth every penny. i used to do worse here." }] },
    { "label": "Blackmail them for $40",
      "schemeRequired": "sneaky",
      "effects": [{ "type": "gold_gain", "amount": 40 },
                  { "type": "dialog", "speaker": "godling", "text": "this is called leverage. i invented it." }] },
    { "label": "Charlie already has a spot here",
      "schemeRequired": "weird",
      "effects": [{ "type": "random_item" },
                  { "type": "dialog", "speaker": "paladin", "text": "i knew these guys. they're cool." }] }
  ]
}
```

### Existing events (do not duplicate these ids)

```
kevin_adopts_cow, dairy_complication_milk_bad, dairy_complication_kevin_lost,
cow_milk, dairy_comp_union, dairy_gang_runs_it, dairy_inspector, dairy_robes,
dairy_night_shift, dairy_cow_pie, dairy_vat_dive, dairy_skim, dairy_pasture,
dairy_baron_portrait, dairy_pipes, dairy_free_samples, dairy_cow_stays,
dairy_waste_pool_discover, paddy_comp_fire, paddy_comp_tab,
franks_expansion, dairy_collect_income, paddys_collect_income,
alley_sneaky, alley_weird,
alley_explore_weird, alley_explore_sneaky, alley_explore_aggressive,
alley_explore_defensive, alley_explore_selfish,
alley_first_visit, alley_cricket_arrives, alley_cleared_first, alley_controlled_passive,
alley_bridge_phil, bridge_first_visit, bridge_snail_arrives, bridge_cleared_first,
bridge_bean_night, bridge_mayor, bridge_your_spot, bridge_river_rats,
bridge_jump_it, bridge_fell_off_truck, bridge_copper, bridge_tarp,
bridge_borrow, bridge_quiet_night, bridge_penthouse,
mall_sneaky, mall_aggressive,
mall_explore_sneaky, mall_explore_aggressive, mall_explore_defensive, mall_explore_weird, mall_explore_selfish,
mall_kiosk_guy, mall_food_court, mall_wayne_again,
suburbs_defensive, suburbs_selfish, suburbs_wally, suburbs_bonnie,
alley_cleric_shrine, alley_teen_drinkers, alley_health_inspector, alley_rat_uprising, alley_pot_of_gold,
alley_rat_procession, alley_paladins_uncle, alley_landlord, alley_rat_king, bridge_doctor_checkup, alley_shopping_cart, alley_wrong_dumpster,
mall_photo_studio, mall_lost_and_found, mall_fountain, mall_mattress_sale, mall_dead_tooth,
mall_wayne_cinnamon, mall_served,
suburbs_explore_defensive, suburbs_explore_selfish, suburbs_hoa_meeting, suburbs_recycling_day,
suburbs_sprinklers, suburbs_block_party, suburbs_robe_family, suburbs_deacons_mom,
wildwood_timeshare, wildwood_metal_detector, wildwood_funnel_cake, wildwood_volleyball,
wildwood_dog_pack, wildwood_margaret,
wildwood_aggressive, wildwood_weird, wildwood_sneaky, wildwood_defensive, wildwood_selfish,
wildwood_mcpoyle_sighting, wildwood_seagull_swarm,
wildwood_drop_tower_discover, wildwood_waitress_night,
wildwood_da_maniac_arrives, wildwood_kidnapping, wildwood_guidos,
paddys_back_office_discover, paddys_basement_discover,
poppins_alley, poppins_paddy, poppins_dairy, poppins_suburbs, poppins_find, poppins_runs_away,
alley_cleared_loads_basement, milk_defeated_loads_basement, da_maniac_defeated_loads_basement,
milk_calls_the_robes, lotion_calls_the_lawyer, beer_left_in_alley, alley_free_beer_crowd,
spray_tan_at_the_shore, crown_in_the_alley, green_man_at_the_mall, mall_green_man,
mop_at_paddys, paddys_basement_under_the_floor
```

### Example events

```json
[
  {
    "id": "alley_sneaky",
    "trigger": "onArrive",
    "conditions": { "nodeId": "alley", "schemeTag": "sneaky" },
    "effects": [
      { "type": "encounter_skip", "count": 1 },
      { "type": "dialog", "speaker": "deacon", "text": "The alley knows us now. We own this block." }
    ]
  },
  {
    "id": "wildwood_aggressive",
    "trigger": "onArrive",
    "conditions": { "nodeId": "wildwood", "schemeTag": "aggressive" },
    "effects": [
      { "type": "random_outcome", "outcomes": [
        { "weight": 0.5, "effects": [
          { "type": "item_grant", "itemId": "rum_ham" },
          { "type": "dialog", "speaker": "baron", "text": "Found the rum ham. The ocean takes care of its own." }
        ]},
        { "weight": 0.5, "effects": [
          { "type": "damage_member", "target": "baron", "amount": 40 },
          { "type": "dialog", "speaker": "baron", "text": "He dunked me. I let him. I could have taken him." }
        ]}
      ]}
    ]
  }
]
```

### Reactive events (`reactTo`)

Events with `reactTo` instead of `trigger` fire automatically when a signal is emitted anywhere in the game — no caller wiring needed. Same conditions/effects/once semantics as regular events.

**Available signals:**

| signal | when | context fields |
|---|---|---|
| `locationCleared` | boss beaten / location state → cleared | `nodeId` |
| `locationControlled` | location state → controlled | `nodeId` |
| `chaosTick` | `tick_chaos` effect fires | `nodeId`, `level` |
| `bossDefeated` | Battle won | `bossId`, `nodeId` |
| `itemUsed` | Any item used | `itemId`, `nodeId`, `useContext`: `map` (at a location, the default), `road` (travelling or in a street fight) or `battle`, `bossId` in a boss fight |

**Use case — hidden spot payload:**
```json
{
  "id": "alley_cleared_loads_basement",
  "reactTo": "locationCleared",
  "once": true,
  "conditions": { "nodeId": "alley" },
  "effects": [
    { "type": "load_hidden_spot", "spotId": "paddys_basement",
      "effects": [{ "type": "gold_gain", "amount": 80 }],
      "notify": "Frank left something in the basement." }
  ]
}
```

When alley clears → Frank's office silently gets a payload. Next time any player taps the invisible corner at Paddy's → they get the bonus. Players who don't know about the spot miss it entirely.

**Use case — chaos escalation:**
```json
{
  "id": "suburbs_chaos_loads_mac_note",
  "reactTo": "chaosTick",
  "conditions": { "nodeId": "suburbs", "chaosLevel": { "gte": 2 } },
  "effects": [
    { "type": "load_hidden_spot", "spotId": "suburbs_dumpster",
      "effects": [{ "type": "dialog", "speaker": "deacon", "text": "mac was here. he left a note. it's mostly karate." }],
      "notify": "Found something in the dumpster." }
  ]
}
```

**Rule:** `reactTo` events apply effects silently — no result modal shown to players. The exception is `itemUsed` at a location, which shows its dialog, choices and fights (see below). For the rest, they only see the effect when they encounter it (tap a hidden spot, receive a loaded item, etc.).

### Using items in places

Using an item at a location can set something off. It's a `reactTo: "itemUsed"` event with an `itemId` and a `nodeId`, and needs no code. Players aren't told which combinations do something. Items they keep (`consumable: false`, like The Mop) can be tried anywhere for free.

There are three ways it can go, and they can be mixed:

**1. Right now.** Give the event `choices` (with `flavor`, `speaker`, `portrait`) or `effects`, exactly like an `onExplore` event. `encounter` and `trigger_boss` work here too.
```json
{
  "id": "lotion_calls_the_lawyer",
  "reactTo": "itemUsed",
  "conditions": { "itemId": "hand_lotion", "nodeId": "mall" },
  "portrait": "mob_lawyer_static", "speaker": "The Lawyer",
  "flavor": "Is that a commercial lotion?",
  "choices": [ ... ]
}
```

**2. Later.** The item opens something up, and an event waits for it with `opened`.
```json
{ "id": "beer_left_in_alley", "reactTo": "itemUsed",
  "conditions": { "itemId": "beer", "nodeId": "alley" },
  "effects": [ { "type": "open_up", "id": "alley_free_beer" },
               { "type": "dialog", "speaker": "paladin", "text": "they can hear beer back here. give it a minute." } ] }

{ "id": "alley_free_beer_crowd", "trigger": "onExplore",
  "conditions": { "nodeId": "alley", "opened": "alley_free_beer" },
  "flavor": "Word got around that there's free beer.", "choices": [ ... ] }
```
- It's saved for the whole party, so any of them can set it off, even after a reload.
- For `onExplore`, it's what comes up the next time anybody stirs things up there, whatever the chaos level. "Stir Things Up" shows a `(!)` while something is waiting.
- It's used up when the event turns up. Until then, using the item again only does what the item normally does. After that, it can be opened again. Put `once: true` on the reaction if it should only ever happen once.
- `opened` works on every trigger: `onExplore`, `onArrive`, `onDiscover` (something new in a hidden spot) and `onAction`. A hotspot in `map.json` with `"opened": "id"` only exists while it's open.
- Anything can `open_up`, not just items: beating a boss, a choice in a conversation, chaos.
- The dialog should hint at what's coming. `id` has to be unique across the game.

**3. A new option.** Put `conditions` on a choice of an event that already exists.
```json
{ "label": "Show them the crown.", "conditions": { "opened": "alley_crowned" }, "effects": [ ... ] }
{ "label": "Take out her trash for her.", "conditions": { "hasItem": "trash_bag" },
  "effects": [ { "type": "remove_item", "itemId": "trash_bag" }, ... ] }
```
With `opened`, that event is what comes up next. With `hasItem`, the option is there whenever the item is in the bag.

**Existing combinations:**

| Item | Where | What happens |
|---|---|---|
| `mcpoyle_milk` | Suburbs | Now: the whole street comes out in robes |
| `hand_lotion` | Mall | Now: The Lawyer |
| `beer` | Alley | Later: a crowd that heard there's free beer |
| `green_man_suit` | Mall | Later: the Green Man has fans |
| `spray_tan` | Ocean Shore | Option: the guys on the boat take Godling for family |
| `rat_king_crown` | Alley | Option: a way past the Rat King |
| `charlie_work_mop` | Paddy's | Once: something under the floor, in the basement spot |
| `denim_chicken` | Mall | Now: a crowd wants to know who it's wearing |
| `meat_cube` | Alley | Now: the rats sit in a circle around it |
| `trash_bag` in the bag | Mall | Option at the food court, and the only way to get The Mop |
| `hand_lotion` in the bag | Mall | Option with the kiosk guy |
| `bonnies_casserole` in the bag | Alley | Option with The Cleric |

### Generation prompt template

> Generate N new events for Technopacalypse following the schema above. Each event must:
> - Have a unique id not in the existing list
> - Use only location ids, effect types, item ids, character ids, boss ids, and portrait ids from this doc
> - Match the It's Always Sunny tone — lowercase dialogue, character-specific voices, absurd but earnest
> - Have exactly one `dialog` effect per event (or one per choice for onExplore)
> - Not duplicate existing event conditions
> - For `onExplore` events: include 2–4 choices. At least one `schemeRequired` choice per event that unlocks a Sunny-flavored option only possible with that scheme active.
> - For NPC social encounters: include `portrait`, `speaker`, and `flavor` fields using portrait ids from the table above. Only use existing portrait ids.
> - For `reactTo` events: use signal names from the reactive events table. These fire silently — no result modal. Effects appear later when players encounter the payload.
>
> Output: a valid JSON array of event objects only. No explanation.

---

## Installations (`public/data/installations.json`)

### Schema

```ts
{
  id: string
  name: string
  nodeId: string            // which location this runs at
  availableWhen: {
    locationState: "active" | "cleared" | "controlled"
  }
  setupCost: { gold: number }
  incomePerTick: number     // gold earned per travel step while running
  maxLevel: number
  complications: [
    { id: string, chancePerTick: number }  // 0.0–1.0
  ]
}
```

### Existing installations (do not duplicate)

```
frank_dairy, paddys_bar_shift
```

### Example

**`returnEvents`** — optional array on installations. Rolled on collect. Each entry:
```json
{ "weight": 0.20, "multiplier": 1.0, "title": "...", "text": "...", "itemGrants": ["item_id"] }
```
- `weight`: relative probability (doesn't need to sum to 1, but should)
- `multiplier`: 0.0 (disaster) → 2.2 (windfall), applied to base income
- `itemGrants`: optional array of item ids to add to party inventory on collect

```json
{
  "id": "gtl_wildwood",
  "name": "GTL (Gym, Tan, Laundry)",
  "nodeId": "wildwood",
  "availableWhen": { "locationState": "active" },
  "setupCost": { "gold": 50 },
  "incomePerTick": 15,
  "maxLevel": 1,
  "complications": [
    { "id": "tanning_bed_broke", "chancePerTick": 0.12 }
  ]
}
```

Complications must have matching events in `events.json` with `"trigger": "onArrive"` and `"conditions": { "complication": "<id>" }` to resolve them.

---

## Scheme Tags Reference

Schemes are picked at explore time — when a player hits "Stir Things Up" at a location (not before travel). The active scheme's tag colors which `onExplore` event choices appear. One tag per scheme (for now). Tags have loose personality alignments:

| tag | gang energy |
|---|---|
| `weird` | Charlie energy — unhinged, unpredictable, something from the walls |
| `sneaky` | Dennis energy — the system, the manipulation, the play |
| `aggressive` | Mac/Frank energy — direct action, probable property damage |
| `defensive` | Mac energy — protecting the gang, usually overcorrecting |
| `selfish` | Frank/Dennis energy — purely self-serving, everyone else gets nothing |

---

## Validation rules

Before importing any generated content, verify:

1. All `id` fields are unique (no existing id reused)
2. All `effect.type` values are in the Effect types table above
3. All `nodeId` values are in the Locations table
4. All `itemId` values are in the Items table
5. All `speaker` values are in the Character voices table
6. `random_outcome` weights sum to 1.0
7. Each `complications` entry in an installation has a matching event in `events.json`
8. Every `open_up` id has something with a matching `opened`, and the other way around

Invalid rows should be rejected, not silently skipped.
