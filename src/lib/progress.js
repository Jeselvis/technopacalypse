// Keeps what the party has done saved for the whole room, so a reload or a friend who
// joins later starts from where the gang is: chaos, locations opened or beaten, what's set
// up there, and once-only events. The game state is still what everything reads.
import * as GS from './gameState.js'
import { places as room, getRoomCode } from './ably.js'
import { fetchProgress, saveProgress } from './api.js'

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
