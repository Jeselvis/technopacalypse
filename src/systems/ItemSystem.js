import * as GS from '../lib/gameState.js'
import { emit as busEmit } from './EventBus.js'

// Cat food and a beer cure poison, but only together. The cure for this item, if it's half
// of one: { ids, missing[], def }. def works like an item, missing is what the bag lacks.
export function poisonCure(itemId, itemDefs) {
  const [id, { poisonCure: cure } = {}] =
    Object.entries(itemDefs).find(([id, d]) => d.poisonCure && [id, d.poisonCure.with].includes(itemId)) ?? []
  if (!cure) return null
  const ids = [id, cure.with]
  return { ids, missing: ids.filter(i => !GS.hasItem(i)), def: { id, name: cure.name, effect: cure.effect } }
}

// Resolve what happens when an item is used.
// Checks conditionalUse[] first (first match wins), falls back to base effect.
// Returns { effects, notify, isConditional }
export function resolveItemUse(itemDef, useContext = 'map') {
  const nodeId        = GS.getCurrentNode()
  const scheme        = GS.getActiveScheme()
  const schemeTag     = scheme?.tags?.[0] ?? null
  const locationState = GS.getLocationState(nodeId)
  const chaosLevel    = GS.getChaosLevel(nodeId)

  // useContext can be a plain string ('map'/'battle') or a rich object { context, bossId, ... }
  // Object form merges all fields into ctx so any field can be matched in conditionalUse conditions
  const ctxStr = typeof useContext === 'string' ? useContext : (useContext.context ?? 'battle')
  const ctx = { nodeId, schemeTag, locationState, chaosLevel, useContext: ctxStr,
                ...(typeof useContext === 'object' ? useContext : {}) }

  busEmit('itemUsed', { itemId: itemDef.id, nodeId, useContext: ctxStr })

  for (const cond of (itemDef.conditionalUse ?? [])) {
    if (_matches(cond.conditions ?? {}, ctx)) {
      return { effects: cond.effects ?? [], notify: cond.notify ?? null, isConditional: true }
    }
  }

  return { effects: itemDef.effect ? [itemDef.effect] : [], notify: null, isConditional: false }
}

// Apply item effects in map context — mutates GS directly.
// Returns array of result strings for display.
export function applyItemEffectsMap(effects) {
  const results = []
  for (const fx of effects) {
    switch (fx.type) {
      case 'heal_party': {
        GS.healParty(fx.amount)
        results.push(`+${fx.amount} HP party`)
        break
      }
      case 'heal_one': {
        const up     = GS.getActiveParty().filter(m => m.hp > 0)
        const sick   = fx.cleanse && up.find(m => m.poisoned)
        const target = sick || up.find(m => m.hp < m.maxHp)
        if (target) { GS.healMember(target.id, fx.amount); results.push(`+${fx.amount} HP`) }
        if (sick)   { GS.updateMember(sick.id, { poisoned: false }); results.push(`${sick.name} isn't poisoned anymore`) }
        break
      }
      case 'damage_party': {
        GS.getActiveParty().forEach(m => GS.damageMember(m.id, fx.amount))
        results.push(`-${fx.amount} HP party`)
        break
      }
      case 'gold_gain':  GS.addGold(fx.amount);  results.push(`+$${fx.amount}`);  break
      case 'gold_loss':  GS.spendGold(fx.amount); results.push(`-$${fx.amount}`);  break
      case 'item_grant': GS.addItem(fx.itemId);   results.push(`Got: ${fx.itemId}`); break
      case 'random_item': {
        const pool = ['beer','beer','trash_bag','spray_tan','blowout','wolf_cola','fight_milk','kitten_mittens','green_man_suit','rum_ham']
        const id = pool[Math.floor(Math.random() * pool.length)]
        GS.addItem(id)
        results.push(`Found: ${id}`)
        break
      }
      case 'random_outcome': {
        const roll = Math.random(); let cum = 0
        for (const o of (fx.outcomes ?? [])) {
          cum += o.weight
          if (roll < cum) { results.push(...applyItemEffectsMap(o.effects)); break }
        }
        break
      }
      default: break
    }
  }
  return results
}

function _matches(conditions, ctx) {
  if (conditions.nodeId        && ctx.nodeId        !== conditions.nodeId)        return false
  if (conditions.schemeTag     && ctx.schemeTag     !== conditions.schemeTag)     return false
  if (conditions.locationState && ctx.locationState !== conditions.locationState) return false
  if (conditions.useContext    && ctx.useContext    !== conditions.useContext)    return false
  if (conditions.bossId        && ctx.bossId        !== conditions.bossId)        return false
  if (conditions.chaosLevel) {
    if (conditions.chaosLevel.gte !== undefined && ctx.chaosLevel < conditions.chaosLevel.gte) return false
    if (conditions.chaosLevel.lt  !== undefined && ctx.chaosLevel >= conditions.chaosLevel.lt) return false
  }
  return true
}
