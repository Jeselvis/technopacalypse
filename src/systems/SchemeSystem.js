import * as GS from '../lib/gameState.js'

export const TAGS = ['weird', 'sneaky', 'aggressive', 'defensive', 'selfish']

export function setScheme(tags, resolveAt) {
  GS.setActiveScheme({ tags: Array.isArray(tags) ? tags : [tags], resolveAt })
}

// Called when travel destination is confirmed — locks scheme to that node.
export function lockToDestination(nodeId) {
  const scheme = GS.getActiveScheme()
  if (!scheme) return
  GS.setActiveScheme({ ...scheme, resolveAt: nodeId })
}

export function clearScheme() {
  GS.setActiveScheme(null)
}

export function getScheme() {
  return GS.getActiveScheme()
}

export function hasTag(tag) {
  return GS.getActiveScheme()?.tags.includes(tag) ?? false
}
