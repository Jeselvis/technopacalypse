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

---

## Events (`public/data/events.json`)

### Schema

```ts
{
  id: string              // unique kebab-case slug
  trigger: "onArrive"     // only trigger type currently supported
  once?: boolean          // default false — if true, fires once per game ever
  conditions: {
    nodeId?: string       // location id (see Locations below)
    locationState?: "active" | "cleared" | "controlled"
    schemeTag?: string    // see Scheme Tags below
    complication?: string // installation complication id
    hasInstallation?: string  // installation id currently running at this node
  }
  effects: Effect[]
}
```

### Effect types

| type | params | what it does |
|---|---|---|
| `dialog` | `speaker: string, text: string` | Shows a character line in the UI |
| `gold_gain` | `amount: number` | Adds gold |
| `gold_loss` | `amount: number` | Removes gold |
| `heal_party` | `amount: number` | Heals all living party members (use 999 for full heal) |
| `damage_party` | `amount: number` | Damages all active party members |
| `damage_member` | `target: string, amount: number` | Damages one character by id |
| `stat_buff` | `target: string, stat: "attack"\|"speed", amount: number, expires: "next_rest"\|"next_combat"` | Buffs one character |
| `add_party_member` | `memberId: string` | Adds a temporary party member |
| `encounter_skip` | `count: number` | Skips next N encounters during travel |
| `item_grant` | `itemId: string` | Adds item to shared inventory |
| `random_item` | _(none)_ | Grants a random item from the pool |
| `random_shop_items` | `count: number` | Grants N random shop items |
| `clear_complication` | `installation: string, id: string` | Resolves an installation complication |
| `installation_upgrade` | `installation: string` | Upgrades installation to next level |
| `collect_installation` | `installation: string` | Collects pending income from installation |
| `random_outcome` | `outcomes: [{weight: number, effects: Effect[]}]` | Picks one outcome by weight |

### Locations

| id | name | type |
|---|---|---|
| `paddy` | Paddy's Pub | town (always `controlled`) |
| `wildwood` | Ocean Shore | town |
| `alley` | The Alley | field |
| `mall` | The Atrium Mall | field |
| `suburbs` | The Suburbs | field |
| `dairy` | The Dairy | boss / post-boss |

### Scheme Tags

`weird` `sneaky` `aggressive` `defensive` `selfish`

### Items

| id | name | effect | primary source |
|---|---|---|---|
| `rum_ham` | Rum Ham | Heals party 180 HP | Wildwood shop |
| `beer` | Beer | Heals one member 60 HP | Paddy's shop, bar events |
| `trash_bag` | Trash Bag | Heals one member 20 HP, cleanses | Paddy's shop, fire event |
| `spray_tan` | Spray Tan | +15 attack, one battle | Wildwood shop, Dennis event |
| `blowout` | The Blowout | +20 speed, one battle | Wildwood shop, random |
| `wolf_cola` | Wolf Cola | +10 attack, one battle | Farming (bar/dairy) |
| `green_man_suit` | Green Man Suit | +20 speed, one battle (reusable) | Random finds |
| `kitten_mittens` | Kitten Mittens | Dodge one enemy attack | Monkey event, random |
| `mcpoyle_milk` | McPoyle Milk | Heals party 90 HP | Dairy farming (McPoyle event) |
| `fight_milk` | Fight Milk | +25 attack AND heals 40 HP | Dairy farming |
| `fight_milk_case` | Case of Fight Milk | Converts to $80 gold on use | Dairy farming (Fight Milk sold well) |

### Existing events (do not duplicate these ids)

```
kevin_adopts_cow, dairy_complication_milk_bad, dairy_complication_kevin_lost,
franks_expansion, dairy_collect_income, paddys_collect_income,
alley_sneaky, alley_weird, mall_sneaky, mall_aggressive,
suburbs_defensive, suburbs_selfish, wildwood_aggressive, wildwood_weird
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

### Generation prompt template

> Generate N new events for Technopacalypse following the schema above. Each event must:
> - Have a unique id not in the existing list
> - Use only location ids, effect types, item ids, and character ids from this doc
> - Match the It's Always Sunny tone — lowercase dialogue, character-specific voices, absurd but earnest
> - Have exactly one `dialog` effect per event
> - Not duplicate existing event conditions (nodeId + schemeTag combos already covered)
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

Schemes are picked by players before travel. The active scheme's tags are checked on arrival. One tag per scheme (for now). Tags have loose personality alignments:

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

Invalid rows should be rejected, not silently skipped.
