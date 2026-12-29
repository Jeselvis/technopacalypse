// Keeps one street fight in step between phones.
//
// One phone hosts: it creates the mobs, moves them, moves Kevin and counts the
// kills. The others draw what the host sends and report the hits their own hero
// lands. Every phone looks after its own hero's HP.
//
//   field:start  { fight, from, trip, nodeId, chaos, mobs?, idx? }   a fight broke out on this
//                trip, or at a location if trip is 'here:<nodeId>'. idx: how far along the road
//                Kept in presence as `fight` while you're in it, so latecomers can find it.
//   field:tick   { fight, from, me, hits?, host? }      about 8 a second from each phone
//   field:clear  { fight, from, won }                   the host says it's over
//
// Positions are sent as a share of the street, because every screen's street is a
// different size. If the host goes quiet, the lowest user id left takes over from
// the last state it saw, with a higher epoch so the old host knows it was replaced.
import { on, publish, getUserId, presence, isOnline } from './ably.js'

const TICK_MS     = 120    // Ably's free plan allows 50 messages a second per room
const IDLE_TICKS  = 8      // standing still: only say you're here
const HOST_QUIET  = 2500
const PEER_GONE   = 5000
const PREDICT_MS  = 1500   // how long to trust our own kill before believing the host

const ended = new Map()    // fight id → won, so a slow phone can't walk into a finished fight

const send = (name, data) =>
  Promise.resolve(publish(name, data)).catch(err => console.warn(name, 'did not send:', err))

export const newFight = (trip, mobs, idx) => ({ id: `${getUserId()}:${Date.now().toString(36)}`, host: getUserId(), trip, mobs, idx })
export const isOver   = fightId => ended.has(fightId)

export function announce(fight, nodeId, chaos) {
  send('field:start', describe(fight, nodeId, chaos))
}

const describe = ({ id, host, trip, mobs, idx }, nodeId, chaos) => ({ fight: id, from: host, trip, nodeId, chaos, mobs, idx })

// For friends who turn up halfway
export const showIn = (fight, nodeId, chaos) => presence.share({ fight: describe(fight, nodeId, chaos) })
export const showOut = () => presence.share({ fight: null })

// The map listens for as long as it exists. Returns an unsubscribe.
export function watchFights(onStart) {
  const offs = [
    on('field:start', m => { if (m.from !== getUserId()) onStart(m) }),
    on('field:clear', m => ended.set(m.fight, m.won)),
  ]
  return () => offs.forEach(off => off())
}

export default class FieldNet {
  constructor(scene, fight) {
    this.scene     = scene
    this.id        = fight.id
    this.trip      = fight.trip
    this.host      = fight.host
    this.epoch     = 0
    this.myId      = getUserId()
    this.peers     = {}          // userId → when we last heard from them
    this.hits      = {}          // mobId → [damage, vx, vy], waiting to be sent
    this.predicted = {}          // mobId → when we decided it was dead
    this.hostSeen  = this.lastTick = Date.now()
    this.quiet     = 0
    this.shared    = false       // has anyone else ever been in this one
    this._offs = [
      on('field:start', m => this._onStart(m)),
      on('field:tick',  m => this._onTick(m)),
      on('field:clear', m => { if (m.fight === this.id) scene.fightOver(m.won) }),
    ]
  }

  get hosting() { return this.host === this.myId }
  get result()  { return ended.get(this.id) }   // undefined while it's still going

  begin() {
    this._timer = this.scene.time.addEvent({ delay: TICK_MS, loop: true, callback: () => this._tick() })
  }

  close() {
    this._timer?.remove()
    this._offs.forEach(off => off())
    this._offs = []
  }

  hit(mob, damage, vx, vy) {
    const [before] = this.hits[mob.mobId] ?? [0]
    this.hits[mob.mobId] = [+(before + damage).toFixed(3), Math.round(vx), Math.round(vy)]
  }

  end(won) { send('field:clear', { fight: this.id, from: this.myId, won }) }

  _tick() {
    const now = Date.now()
    if (now - this.lastTick > 1000 || !isOnline()) this.hostSeen = now   // it's this phone that's gone quiet, not the host
    this.lastTick = now

    for (const [id, seen] of Object.entries(this.peers)) {
      if (now - seen < PEER_GONE) continue
      delete this.peers[id]
      this.scene.dropPeer(id)
    }
    if (!this.hosting && !this.scene.countdownActive && now - this.hostSeen > HOST_QUIET) this._takeOver()

    // Hosting with nobody there: say nothing, or if they dropped out, just enough
    // for them to find their way back
    const alone = !Object.keys(this.peers).length
    if (alone && this.hosting && (!this.shared || ++this.quiet < IDLE_TICKS)) return

    const me   = this.scene.describeMe()
    const hits = Object.keys(this.hits).length ? this.hits : undefined
    const now_ = JSON.stringify(me)
    if (!this.hosting && !hits && now_ === this._sent && ++this.quiet < IDLE_TICKS) return
    this.quiet = 0
    this._sent = now_
    this.hits  = {}
    send('field:tick', {
      fight: this.id, from: this.myId, me, hits,
      host: this.hosting ? { epoch: this.epoch, ...this.scene.describeStreet() } : undefined
    })
  }

  _takeOver() {
    const [next] = [this.myId, ...Object.keys(this.peers).filter(id => id !== this.host)].sort()
    if (next !== this.myId) return
    this.host = this.myId
    this.epoch++
    this.scene.hostChanged()
  }

  _onTick({ fight, from, me, hits, host }) {
    if (fight !== this.id || from === this.myId || this.scene.done) return
    this.peers[from] = Date.now()
    this.shared = true
    if (!this.scene.ready) return
    this.scene.updatePeer(from, me)

    if (host && (host.epoch > this.epoch || (host.epoch === this.epoch && from <= this.host))) {
      const was = this.host
      this.host     = from
      this.epoch    = host.epoch
      this.hostSeen = Date.now()
      if (was !== from) this.scene.hostChanged()
      this.scene.updateStreet(host)
    }
    if (hits && this.hosting) this.scene.takeHits(hits)
  }

  // Two phones started a fight on the same trip at the same moment. Everyone goes
  // with the lower user id. One that starts once we're already swinging is somebody else's.
  _onStart(start) {
    const { fight, from, trip } = start
    if (trip !== this.trip || from >= this.host || this.epoch || this.scene.done) return
    if (this.scene.ready && !this.scene.countdownActive) return
    this.id       = fight
    this.host     = from
    this.hostSeen = Date.now()
    presence.share({ fight: start })
    if (this.scene.ready) this.scene.hostChanged()
  }

  // We already showed this one dying. The host may not have heard yet.
  isPredicted(mobId) { return Date.now() - (this.predicted[mobId] ?? 0) < PREDICT_MS }
}
