// Where the party is. The gang moves as one, so every phone keeps the same two things:
//   node  the location everyone is at (registry 'currentNode')
//   leg   how many times the party has moved. If two phones disagree, the higher leg is right.
// Also kept on this device, so a reload puts you back where you were even if nobody else is on.

const key = room => 'tp_at:' + room

export const getLeg = registry => registry.get('leg') ?? 0

export function standAt(registry, node, leg) {
  registry.set('currentNode', node)
  registry.set('leg', leg)
  const room = registry.get('roomCode')
  if (room) localStorage.setItem(key(room), JSON.stringify({ node, leg }))
}

// First map since the page loaded: pick up from this device's copy, if the place still exists
export function restoreSpot(registry, nodes) {
  if (registry.get('currentNode')) return
  const { node, leg } = JSON.parse(localStorage.getItem(key(registry.get('roomCode')))) ?? {}
  if (nodes.some(n => n.id === node)) standAt(registry, node, leg)
}
