import * as GS from '../lib/gameState.js'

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
    // Pick from items with no shop requirement (all items for now)
    const pool = ['beer', 'trash_bag', 'spray_tan', 'blowout', 'rum_ham']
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

  collect_installation: (fx) => {
    const install = GS.getInstallations()[fx.installation]
    if (!install?.pendingGold) return null
    const amount = Math.floor(install.pendingGold)
    if (amount <= 0) return null
    GS.addGold(amount)
    GS.setInstallation(fx.installation, { ...install, pendingGold: 0, startedAt: GS.getGameTick() })
    return { type: 'notify', text: `Collected $${amount} from ${fx.installation}` }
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
