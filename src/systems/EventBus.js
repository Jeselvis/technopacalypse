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
 *   itemUsed           { itemId, nodeId, useContext: 'battle'|'map' }
 *
 * To add a reactive event: add `"reactTo": "<signal>"` to any event in
 * events.json instead of `"trigger"`. Same conditions/effects/once semantics.
 * See CONTENT_GUIDE.md for examples.
 */

import * as GS from '../lib/gameState.js'
import { saveEvent } from '../lib/progress.js'
import { applyEffectsRaw, matchConditions, loadEvents } from './EventSystem.js'

const _handlers = []  // { signal, handler }

// Register a programmatic listener (for code-side reactions)
export function on(signal, handler) {
  _handlers.push({ signal, handler })
}

// Emit a signal — fires all matching handlers + data-driven reactTo events
export function emit(signal, context = {}) {
  for (const h of _handlers) {
    if (h.signal === signal) h.handler(context)
  }
}

// Call once at game startup (Map.create). Loads events.json reactTo entries.
let _initialized = false
export async function initReactiveEvents() {
  if (_initialized) return
  _initialized = false  // allow re-init on scene restart

  const events = await loadEvents()

  for (const event of events.filter(e => e.reactTo)) {
    on(event.reactTo, (context) => {
      if (event.once && GS.hasTriggeredEvent(event.id)) return
      if (!matchConditions(event.conditions ?? {}, context)) return
      applyEffectsRaw(event.effects ?? [], { ...context, eventId: event.once ? event.id : null })
      if (event.once) { GS.markEventTriggered(event.id); saveEvent(event.id) }
    })
  }

  _initialized = true
}

// Put back what once-only events left in secret spots, if nobody has found it yet:
// it was left before a reload, or before you joined.
export async function refillHiddenSpots() {
  for (const { id, reactTo, once, effects = [] } of await loadEvents())
    if (reactTo && once && GS.hasTriggeredEvent(id) && !GS.hasTriggeredEvent('found:' + id))
      applyEffectsRaw(effects.filter(fx => fx.type === 'load_hidden_spot'), { eventId: id })
}
