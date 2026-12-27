// Remembers which hero a player picked in a room, so rejoining skips the picker.
// Kept per user + room, on this device — same scope as tp_last_room.

const key = (userId, roomCode) => `tp_hero:${userId}:${roomCode.toUpperCase()}`

export function saveHeroPick(userId, roomCode, heroId) {
  if (!userId || !roomCode) return
  localStorage.setItem(key(userId, roomCode), heroId)
}

// Returns null if nothing is saved, or if the saved hero is no longer playable
export function getHeroPick(userId, roomCode, heroes) {
  if (!userId || !roomCode) return null
  const id = localStorage.getItem(key(userId, roomCode))
  return heroes.some(h => h.id === id && h.id !== 'kevin') ? id : null
}

export function clearHeroPick(userId, roomCode) {
  if (!userId || !roomCode) return
  localStorage.removeItem(key(userId, roomCode))
}
