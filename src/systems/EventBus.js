/**
 * EventBus — reactive push layer.
 *
 * Any system emits a signal. Any event in events.json with `reactTo` matching
 * that signal fires automatically, no caller wiring needed.
 *
 * Supported signals:
 *   locationCleared    { nodeId }
 *   locationControlled { nodeId }
 *   chaosTick          { nodeId, level }
 *   bossDefeated       { bossId, nodeId }
 *   itemUsed           { itemId, nodeId, useContext: 'map'|'road'|'battle', bossId? }
 *                      'map' is at a location, 'road' is travelling or in a street fight.
 *                      The one signal whose reactions are shown: they can talk, offer
 *                      choices and start fights.
 *
 * To add a reactive event: add `"reactTo": "<signal>"` to any event in
 * events.json instead of `"trigger"`. Same conditions/effects/once semantics.
 * See CONTENT_GUIDE.md for examples.
 */

import * as GS from '../lib/gameState.js'
import { saveEvent, tellRoom } from '../lib/progress.js'
import { applyEffectsRaw, matchConditions, loadEvents, processEvent } from './EventSystem.js'

let _reactive = []   // the reactTo events

// Emit a signal: every matching reactTo event happens. Returns what there is to show (dialogs,
// choices, fights), for callers that show it. The rest leave it: those reactions are silent.
export function emit(signal, context = {}) {
  const shown = []
  for (const event of _reactive.filter(e => e.reactTo === signal)) {
    const { conditions = {}, effects = [], once } = event
    if (once && GS.hasTriggeredEvent(event.id)) continue
    // Using an item counts at a location, not on the road or in a fight, unless the event asks for that
    if (signal === 'itemUsed' && (conditions.useContext ?? 'map') !== context.useContext) continue
    if (!matchConditions(conditions, context)) continue
    // Already set up and still waiting to happen
    if (effects.some(fx => fx.type === 'open_up' && GS.isOpen(fx.id))) continue

    shown.push(...processEvent(event, { ...context, eventId: once ? event.id : null }))
    // Only one phone uses the item, so it has to tell the others. Everything else happens on each phone.
    if (once) signal === 'itemUsed' ? tellRoom(event.id) : saveEvent(event.id)
  }
  return shown.filter(Boolean)
}

// Call once at game startup (Map.create)
export async function initReactiveEvents() {
  _reactive = (await loadEvents()).filter(e => e.reactTo)
}

// Put back what once-only events left in secret spots, if nobody has found it yet:
// it was left before a reload, or before you joined.
export async function refillHiddenSpots() {
  for (const { id, reactTo, once, effects = [] } of await loadEvents())
    if (reactTo && once && GS.hasTriggeredEvent(id) && !GS.hasTriggeredEvent('found:' + id))
      applyEffectsRaw(effects.filter(fx => fx.type === 'load_hidden_spot'), { eventId: id })
}
