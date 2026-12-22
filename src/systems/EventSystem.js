import * as GS from '../lib/gameState.js'
import { getChaosLevel, tickChaos } from '../lib/gameState.js'
import { collect as collectInstallation } from './InstallationSystem.js'

let _cache = null

async function loadEvents() {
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

  for (const event of events) {
    if (event.trigger !== trigger) continue
    if (event.once && GS.hasTriggeredEvent(event.id)) continue
    if (!matchesConditions(event.conditions ?? {}, context)) continue

    const results = applyEffects(event.effects, context)
    sceneEvents.push(...results)

    if (event.once) GS.markEventTriggered(event.id)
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

  if (conditions.chaosLevel) {
    const level = getChaosLevel(context.nodeId)
    if (conditions.chaosLevel.gte !== undefined && level < conditions.chaosLevel.gte) return false
    if (conditions.chaosLevel.lt  !== undefined && level >= conditions.chaosLevel.lt)  return false
  }

  if (conditions.hotspotId && context.hotspotId !== conditions.hotspotId) return false
  if (conditions.action    && context.action    !== conditions.action)    return false

  return true
}

function applyEffects(effects, context) {
  const sceneEvents = []
  for (const fx of effects) {
    const handler = EFFECTS[fx.type]
    if (!handler) { console.warn(`EventSystem: unknown effect type "${fx.type}"`); continue }
    const result = handler(fx, context)
    if (Array.isArray(result)) sceneEvents.push(...result)
    else if (result) sceneEvents.push(result)
  }
  return sceneEvents
}

const EFFECTS = {
  dialog: (fx) =>
    ({ type: 'dialog', speaker: fx.speaker, text: fx.text }),

  gold_gain: (fx) => {
    GS.addGold(fx.amount)
    return { type: 'notify', text: `+${fx.amount} gold` }
  },

  gold_loss: (fx) => {
    GS.spendGold(fx.amount)
    return { type: 'notify', text: `-${fx.amount} gold` }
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
    GS.addPartyEffect({ type: 'temp_member', id: fx.memberId })
    return null
  },

  encounter_skip: (fx) => {
    GS.addPartyEffect({ type: 'encounter_skip', count: fx.count ?? 1 })
    return null
  },

  item_grant: (fx) => {
    GS.addItem(fx.itemId)
    return { type: 'notify', text: `Got: ${fx.itemId}` }
  },

  random_item: () => {
    const pool = [
      'beer', 'beer', 'trash_bag',          // common
      'spray_tan', 'blowout', 'wolf_cola',   // uncommon
      'fight_milk', 'kitten_mittens',        // rare
      'green_man_suit', 'rum_ham',           // very rare
    ]
    const id = pool[Math.floor(Math.random() * pool.length)]
    GS.addItem(id)
    return { type: 'notify', text: `Found: ${id}` }
  },

  random_shop_items: (fx) => {
    const pool = ['beer', 'trash_bag', 'spray_tan', 'blowout']
    const count = fx.count ?? 1
    const results = []
    for (let i = 0; i < count; i++) {
      const id = pool[Math.floor(Math.random() * pool.length)]
      GS.addItem(id)
      results.push({ type: 'notify', text: `Lifted: ${id}` })
    }
    return results
  },

  clear_complication: (fx) => {
    GS.clearComplication(fx.installation, fx.id)
    return null
  },

  installation_upgrade: (fx) => {
    GS.upgradeInstallation(fx.installation)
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

  encounter: () => {
    return { type: 'encounter' }
  },

  tick_chaos: (fx, context) => {
    tickChaos(fx.nodeId ?? context.nodeId)
    return null
  },

  trigger_boss: (fx) => {
    return { type: 'trigger_boss', bossId: fx.bossId }
  },

  random_outcome: (fx) => {
    const roll = Math.random()
    let cumulative = 0
    for (const outcome of fx.outcomes) {
      cumulative += outcome.weight
      if (roll < cumulative) return applyEffects(outcome.effects, {})
    }
    return []
  },
}
