// Keeps what the party has done saved for the whole room, so a reload or a friend who
// joins later starts from where the gang is: chaos, locations opened or beaten, what's set
// up there, and once-only events. The game state is still what everything reads.
import * as GS from './gameState.js'
import { places as room, on, publish, getRoomCode } from './ably.js'
import { fetchProgress, saveProgress, saveLoot } from './api.js'

function save(progress) {
  const roomCode = getRoomCode()
  if (roomCode) saveProgress(roomCode, progress).catch(err => console.warn('Progress not saved:', err))
}

export const savePlace = nodeId => save({ places: { [nodeId]: GS.getPlace(nodeId) } })
export const saveEvent = id => save({ events: [id] })

// Change the game state first, then share it: friends hear about it and the server keeps it
export const places = {
  share(data) { room.share(data); savePlace(data.nodeId) },
  on: room.on,
}

// ── Gold and items ─────────────────────────────────────────────────────────
// The server's totals replace the phone's on every sync, so anything won or lost has to be
// sent. before: GS.lootNow() from just before it happened.

export function saveSince(before, claim) { return saveLoot(getRoomCode(), GS.lootSince(before), claim) }

// Same for an event. Friends who arrive together each go through it on their own phone, but
// the party gets paid once: per room if it's a once-only event, otherwise per trip.
export function saveOutcome({ id, once }, before, trip) {
  const { gold, items } = GS.lootSince(before)
  if (gold || Object.keys(items).length) saveSince(before, once ? id : trip && `${id}@${trip}`)
  else if (once) saveEvent(id)
}

// Something happened that counts for the whole party: remember it, save it, tell friends
export function tellRoom(id) {
  GS.markEventTriggered(id)
  saveEvent(id)
  spots.share(id)
}

// Somebody emptied a secret spot, so it's empty for everyone. With a nodeId it's only
// empty for this visit, for whoever is there with them.
export const spots = {
  share(id, nodeId) { if (getRoomCode()) publish('spot:found', { id, nodeId }) },
  on: fn => on('spot:found', fn),
}

// ── Catching up ────────────────────────────────────────────────────────────

// Get the room's progress. True if there was news. If the server can't say, this phone
// carries on with its own copy, and hands over whatever the server missed next time.
export async function restoreProgress() {
  const roomCode = getRoomCode()
  if (!roomCode) return false
  try {
    const saved = await fetchProgress(roomCode)
    if (!saved.ready) return false
    const { changed, unsaved } = GS.applyProgress(saved)
    if (unsaved) save(unsaved)
    return changed
  } catch (err) {
    console.warn('Progress not loaded:', err)
    return false
  }
}
