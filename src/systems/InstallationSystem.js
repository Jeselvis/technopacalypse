import * as GS from '../lib/gameState.js'

let _cache = null

async function loadDefs() {
  if (_cache) return _cache
  const res = await fetch('/data/installations.json')
  _cache = await res.json()
  return _cache
}

// Called each waypoint step during travel — accrues income, rolls complications.
export async function tick() {
  const defs     = await loadDefs()
  const installs = GS.getInstallations()
  const tick     = GS.incrementTick()

  for (const [nodeId, install] of Object.entries(installs)) {
    const def = defs.find(d => d.id === install.type)
    if (!def) continue

    const elapsed    = tick - install.startedAt
    const multiplier = install.level ?? 1
    const pending    = elapsed * def.incomePerTick * multiplier

    const updated = { ...install, pendingGold: pending }

    for (const comp of def.complications) {
      if (!updated.complications.includes(comp.id) && Math.random() < comp.chancePerTick) {
        updated.complications = [...updated.complications, comp.id]
      }
    }

    GS.setInstallation(nodeId, updated)
  }
}

// Set up an installation at a node. Returns false if unavailable or can't afford.
export async function setup(nodeId, type) {
  const defs          = await loadDefs()
  const def           = defs.find(d => d.id === type && d.nodeId === nodeId)
  if (!def) return false

  const locationState = GS.getLocationState(nodeId)
  if (def.availableWhen?.locationState && locationState !== def.availableWhen.locationState) return false

  const existing = GS.getInstallations()[nodeId]
  if (existing) return false  // already running

  if (def.setupCost?.gold && !GS.spendGold(def.setupCost.gold)) return false

  GS.setInstallation(nodeId, {
    type,
    startedAt:    GS.getGameTick(),
    level:        1,
    pendingGold:  0,
    complications: [],
  })
  return true
}

// Returns installation defs available to set up at a node right now.
export async function getAvailable(nodeId) {
  const defs          = await loadDefs()
  const locationState = GS.getLocationState(nodeId)
  const installs      = GS.getInstallations()

  return defs.filter(def => {
    if (def.nodeId !== nodeId) return false
    if (installs[nodeId]) return false
    if (def.availableWhen?.locationState && locationState !== def.availableWhen.locationState) return false
    return true
  })
}
