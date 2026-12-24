// Thin WebSocket wrapper — this is the layer where the real-time magic lives.
// All game features (chat, votes, presence) flow through here.

let ws = null
let token = null
const handlers = new Map()   // type → Set<fn>

export function connect(authToken, roomCode) {
  token = authToken
  const proto = location.protocol === 'https:' ? 'wss' : 'ws'
  ws = new WebSocket(`${proto}://${location.host}/ws?token=${token}&room=${roomCode}`)

  ws.onopen    = () => emit('_open', {})
  ws.onclose   = () => { emit('_close', {}); setTimeout(() => connect(token), 3000) }
  ws.onerror   = e  => emit('_error', e)
  ws.onmessage = e  => {
    try {
      const data = JSON.parse(e.data)
      emit(data.type, data)
    } catch {}
  }
}

export function send(type, payload = {}) {
  if (ws?.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type, ...payload }))
  }
}

// Returns an unsubscribe function
export function on(type, fn) {
  if (!handlers.has(type)) handlers.set(type, new Set())
  handlers.get(type).add(fn)
  return () => handlers.get(type).delete(fn)
}

export function off(type, fn) {
  handlers.get(type)?.delete(fn)
}

function emit(type, data) {
  handlers.get(type)?.forEach(fn => fn(data))
}

// Shorthand helpers for game events
export const chat = {
  send: text => send('chat:send', { text }),
  on:   fn   => on('chat:message', fn),
}

export const votes = {
  cast: nodeId => send('vote:location', { nodeId }),
  on:   fn     => on('vote:update', fn),
  onResolved: fn => on('vote:resolved', fn),
}

export const presence = {
  on: fn => on('presence', fn),
}

export const inventoryActions = {
  use:     (itemId)                        => send('inventory:action', { action: 'use',     itemId }),
  buy:     (itemId, price, nodeId)         => send('inventory:action', { action: 'buy',     itemId, price, nodeId }),
  sell:    (itemId, price, nodeId, chance) => send('inventory:action', { action: 'sell',    itemId, price, nodeId, returnChance: chance }),
  drop:    (itemId, nodeId, chance)        => send('inventory:action', { action: 'drop',    itemId, nodeId, returnChance: chance }),
  check:   (nodeId)                        => send('inventory:action', { action: 'check',   nodeId }),
  buyback: (itemId, price, nodeId)         => send('inventory:action', { action: 'buyback', itemId, price, nodeId }),
  onSync:  fn => on('inventory:sync', fn),
}

export const exploreActions = {
  resolved: (payload) => send('explore:resolved', payload),
}

export const hiddenSpotActions = {
  load:    (spotId, effects, notify) => send('hidden_spot:load',  { spotId, effects, notify }),
  clear:   (spotId)                  => send('hidden_spot:clear', { spotId }),
  onLoad:  fn => on('hidden_spot:loaded',  fn),
  onClear: fn => on('hidden_spot:cleared', fn),
}

export const gameEvents = {
  onField: fn => on('game:field', fn),
  onChaos: fn => on('chaos:update', fn),
}
