import * as GS from '../lib/gameState.js'
import { emit as busEmit } from './EventBus.js'
import { calledNow } from '../lib/outfit.js'
import { addSide } from '../../worker/src/sideEffects.js'

// Cat food and a beer cure poison, but only together. The cure for this item, if it's half
// of one: { ids, missing[], def }. def works like an item, missing is what the bag lacks.
export function poisonCure(itemId, itemDefs) {
  const [id, { poisonCure: cure } = {}] =
    Object.entries(itemDefs).find(([id, d]) => d.poisonCure && [id, d.poisonCure.with].includes(itemId)) ?? []
  if (!cure) return null
  const ids = [id, cure.with]
  return { ids, missing: ids.filter(i => !GS.hasItem(i)), def: { ...cure, id } }
}

// The downside, to show before anybody uses it
export const catchText = def => (def.catch ?? def.poisonCure?.catch)?.text

// Resolve what happens when an item is used.
// Checks conditionalUse[] first (first match wins), falls back to base effect.
// The item's catch comes after what it's for. Finding a better use skips the catch: a
// conditionalUse, or a place that reacts to it.
// Returns { effects, notify, isConditional, reactions }
// reactions: what using it here set off (reactTo: "itemUsed" in events.json), already applied, to be shown
export function resolveItemUse(itemDef, useContext = 'map') {
  const nodeId        = GS.getCurrentNode()
  const scheme        = GS.getActiveScheme()
  const schemeTag     = scheme?.tags?.[0] ?? null
  const locationState = GS.getLocationState(nodeId)
  const chaosLevel    = GS.getChaosLevel(nodeId)

  // useContext can be a plain string ('map'/'road'/'battle') or a rich object { context, bossId, ... }
  // Object form merges all fields into ctx so any field can be matched in conditionalUse conditions
  const ctxStr = typeof useContext === 'string' ? useContext : (useContext.context ?? 'battle')
  const ctx = { nodeId, schemeTag, locationState, chaosLevel, useContext: ctxStr,
                ...(typeof useContext === 'object' ? useContext : {}) }

  const reactions = busEmit('itemUsed', { ...ctx, itemId: itemDef.id })

  for (const cond of (itemDef.conditionalUse ?? [])) {
    if (_matches(cond.conditions ?? {}, ctx)) {
      return { effects: cond.effects ?? [], notify: cond.notify ?? null, isConditional: true, reactions }
    }
  }

  const downside = reactions.length ? [] : itemDef.catch?.effects ?? []
  return { effects: [itemDef.effect, ...downside].filter(Boolean), notify: null, isConditional: false, reactions }
}

// Apply item effects in map context — mutates GS directly.
// Returns array of result strings for display.
// Attack buffs and catches wait for the next boss fight. No upside out here, no catch either.
export function applyItemEffectsMap(effects) {
  const results = []
  const called = m => calledNow(GS.registry(), m.id, m.name).name
  const you = () => GS.getActiveParty().find(m => m.id !== 'kevin') ?? GS.getActiveParty()[0]
  const buff = (m, amount) => GS.addPartyEffect({ type: 'stat_buff', target: m.id, stat: 'attack', amount, expires: 'next_combat' })
  let ate = null   // who a heal_one went to
  const apply = effects => { for (const fx of effects) {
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
        if (target) { GS.healMember(target.id, fx.amount); results.push(`+${fx.amount} HP`); ate = target }
        if (sick)   { GS.updateMember(sick.id, { poisoned: false }); results.push(`${called(sick)} isn't poisoned anymore`) }
        break
      }
      case 'damage_party': {
        GS.getActiveParty().forEach(m => GS.damageMember(m.id, fx.amount))
        results.push(`-${fx.amount} HP party`)
        break
      }
      case 'buff_attack':
        buff(you(), fx.amount)
        results.push(`+${fx.amount} attack next boss fight`)
        break
      case 'fight_milk':
        GS.healParty(40)
        GS.getActiveParty().forEach(m => buff(m, 25))
        results.push('+40 HP party, +25 attack next boss fight')
        break
      case 'poison':
        if (!ate) break
        GS.updateMember(ate.id, { poisoned: true })
        results.push(`${called(ate)} is poisoned`)
        break
      case 'side_effect': {
        if (!results.length) break
        const who = fx.party ? GS.getActiveParty() : [ate ?? you()]
        who.forEach(m => GS.updateMember(m.id, { sides: addSide(GS.getSides(m.id), fx) }))
        results.push(`${fx.party ? 'everyone' : called(who[0])}: ${fx.label} next boss fight`)
        break
      }
      case 'gold_gain':  GS.addGold(fx.amount);  results.push(`+$${fx.amount}`);  break
      case 'gold_loss':  GS.spendGold(fx.amount); results.push(`-$${fx.amount}`);  break
      case 'item_grant': GS.addItem(fx.itemId);   results.push(`Got: ${fx.itemId}`); break
      case 'random_item': {
        const pool = ['beer','beer','trash_bag','spray_tan','blowout','wolf_cola','fight_milk','kitten_mittens','green_man_suit','rum_ham','denim_chicken','meat_cube']
        const id = pool[Math.floor(Math.random() * pool.length)]
        GS.addItem(id)
        results.push(`Found: ${id}`)
        break
      }
      case 'random_outcome': {
        const roll = Math.random(); let cum = 0
        for (const o of (fx.outcomes ?? [])) {
          cum += o.weight
          if (roll < cum) { apply(o.effects); break }
        }
        break
      }
      default: break
    }
  } }
  apply(effects)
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
