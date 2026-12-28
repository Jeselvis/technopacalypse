import { createClient } from '@ably/pubsub-device'

// ── State ──────────────────────────────────────────────────────────────────
let client  = null
let channel = null
let _roomCode  = null
let _userId    = null
let _username  = null
let _me        = {}     // what the room knows about you: { username, heroId, location, hp }

// ── Init ───────────────────────────────────────────────────────────────────

export async function connect(userId, username, roomCode) {
  _roomCode  = roomCode
  _userId    = userId
  _username  = username

  const fetchToken = async () => {
    const res = await fetch(`/api/ably-token?room=${roomCode}`, {
      headers: { Authorization: `Bearer ${localStorage.getItem('tp_token')}` }
    })
    if (!res.ok) {
      const err = await res.json().catch(() => ({}))
      throw new Error(err.error ?? `Ably token request failed (${res.status})`)
    }
    return res.json()
  }

  // Verify endpoint reachable before creating client
  await fetchToken()

  client = createClient({
    authCallback: (_params, callback) => fetchToken().then(t => callback(null, t)).catch(e => callback(e, null)),
    clientId: userId
  })
  channel = client.channels.get(`room:${roomCode}`)

  _me = { username }
  await channel.presence.enter(_me)
}

export function disconnect() {
  client?.close()
  client = channel = null
}

// ── Chat ───────────────────────────────────────────────────────────────────

export const chat = {
  send(text) {
    channel.publish('chat:message', {
      userId: _userId, username: _username,
      text, ts: Date.now()
    })
    // Chat skips the Worker, so tell it when someone says Kevin's name
    if (/kevin/i.test(text) && !text.startsWith('/gang:')) pokeKevin(text)
  },
  on(fn) {
    channel.subscribe('chat:message', msg => fn(msg.data))
    return () => channel.unsubscribe('chat:message', fn)
  }
}

async function pokeKevin(text) {
  try {
    const res = await fetch('/api/kevin/mention', {
      method:  'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization:  `Bearer ${localStorage.getItem('tp_token')}`
      },
      body: JSON.stringify({ roomCode: _roomCode, text })
    })
    if (!res.ok) console.warn('Kevin did not hear that:', res.status)
  } catch (err) {
    console.warn('Kevin did not hear that:', err)
  }
}

// ── Votes ──────────────────────────────────────────────────────────────────
// Votes go through the Worker so consensus is checked server-side

export const votes = {
  async cast(nodeId) {
    const res = await fetch('/api/vote', {
      method:  'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization:  `Bearer ${localStorage.getItem('tp_token')}`
      },
      body: JSON.stringify({ roomCode: _roomCode, nodeId })
    })
    if (!res.ok) throw new Error(`Vote failed (${res.status})`)
  },
  on(fn) {
    channel.subscribe('vote:update', msg => fn(msg.data))
    return () => channel.unsubscribe('vote:update', fn)
  },
  onResolved(fn) {
    channel.subscribe('vote:resolved', msg => fn(msg.data))
    return () => channel.unsubscribe('vote:resolved', fn)
  }
}

// ── Presence ───────────────────────────────────────────────────────────────

export const presence = {
  // Fires with the current members, then on every change. Returns an unsubscribe.
  on(fn) {
    let live = true
    const update = () => channel.presence.get().then(members => { if (live) fn(members) })
    update()
    channel.presence.subscribe(update)
    return () => { live = false; channel?.presence.unsubscribe(update) }
  },
  // Tell the room something about you: { heroId, location, hp }.
  // Ably replaces the whole record each time, so anything not passed is kept from before.
  share(patch) {
    _me = { ..._me, ...patch }
    channel?.presence.update(_me)
  }
}

// ── Inventory sync ─────────────────────────────────────────────────────────

export const inventory = {
  // Permanent subscription — stays alive (HUD, bag panel, etc.)
  on(fn) {
    channel.subscribe('inventory:sync', msg => fn(msg.data))
    return () => channel.unsubscribe('inventory:sync', msg => fn(msg.data))
  },
  // One-shot — fires once then auto-unsubscribes (used by shop/panel to wait for confirm)
  once(fn) {
    const wrapper = msg => { channel.unsubscribe('inventory:sync', wrapper); fn(msg.data) }
    channel.subscribe('inventory:sync', wrapper)
    return () => channel.unsubscribe('inventory:sync', wrapper)
  }
}

// ── Battle events (turn-based boss fights) ─────────────────────────────────

export const battle = {
  onStart:  fn => on('battle:start',  fn),
  onPicked: fn => on('battle:picked', fn),
  onRound:  fn => on('battle:round',  fn),
  onEnd:    fn => on('battle:end',    fn),
}

// ── Field events (real-time trash mob brawl) ───────────────────────────────

export const field = {
  move:    data => publish('field:move',  data),
  hit:     data => publish('field:hit',   data),
  clear:   data => publish('field:clear', data),
  onMove:  fn => on('field:move',  fn),
  onHit:   fn => on('field:hit',   fn),
  onClear: fn => on('field:clear', fn),
}

// ── Raw subscribe / publish ────────────────────────────────────────────────

export function on(eventName, fn) {
  channel.subscribe(eventName, msg => fn(msg.data))
  return () => channel.unsubscribe(eventName, msg => fn(msg.data))
}

export function publish(eventName, data) {
  channel.publish(eventName, data)
}

export function getRoomCode() { return _roomCode }
export function getUserId()   { return _userId }
