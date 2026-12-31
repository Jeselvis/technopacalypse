import * as GS from '../lib/gameState.js'
import { getChaosLevel, tickChaos } from '../lib/gameState.js'
import { collect as collectInstallation } from './InstallationSystem.js'
import { emit as busEmit } from './EventBus.js'
import { hiddenSpotActions } from '../lib/socket.js'
import { places, saveEvent, saveOutcome, spots, tellRoom } from '../lib/progress.js'
import { gang } from '../lib/ably.js'
import { pickOutcome } from './exploreMix.js'

const BOSS_CHAOS = 3

let _cache = null

export async function loadEvents() {
  if (_cache) return _cache
  const res = await fetch('/data/events.json')
  _cache = await res.json()
  return _cache
}

// Evaluate all events for a trigger + context.
// Returns array of scene events (dialog, etc.) for the caller to handle visually.
// All data mutations are applied immediately via gameState.
export async function evaluate(trigger, context = {}) {
  const events = await loadEvents()
  const sceneEvents = []

  // onExplore: exactly one thing happens, picked by how stirred up the place is
  if (trigger === 'onExplore') {
    const { nodeId } = context
    const possible = events.filter(e => e.trigger === trigger && !(e.once && GS.hasTriggeredEvent(e.id)) &&
      matchesConditions(e.conditions ?? {}, context))
    // Whatever the party set up itself comes first
    const setUp = possible.filter(e => openedBy(e, context).length)
    const event = setUp.length ? setUp[Math.floor(Math.random() * setUp.length)]
      : pickOutcome(possible, { chaos: getChaosLevel(nodeId), tag: context.schemeTag, seen: GS.getExploreLog(nodeId) })
    if (!event) return []
    const used = openedBy(event, context)
    GS.logExplore(nodeId, event.id)
    if (event.once) saveEvent(event.id)
    const happened = processEvent(event, context)
    useUp(used)
    return happened
  }

  for (const event of events) {
    if (event.trigger !== trigger) continue
    if (event.once && GS.hasTriggeredEvent(event.id)) continue
    if (!matchesConditions(event.conditions ?? {}, context)) continue

    if (event.oncePerVisit) {
      if (GS.isSearched(event.id)) continue
      GS.markSearched(event.id)
    }

    const used   = openedBy(event, context)
    const before = GS.lootNow()
    // Collecting earnings takes a moment, so wait for it
    const forGang  = []
    const happened = await Promise.all(processEvent(event, { ...context, forGang }))
    sceneEvents.push(...happened.flat().filter(Boolean))
    // Friends arriving with you still have to get theirs, so they close it on their own phones
    useUp(used, trigger !== 'onArrive')
    saveOutcome(event, before, event.oncePerVisit ? context.visit : context.trip)
    // Everyone runs their own arrival, except what comes from the angle one player picked
    if (event.conditions?.schemeTag) shareEffects(context.nodeId, forGang, true)
    if (event.once && trigger === 'onDiscover') spots.share(event.id)
    if (event.oncePerVisit) spots.share(event.id, context.nodeId)
  }

  // Scheme consumed on first matching event
  if (sceneEvents.length > 0 && GS.getActiveScheme()?.resolveAt === context.nodeId) {
    GS.setActiveScheme(null)
  }

  return sceneEvents
}

function matchesConditions(conditions, context) {
  if (conditions.nodeId && context.nodeId !== conditions.nodeId) return false

  if (conditions.locationState) {
    if (GS.getLocationState(context.nodeId) !== conditions.locationState) return false
  }

  // Only while this secret location is still secret
  if (conditions.undiscovered && GS.getLocationState(conditions.undiscovered) !== 'undiscovered') return false

  if (conditions.schemeTag) {
    const scheme = GS.getActiveScheme()
    if (!scheme) return false
    if (!scheme.tags.includes(conditions.schemeTag)) return false
    if (scheme.resolveAt && scheme.resolveAt !== context.nodeId) return false
  }

  if (conditions.complication) {
    const install = GS.getInstallations()[context.nodeId]
    if (!install?.complications.includes(conditions.complication)) return false
  }

  if (conditions.hasInstallation) {
    const install = GS.getInstallations()[context.nodeId]
    if (!install || install.type !== conditions.hasInstallation) return false
  }

  if (conditions.maxInstallLevel) {
    const install = GS.getInstallations()[context.nodeId]
    if (!install || (install.level ?? 1) > conditions.maxInstallLevel) return false
  }

  if (conditions.chaosLevel) {
    const level = getChaosLevel(context.nodeId)
    if (conditions.chaosLevel.gte !== undefined && level < conditions.chaosLevel.gte) return false
    if (conditions.chaosLevel.lt  !== undefined && level >= conditions.chaosLevel.lt)  return false
  }

  if (conditions.hotspotId && context.hotspotId !== conditions.hotspotId) return false
  if (conditions.action    && context.action    !== conditions.action)    return false
  if (conditions.hasItem   && !GS.hasItem(conditions.hasItem))            return false
  if (conditions.itemId    && context.itemId    !== conditions.itemId)    return false
  if (conditions.bossId    && context.bossId    !== conditions.bossId)    return false
  if (conditions.opened    && !GS.isOpen(conditions.opened))              return false
  // Same thing, but it stays open: nothing is used up
  if (conditions.during    && !GS.isOpen(conditions.during))              return false
  if (conditions.notDuring && [conditions.notDuring].flat().some(GS.isOpen)) return false
  // Once-only events, or anything else the room remembers. A list means all / none of them.
  if (conditions.happened    && ![conditions.happened].flat().every(GS.hasTriggeredEvent))    return false
  if (conditions.notHappened && [conditions.notHappened].flat().some(GS.hasTriggeredEvent))   return false
  // oncePerVisit events that already happened this visit. A list means any of them.
  if (conditions.thisVisit   && ![conditions.thisVisit].flat().some(GS.isSearched))           return false
  if (conditions.minGold   && GS.getGold() < conditions.minGold)          return false

  return true
}

// ── Opened up ───────────────────────────────────────────────────────────────
// open_up effects set something in motion. Events, choices and hotspots with an `opened`
// condition wait for it, and it's used up when one of them turns up.

const validChoices = (event, context) => (event.choices ?? []).filter(c =>
  (!c.schemeRequired || GS.getActiveScheme()?.tags.includes(c.schemeRequired)) &&
  matchesConditions(c.conditions ?? {}, context))

// What the party set up that this event is the payoff for
const openedBy = (event, context) =>
  [event, ...validChoices(event, context)].map(e => e.conditions?.opened).filter(id => id && GS.isOpen(id))

function useUp(ids, live = true) {
  for (const name of new Set(ids.map(GS.closingName))) {
    if (live) tellRoom(name)
    else { GS.markEventTriggered(name); saveEvent(name) }
  }
}

// Tell friends what's set up here now, and save it
export function shareInstallation(nodeId) {
  const { chaos, install, state } = GS.getPlace(nodeId)
  places.share({ nodeId, chaos, install, controlled: state === 'controlled' })
}

// Is something the party set up waiting to be stirred here?
export function isWaiting(nodeId) {
  return !!_cache?.some(e => e.trigger === 'onExplore' && [undefined, nodeId].includes(e.conditions?.nodeId) &&
    [e, ...(e.choices ?? [])].some(c => c.conditions?.opened && GS.isOpen(c.conditions.opened)))
}

export function applyChoiceEffects(effects, context = {}) {
  return applyEffects(effects, context)
}

// What everyone with you gets too. Effects that name a hero go to whoever plays them.
const GANG_EFFECTS = ['heal_party', 'damage_party', 'damage_member', 'stat_buff', 'encounter_skip']

// Pass forGang: [] in the context to collect them, then share them.
// arriving: friends still on the way here count as well.
export function shareEffects(nodeId, effects, arriving = false) {
  if (effects.length) gang.share({ nodeId, effects, arriving })
}

export function applyEffectsRaw(effects, context = {}) {
  return applyEffects(effects, context)
}

export function matchConditions(conditions, context) {
  return matchesConditions(conditions, context)
}

export function processEvent(event, context) {
  const results = []
  if (event.choices?.length) {
    if (event.once) GS.markEventTriggered(event.id)
    results.push({
      type:        'social_encounter',
      portrait:    event.portrait   ?? null,
      speakerName: event.speaker    ?? null,
      text:        event.flavor     ?? '',
      choices:     validChoices(event, context),
    })
  } else {
    results.push(...applyEffects(event.effects ?? [], context))
    if (event.once) GS.markEventTriggered(event.id)
  }
  return results
}

function applyEffects(effects, context) {
  const sceneEvents = []
  for (const fx of effects) {
    const handler = EFFECTS[fx.type]
    if (!handler) { console.warn(`EventSystem: unknown effect type "${fx.type}"`); continue }
    if (GANG_EFFECTS.includes(fx.type) && fx.target !== 'self') context.forGang?.push(fx)
    const result = handler(fx, context)
    if (Array.isArray(result)) sceneEvents.push(...result)
    else if (result) sceneEvents.push(result)
  }
  return sceneEvents
}

const EFFECTS = {
  dialog: (fx) =>
    ({ type: 'dialog', speaker: fx.speaker, text: fx.text }),

  notify: (fx) => ({ type: 'notify', text: fx.text }),

  gold_gain: (fx) => {
    GS.addGold(fx.amount)
    return { type: 'notify', text: `+${fx.amount} gold` }
  },

  gold_loss: (fx) => {
    const paid = Math.min(fx.amount, GS.getGold())   // they take what you've got
    GS.spendGold(paid)
    return { type: 'notify', text: `-${paid} gold` }
  },

  heal_party: (fx) => {
    GS.healParty(fx.amount)
    return null
  },

  damage_party: (fx) => {
    GS.getActiveParty().forEach(m => GS.damageMember(m.id, fx.amount))
    return null
  },

  damage_member: (fx, context) => {
    // target is a hero id (e.g. 'bard') or 'self' (current hero)
    const target = fx.target === 'self' ? context.heroId : fx.target
    if (target) GS.damageMember(target, fx.amount)
    return null
  },

  stat_buff: (fx) => {
    GS.addPartyEffect({ type: 'stat_buff', target: fx.target, stat: fx.stat, amount: fx.amount, expires: fx.expires })
    return null
  },

  add_party_member: (fx) => {
    if (!GS.isOpen(fx.memberId)) tellRoom(GS.openingName(fx.memberId))
    return null
  },

  remove_party_member: (fx) => {
    if (GS.isOpen(fx.memberId)) tellRoom(GS.closingName(fx.memberId))
    return null
  },

  encounter_skip: (fx) => {
    GS.addPartyEffect({ type: 'encounter_skip', count: fx.count ?? 1 })
    return null
  },

  item_grant: (fx) => {
    GS.addItem(fx.itemId)
    return { type: 'notify', text: `Got: ${fx.itemId}`, itemId: fx.itemId }
  },

  random_item: () => {
    const pool = [
      'beer', 'beer', 'trash_bag',          // common
      'spray_tan', 'blowout', 'wolf_cola',   // uncommon
      'fight_milk', 'kitten_mittens',        // rare
      'green_man_suit', 'rum_ham',           // very rare
      'denim_chicken', 'meat_cube',          // wildcards
    ]
    const id = pool[Math.floor(Math.random() * pool.length)]
    GS.addItem(id)
    return { type: 'notify', text: `Found: ${id}`, itemId: id }
  },

  random_shop_items: (fx) => {
    const pool = ['beer', 'trash_bag', 'spray_tan', 'blowout']
    const count = fx.count ?? 1
    const results = []
    for (let i = 0; i < count; i++) {
      const id = pool[Math.floor(Math.random() * pool.length)]
      GS.addItem(id)
      results.push({ type: 'notify', text: `Lifted: ${id}`, itemId: id })
    }
    return results
  },

  clear_complication: (fx) => {
    GS.clearComplication(fx.installation, fx.id)
    return null
  },

  installation_upgrade: (fx) => {
    GS.upgradeInstallation(fx.installation)
    shareInstallation(fx.installation)
    return null
  },

  collect_installation: async (fx) => {
    const { amount, items, event } = await collectInstallation(fx.installation)
    if (amount <= 0 && !event && !items?.length) return null
    const results = []
    if (event) results.push({ type: 'return_event', title: event.title, text: event.text, amount, items })
    else if (amount > 0) results.push({ type: 'notify', text: `+$${amount}` })
    return results
  },

  // mobs: who shows up, default is the location's usual crowd. win: effects if you win.
  encounter: (fx) => ({ type: 'encounter', mobs: fx.mobs, win: fx.win }),

  tick_chaos: (fx, context) => {
    const nodeId = fx.nodeId ?? context.nodeId
    tickChaos(nodeId)
    const level = getChaosLevel(nodeId)
    busEmit('chaosTick', { nodeId, level })
    places.share({ nodeId, chaos: level })
    // The location's boss turns up on the next arrival (onArrive events), so say to come back
    if (level === BOSS_CHAOS && GS.getLocationState(nodeId) === 'active')
      return { type: 'notify', text: 'word got around. leave and come back, somebody big will be waiting.' }
    return null
  },

  // Secret locations (`secret: true` in map.json). The whole party gets to see it.
  reveal_location: (fx) => {
    if (GS.revealLocation(fx.nodeId)) places.share({ nodeId: fx.nodeId, revealed: true })
    return null
  },

  trigger_boss: (fx) => {
    return { type: 'trigger_boss', bossId: fx.bossId }
  },

  remove_item: (fx) => {
    GS.useItem(fx.itemId)
    return null
  },

  // Set something in motion for the whole party. See `opened` in matchesConditions.
  open_up: (fx) => {
    if (!GS.isOpen(fx.id)) tellRoom(GS.openingName(fx.id))
    return null
  },

  // Undo open_up
  close_up: (fx) => {
    if (GS.isOpen(fx.id)) tellRoom(GS.closingName(fx.id))
    return null
  },

  // The story goes on: straight to another event, usually one with choices of its own.
  // Give that one the trigger "next", so nothing else starts it.
  next_event: (fx, context) => {
    // A list of ids: the first one whose conditions fit
    const event = [fx.eventId].flat().map(id => _cache?.find(e => e.id === id))
      .find(e => e && matchesConditions(e.conditions ?? {}, context))
    return event ? processEvent(event, context) : null
  },

  load_hidden_spot: (fx, context) => {
    GS.loadHiddenSpot(fx.spotId, fx.effects ?? [], fx.notify ?? null, context.eventId)
    hiddenSpotActions.load(fx.spotId, fx.effects ?? [], fx.notify ?? null)
    return null
  },

  random_outcome: (fx, context) => {
    const roll = Math.random()
    let cumulative = 0
    for (const outcome of fx.outcomes) {
      cumulative += outcome.weight
      if (roll < cumulative) return applyEffects(outcome.effects, context)
    }
    return []
  },
}
