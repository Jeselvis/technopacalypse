import * as GS from '../lib/gameState.js'
import { emit } from './EventBus.js'

let _mapCache = null

async function loadMap() {
  if (_mapCache) return _mapCache
  const res  = await fetch('/data/map.json')
  _mapCache  = await res.json()
  return _mapCache
}

export function getState(nodeId) {
  return GS.getLocationState(nodeId)
}

export function setState(nodeId, state) {
  GS.setLocationState(nodeId, state)
}

// Returns node ids reachable from a given node (direct edges only).
export async function getReachable(nodeId) {
  const map       = await loadMap()
  const connected = new Set()
  for (const edge of map.edges) {
    if (edge.from === nodeId) connected.add(edge.to)
    if (edge.to   === nodeId) connected.add(edge.from)
  }
  return [...connected]
}

// Call after boss cleared, enough encounters done, etc.
// trigger: 'boss_cleared' | 'gang_controls'
export function checkTransition(nodeId, trigger) {
  const current = GS.getLocationState(nodeId)

  if (trigger === 'boss_cleared' && current === 'active') {
    setState(nodeId, 'cleared')
    emit('locationCleared', { nodeId })
    return 'cleared'
  }
  if (trigger === 'gang_controls' && current === 'cleared') {
    setState(nodeId, 'controlled')
    emit('locationControlled', { nodeId })
    return 'controlled'
  }
  return current
}
