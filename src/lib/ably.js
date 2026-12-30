import { createClient } from '@ably/pubsub-device'

// ── State ──────────────────────────────────────────────────────────────────
let client  = null
let channel = null
let _roomCode  = null
let _userId    = null
let _username  = null
export const GREENMAN = 'greenman'

let _me        = {}     // what the room knows about you, see presence.share
let _people    = {}     // what everyone last told the room, by user id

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
  _people = {}
  presence.on(members => {
    // Someone who just rejoined is listed twice for a while. The newest counts.
    const byAge = [...members].sort((a, b) => a.timestamp - b.timestamp)
    _people = Object.fromEntries(byAge.map(m => [m.clientId, m.data ?? {}]))
  })

  // After a long drop Ably puts back what it last heard from you, which may be out of date
  channel.on(['attached', 'update'], () => { presence.share({}); cameBack() })
  client.connection.on('connected', cameBack)
}

// ── Dropping out and coming back ───────────────────────────────────────────
// Short drops replay whatever you missed. After about two minutes, or if the phone was
// asleep, messages are gone for good, so anything that matters has to check again.

const backFns = new Set()
let backTimer = null

function cameBack() {
  clearTimeout(backTimer)
  backTimer = setTimeout(() => backFns.forEach(fn => fn()), 400)   // these come in bunches
}
document.addEventListener('visibilitychange', () => { if (channel && !document.hidden) cameBack() })

export const isOnline = () => !client || client.connection.state === 'connected'

// Returns an unsubscribe
export function onBack(fn) {
  backFns.add(fn)
  return () => backFns.delete(fn)
}

export function disconnect() {
  client?.close()
  client = channel = null
}

// ── Chat ───────────────────────────────────────────────────────────────────

export const chat = {
  send(text) {
    channel.publish('chat:message', {
      userId: _userId, username: presence.name(_me),
      text, ts: Date.now()
    })
    // Chat skips the Worker, so tell it when someone says Kevin's name
    if (/kevin/i.test(text) && !text.startsWith('/gang:')) pokeKevin(text)
  },
  // A line from an outcome somebody just got, said by the character it belongs to
  // hero: their hero id, if they have one
  narrate(username, text, hero) {
    publish('chat:message', { userId: hero === 'kevin' ? 'kevin-bot' : 'story', hero, username, text, ts: Date.now() })
  },
  on(fn) {
    return on('chat:message', fn)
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
    return on('vote:update', fn)
  },
  onResolved(fn) {
    return on('vote:resolved', fn)
  }
}

// ── Presence ───────────────────────────────────────────────────────────────

export const presence = {
  // What to call somebody, from what they told the room. In the Green Man suit nobody has a name.
  name:   data => data?.outfit ? GREENMAN : data?.username,
  // What somebody last told the room, and the same for everyone but you
  of:     userId => _people[userId],
  others: userId => Object.entries(_people).filter(([id]) => id !== userId).map(([, data]) => data),
  // Fires with the current members, then on every change. Returns an unsubscribe.
  on(fn) {
    let live = true
    const update = () => channel.presence.get().then(members => { if (live) fn(members) }, () => {})   // refused while cut off
    update()
    channel.presence.subscribe(update)
    return () => { live = false; channel?.presence.unsubscribe(update) }
  },
  // Tell the room something about you: { heroId, location, hp, trip, node, leg, fight, outfit }.
  // node and leg: see whereabouts.js. fight: the street fight you're in, as sent in field:start.
  // Ably replaces the whole record each time, so anything not passed is kept from before.
  share(patch) {
    _me = { ..._me, ...patch }
    channel?.presence.update(_me).catch(() => {})   // cut off: sent again when we're back
  }
}

// ── Inventory sync ─────────────────────────────────────────────────────────

export const inventory = {
  // Permanent subscription — stays alive (HUD, bag panel, etc.)
  on(fn) {
    return on('inventory:sync', fn)
  },
  // One-shot — fires once then auto-unsubscribes (used by shop/panel to wait for confirm)
  once(fn) {
    const wrapper = msg => { channel.unsubscribe('inventory:sync', wrapper); fn(msg.data) }
    channel.subscribe('inventory:sync', wrapper)
    return () => channel.unsubscribe('inventory:sync', wrapper)
  }
}

// ── Gang effects ───────────────────────────────────────────────────────────
// Healing, damage and buffs from something one player did, for everyone with them:
// { from, nodeId, effects[], arriving? }. Each phone applies it to its own hero.
// Or { from, skipped: nodeId } when a group on the way there used up a skipped encounter.

export const gang = {
  share(data) { if (channel) publish('gang:effects', { from: _userId, ...data }) },
  on: fn => on('gang:effects', m => { if (m.from !== _userId) fn(m) }),
}

// ── Battle events (turn-based boss fights) ─────────────────────────────────

export const battle = {
  onStart:  fn => on('battle:start',  fn),
  onRoster: fn => on('battle:roster', fn),
  onPicked: fn => on('battle:picked', fn),
  onItem:   fn => on('battle:item',   fn),
  onRound:  fn => on('battle:round',  fn),
  onEnd:    fn => on('battle:end',    fn),
}

// ── Places ─────────────────────────────────────────────────────────────────
// How stirred up a location is, and whether its boss is beaten:
// { nodeId, chaos, cleared? }, or { nodeId, revealed } for a secret one somebody found.
// Each browser keeps its own copy and tells the others.

export const places = {
  share(data) { if (channel) publish('place:update', data) },
  on:   fn => on('place:update', fn),
}

// ── Raw subscribe / publish ────────────────────────────────────────────────

// Returns an unsubscribe. Ably only drops the exact function it was given.
export function on(eventName, fn) {
  const listener = msg => fn(msg.data)
  channel.subscribe(eventName, listener)
  return () => channel?.unsubscribe(eventName, listener)
}

export function publish(eventName, data) {
  return channel.publish(eventName, data)
}

export function getRoomCode() { return _roomCode }
export function getUserId()   { return _userId }
