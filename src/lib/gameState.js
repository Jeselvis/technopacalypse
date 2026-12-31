// Single source of truth for all persistent game data.
// Stored in Phaser's registry so every scene can read it.
// Chaos, locations and once-only events are also saved for the room, see progress.js.
// Call init() once when hero is selected. All other calls read/mutate from anywhere.

import { inventoryActions } from './socket.js'

const KEY = 'gs'

let _reg = null
let _startStates = {}   // where every location starts

export function init(registry, heroId, heroesData) {
  _reg = registry
  if (_reg.get(KEY)) return  // already exists — resuming mid-game

  const party = heroesData.map(h => ({
    id: h.id, name: h.name,
    hp: h.hp, maxHp: h.hp,
    alive: true,
    inParty: h.id === heroId || h.id === 'kevin'
  }))

  _reg.set(KEY, {
    gold: _serverSynced ? (get()?.gold ?? 100) : 100,
    inventory: _serverSynced ? (get()?.inventory ?? []) : [],
    party,
    gameTick: 0,
    locationStates: {
      paddy:    'controlled',
      wildwood: 'active',
      alley:    'active',
      mall:     'active',
      suburbs:  'active',
      dairy:    'active',
      bridge:   'undiscovered',   // secret, see revealLocation
      apartment: 'undiscovered',
    },
    installations: {},       // nodeId → { type, startedAt, level, pendingGold, complications[] }
    activeScheme: null,      // { tags: string[], resolveAt: nodeId }
    partyEffects: [],        // [{ type, ...params }]
    triggeredEvents: [],     // ids of once-only events already fired
    discoveredHotspots: [], // ids of hidden hotspots found by tapping blind
    itemLog: [],             // silent audit trail [{ action, itemId, actor, tick, ts }]
    chaosCounts: {},         // nodeId → how stirred up it is (tick_chaos effects)
    exploreLog: {},          // nodeId → last few explore event ids, so they don't repeat
    hiddenSpotPayloads: {}, // spotId → { effects, notify, source } — loaded by events, cleared on find
  })
  _startStates = get().locationStates
}

export function get() {
  return _reg?.get(KEY) ?? null
}

function set(patch) {
  _reg?.set(KEY, { ..._reg.get(KEY), ...patch })
}

export const registry = () => _reg

// Run fn after every change to the game state
export function onChange(fn)  { _reg.events.on('changedata-' + KEY, fn) }
export function offChange(fn) { _reg.events.off('changedata-' + KEY, fn) }

// ── Gold ──────────────────────────────────────────────────────────────────

export function getGold()         { return get()?.gold ?? 0 }
export function addGold(n)        { set({ gold: Math.max(0, getGold() + n) }) }
export function spendGold(n)      { if (getGold() < n) return false; addGold(-n); return true }

// ── Inventory ─────────────────────────────────────────────────────────────

export function getInventory()    { return get()?.inventory ?? [] }

export function addItem(id, qty = 1) {
  const inv = getInventory().map(i => ({ ...i }))
  const slot = inv.find(i => i.id === id)
  if (slot) slot.qty += qty
  else inv.push({ id, qty })
  set({ inventory: inv })
  logItem('add', id, 'player')
}

export function useItem(id) {
  const inv  = getInventory().map(i => ({ ...i }))
  const slot = inv.find(i => i.id === id)
  if (!slot || slot.qty <= 0) return false
  slot.qty--
  set({ inventory: inv.filter(i => i.qty > 0) })
  logItem('use', id, 'player')
  return true
}

// ── Server inventory sync ──────────────────────────────────────────────────
// Server is authoritative. applyInventorySync overwrites local state.

export function applyInventorySync({ inventory, gold, locationItems, shopStock }) {
  const gs = get()
  if (!gs) return
  const patch = {}
  if (inventory     !== undefined) patch.inventory     = inventory
  if (gold          !== undefined) patch.gold          = gold
  if (locationItems !== undefined) patch.locationItems = locationItems
  if (shopStock     !== undefined) patch.shopStock     = shopStock
  set(patch)
  _serverSynced = true
}

export function getShopStock(itemId) {
  const stock = get()?.shopStock
  if (!stock || !(itemId in stock)) return Infinity
  return stock[itemId]
}

let _serverSynced = false

export function getLocationItems(nodeId) {
  return (get()?.locationItems ?? {})[nodeId] ?? []
}

export function addLocationItem(nodeId, itemId) {
  const all  = { ...(get()?.locationItems ?? {}) }
  const list = [...(all[nodeId] ?? [])]
  const slot = list.find(i => i.id === itemId)
  if (slot) slot.qty = (slot.qty ?? 1) + 1
  else list.push({ id: itemId, qty: 1 })
  set({ locationItems: { ...all, [nodeId]: list } })
}

export function removeLocationItem(nodeId, itemId) {
  const all  = { ...(get()?.locationItems ?? {}) }
  const list = (all[nodeId] ?? [])
    .map(i => i.id === itemId ? { ...i, qty: (i.qty ?? 1) - 1 } : i)
    .filter(i => (i.qty ?? 1) > 0)
  set({ locationItems: { ...all, [nodeId]: list } })
}

// Kevin stole: local mirror only — server already removed it via inventory:sync
export function kevinStole(id) {
  logItem('stolen', id, 'kevin')
}

export function hasItem(id) { return getInventory().some(i => i.id === id && i.qty > 0) }

// What the party has right now, and what changed since: { gold, items: { id: ±qty } }
export function lootNow() {
  return { gold: getGold(), items: Object.fromEntries(getInventory().map(i => [i.id, i.qty])) }
}

export function lootSince(before) {
  const now   = lootNow()
  const items = {}
  for (const id of Object.keys({ ...before.items, ...now.items })) {
    const diff = (now.items[id] ?? 0) - (before.items[id] ?? 0)
    if (diff) items[id] = diff
  }
  return { gold: now.gold - before.gold, items }
}

// ── Item log (hidden audit trail — never shown to players) ────────────────

export function logItem(action, itemId, actor = 'player') {
  const entry = { action, itemId, actor, tick: getGameTick(), ts: Date.now() }
  set({ itemLog: [...(get()?.itemLog ?? []).slice(-99), entry] })  // keep last 100
}

export const CRAWL_HP = 0.15   // share of HP you come back with after losing

// ── Party ─────────────────────────────────────────────────────────────────

export function getParty()        { return get()?.party ?? [] }
export function getActiveParty()  { return getParty().filter(p => p.inParty && p.alive) }

export function getHp(id) {
  return getParty().find(m => m.id === id)?.hp ?? null
}

// How somebody's doing, from their share of HP
export function condition(share) {
  return share <= 0 ? 'down' : share <= 0.25 ? 'bad' : share <= 0.6 ? 'hurt' : 'good'
}

// Get everyone back on their feet with at least this share of their HP. Whatever was
// in them is out by now, so nobody wakes up poisoned.
export function reviveParty(share) {
  set({ party: getParty().map(p => ({ ...p, hp: Math.max(p.hp, Math.ceil(p.maxHp * share)), alive: true, poisoned: false, sides: [] })) })
}

export function updateMember(id, patch) {
  set({ party: getParty().map(p => p.id === id ? { ...p, ...patch } : p) })
}

// Damage outside a fight (bad food, a bad idea). It hurts, but only a fight can
// knock you out: there's no losing screen out here to get you back up.
export function damageMember(id, amount) {
  const p = getParty().find(m => m.id === id)
  if (!p || !p.alive) return
  updateMember(id, { hp: Math.max(1, p.hp - amount) })
}

// Poison (the Landlord's snake sandwich) stays with you after the fight, until cat food and a
// beer cure it or you get knocked out. Rest and other healing don't.
const POISON_STEP = 8   // HP per step on the road. In boss fights it's POISON in Battle.js and battleHandler.js

export function isPoisoned(id) { return !!getParty().find(m => m.id === id)?.poisoned }

// What items did to somebody (a catch), waiting for the next boss fight. See worker/src/sideEffects.js.
export function getSides(id) { return getParty().find(m => m.id === id)?.sides ?? [] }

// One step on the road. True if anybody felt it.
export function poisonStep() {
  const sick = getActiveParty().filter(m => m.poisoned)
  sick.forEach(m => damageMember(m.id, POISON_STEP))
  return sick.length > 0
}

export function healMember(id, amount) {
  const p = getParty().find(m => m.id === id)
  if (!p || !p.alive) return
  updateMember(id, { hp: Math.min(p.maxHp, p.hp + amount) })
}

export function healParty(amount) {
  const party = getParty().map(p => ({
    ...p, hp: p.alive ? Math.min(p.maxHp, p.hp + amount) : p.hp
  }))
  set({ party })
}

export function wipeCheck() {
  return getActiveParty().length === 0
}

// ── Location ──────────────────────────────────────────────────────────────

export function getCurrentNode()  { return _reg?.get('currentNode') ?? 'paddy' }
// The map keeps where you are in the registry
export function setCurrentNode(id){ _reg?.set('currentNode', id) }

// ── Game tick ─────────────────────────────────────────────────────────────

export function getGameTick()     { return get()?.gameTick ?? 0 }
export function incrementTick()   { const t = getGameTick() + 1; set({ gameTick: t }); return t }

// ── Location states ───────────────────────────────────────────────────────

export function getLocationState(nodeId) {
  return get()?.locationStates?.[nodeId] ?? 'active'
}

export function setLocationState(nodeId, state) {
  const locationStates = { ...(get()?.locationStates ?? {}), [nodeId]: state }
  set({ locationStates })
}

// Put a secret location on the map. True if it wasn't there yet.
export function revealLocation(nodeId) {
  if (getLocationState(nodeId) !== 'undiscovered') return false
  setLocationState(nodeId, 'active')
  return true
}

// ── Installations ─────────────────────────────────────────────────────────

export function getInstallations()          { return get()?.installations ?? {} }

export function setInstallation(nodeId, data) {
  const installations = { ...getInstallations(), [nodeId]: data }
  set({ installations })
}

// Somebody in the room set this up or upgraded it. Levels only go up.
export function takeInstallation(nodeId, { type, level = 1 }) {
  const mine = getInstallations()[nodeId]
  setInstallation(nodeId, mine
    ? { ...mine, level: Math.max(mine.level ?? 1, level) }
    : { type, level, startedAt: getGameTick(), pendingGold: 0, complications: [] })
}

export function clearComplication(nodeId, compId) {
  const installs = getInstallations()
  const install  = installs[nodeId]
  if (!install) return
  setInstallation(nodeId, {
    ...install,
    complications: install.complications.filter(c => c !== compId)
  })
}

export function upgradeInstallation(nodeId) {
  const installs = getInstallations()
  const install  = installs[nodeId]
  if (!install) return
  setInstallation(nodeId, { ...install, level: (install.level ?? 1) + 1 })
}

// ── Schemes ───────────────────────────────────────────────────────────────

export function getActiveScheme()           { return get()?.activeScheme ?? null }
export function setActiveScheme(scheme)     { set({ activeScheme: scheme }) }

// ── Party effects ─────────────────────────────────────────────────────────

export function getPartyEffects()           { return get()?.partyEffects ?? [] }

export function addPartyEffect(fx) {
  set({ partyEffects: [...getPartyEffects(), fx] })
}

export function removePartyEffect(predicate) {
  set({ partyEffects: getPartyEffects().filter(fx => !predicate(fx)) })
}

export function consumePartyEffect(type) {
  const effects = getPartyEffects()
  const idx = effects.findIndex(fx => fx.type === type)
  if (idx === -1) return null
  const fx = effects[idx]
  set({ partyEffects: effects.filter((_, i) => i !== idx) })
  return fx
}

// Use up one skipped encounter, if there is one
export function skipEncounter() {
  const fx = consumePartyEffect('encounter_skip')
  if (fx?.count > 1) addPartyEffect({ ...fx, count: fx.count - 1 })
  return !!fx
}

// Best attack buff somebody has. They don't add up, or you could farm them.
export function attackBuff(id) {
  return Math.max(0, ...getPartyEffects()
    .filter(fx => fx.type === 'stat_buff' && fx.target === id && fx.stat === 'attack').map(fx => fx.amount))
}

// when: 'next_combat' | 'next_rest'
export function endBuffs(when) { removePartyEffect(fx => fx.type === 'stat_buff' && fx.expires === when) }

// ── Explore ───────────────────────────────────────────────────────────────

export function getExploreLog(nodeId) { return get()?.exploreLog?.[nodeId] ?? [] }
export function logExplore(nodeId, eventId) {
  set({ exploreLog: { ...(get()?.exploreLog ?? {}), [nodeId]: [...getExploreLog(nodeId), eventId].slice(-5) } })
}

// ── Triggered events ──────────────────────────────────────────────────────

export function hasTriggeredEvent(id)   { return (get()?.triggeredEvents ?? []).includes(id) }
export function markEventTriggered(id)  { if (!hasTriggeredEvent(id)) set({ triggeredEvents: [...(get()?.triggeredEvents ?? []), id] }) }

// ── Opened up ─────────────────────────────────────────────────────────────
// Something the party set in motion that hasn't paid off yet, like beer left out in the
// alley (open_up effects). The nth time it's opened is remembered as 'open:beer#n', and as
// 'shut:beer#n' once it's used up. Those are saved and shared like any once-only event, so
// nothing ever has to be deleted and two phones doing it at the same moment agree.

function timesOpened(id) {
  const name = `open:${id}#`
  return Math.max(0, ...(get()?.triggeredEvents ?? []).filter(e => e.startsWith(name)).map(e => +e.slice(name.length)))
}
export function isOpen(id)      { const n = timesOpened(id); return n > 0 && !hasTriggeredEvent(`shut:${id}#${n}`) }
export const openingName = id => `open:${id}#${timesOpened(id) + 1}`
export const closingName = id => `shut:${id}#${timesOpened(id)}`

// Kevin's cow. She's 'opened' when he adopts her and 'shut' when she's gone, so the whole room
// agrees on it. If she dies he goes home with her, and is back wherever the gang arrives next.
export const COW = 'cow', KEVIN_HOME = 'kevin_home'
export const hasCow    = () => isOpen(COW)
export const kevinLeft = () => isOpen(KEVIN_HOME)

export function isHotspotDiscovered(id) { return (get()?.discoveredHotspots ?? []).includes(id) }
export function discoverHotspot(id)     { set({ discoveredHotspots: [...(get()?.discoveredHotspots ?? []), id] }) }

// ── Hidden spot payloads ───────────────────────────────────────────────────
// Any event can load a hidden spot with a surprise. Player finds it next visit.

// source: the once-only event that left it there, if it was one
export function loadHiddenSpot(spotId, effects, notify = null, source = null) {
  set({ hiddenSpotPayloads: { ...(get()?.hiddenSpotPayloads ?? {}), [spotId]: { effects, notify, source } } })
}
export function getHiddenSpotPayload(spotId) {
  return (get()?.hiddenSpotPayloads ?? {})[spotId] ?? null
}
export function clearHiddenSpotPayload(spotId) {
  const payloads = { ...(get()?.hiddenSpotPayloads ?? {}) }
  delete payloads[spotId]
  set({ hiddenSpotPayloads: payloads })
}

// Spots that turn up something once per visit. Kept on this device too: reloading puts you
// back at Paddy's, and that isn't a new visit.
const searchedKey = () => 'tp_searched:' + _reg?.get('roomCode')
const searched    = () => JSON.parse(localStorage.getItem(searchedKey()) ?? '[]')

export function isSearched(id)   { return searched().includes(id) }
export function markSearched(id) { if (!isSearched(id)) localStorage.setItem(searchedKey(), JSON.stringify([...searched(), id])) }
export function startVisit()     { localStorage.removeItem(searchedKey()) }

// Somebody found it. id: a once-only find, or 'found:' and the event that left something there
export function spotFound(id) {
  markEventTriggered(id)
  for (const [spotId, { source }] of Object.entries(get()?.hiddenSpotPayloads ?? {}))
    if (id === 'found:' + source) clearHiddenSpotPayload(spotId)
}

// ── Chaos ─────────────────────────────────────────────────────────────────

export function getChaosLevel(nodeId)        { return (get()?.chaosCounts ?? {})[nodeId] ?? 0 }
export function setChaosLevel(nodeId, level) {
  const counts = { ...(get()?.chaosCounts ?? {}), [nodeId]: level }
  set({ chaosCounts: counts })
}
export function tickChaos(nodeId) {
  setChaosLevel(nodeId, getChaosLevel(nodeId) + 1)
}

// ── Saved progress ────────────────────────────────────────────────────────

const STATES = ['undiscovered', 'active', 'cleared', 'controlled']   // a location only moves forward

// What the server keeps about a location
export function getPlace(nodeId) {
  const { type, level } = getInstallations()[nodeId] ?? {}
  return { state: getLocationState(nodeId), chaos: getChaosLevel(nodeId), install: type && { type, level } }
}

// Take in what the server has saved. changed: did that tell us anything new.
// unsaved: what we know and it doesn't, because a save failed or was never made.
export function applyProgress({ places, events }) {
  const before  = JSON.stringify([get().locationStates, get().chaosCounts, getInstallations()])
  const unsaved = { places: {}, events: get().triggeredEvents.filter(id => !events.includes(id)) }

  for (const nodeId of new Set([...Object.keys(_startStates), ...Object.keys(places)])) {
    const saved = places[nodeId], mine = getPlace(nodeId)
    const ahead = STATES.indexOf(mine.state) > STATES.indexOf(saved?.state ?? _startStates[nodeId])
    if (saved) {
      setChaosLevel(nodeId, saved.chaos)
      if (!ahead) setLocationState(nodeId, saved.state)
      if (saved.install) takeInstallation(nodeId, saved.install)
    }
    if (ahead || (!saved && mine.chaos) || (mine.install && !saved?.install)) unsaved.places[nodeId] = getPlace(nodeId)
  }
  set({ triggeredEvents: [...new Set([...get().triggeredEvents, ...events])] })

  return {
    changed: before !== JSON.stringify([get().locationStates, get().chaosCounts, getInstallations()]),
    unsaved: unsaved.events.length || Object.keys(unsaved.places).length ? unsaved : null,
  }
}
