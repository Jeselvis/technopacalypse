const BASE = '/api/auth'

function authHeader() {
  return { 'Authorization': `Bearer ${localStorage.getItem('tp_token')}` }
}

async function safeJson(res) {
  try { return await res.json() } catch { return {} }
}

export async function createRoom() {
  const res  = await fetch('/api/rooms', { method: 'POST', headers: authHeader() })
  const data = await safeJson(res)
  if (!res.ok) throw new Error(data.error ?? `Server error (${res.status})`)
  return data.code
}

export async function joinRoom(code) {
  const res  = await fetch(`/api/rooms/${code.toUpperCase()}`, { headers: authHeader() })
  const data = await safeJson(res)
  if (!res.ok) throw new Error(data.error ?? `Server error (${res.status})`)
  return data
}

async function post(path, body) {
  const res = await fetch(BASE + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  })
  const data = await safeJson(res)
  if (!res.ok) {
    const err = new Error(data.error ?? 'Request failed')
    err.code = data.code ?? null
    throw err
  }
  return data
}

export async function register(username, password) {
  const data = await post('/register', { username, password })
  localStorage.setItem('tp_token', data.token)
  localStorage.setItem('tp_user', JSON.stringify({ id: data.id, username: data.username }))
  return data
}

export async function login(username, password) {
  const data = await post('/login', { username, password })
  localStorage.setItem('tp_token', data.token)
  localStorage.setItem('tp_user', JSON.stringify({ id: data.id, username: data.username }))
  return data
}

export function logout() {
  localStorage.removeItem('tp_token')
  localStorage.removeItem('tp_user')
}

export function getSession() {
  const token = localStorage.getItem('tp_token')
  const user  = localStorage.getItem('tp_user')
  if (!token || !user) return null
  return { token, user: JSON.parse(user) }
}

// ── Saving ─────────────────────────────────────────────────────────────────

// Saves go out one at a time, and nothing is fetched until they're in, so the map can't
// load a copy from before the thing that just happened.
let line = Promise.resolve()

function save(path, body) {
  const sent = line.then(async () => {
    const res = await fetch(path, {
      method:    'POST',
      headers:   { 'Content-Type': 'application/json', ...authHeader() },
      body:      JSON.stringify(body),
      keepalive: true,   // still goes out if they close the page
      signal:    AbortSignal.timeout(8000)
    })
    if (!res.ok) throw new Error((await safeJson(res)).error ?? `Save failed (${res.status})`)
  })
  line = sent.catch(() => {})
  return sent
}

export const saveProgress = (roomCode, progress) => save('/api/progress', { roomCode, ...progress })

export async function fetchProgress(roomCode) {
  await line
  const res = await fetch(`/api/progress?room=${roomCode}`, { headers: authHeader() })
  if (!res.ok) throw new Error(`Progress fetch failed (${res.status})`)
  return res.json()
}

// ── Inventory ──────────────────────────────────────────────────────────────

export async function fetchInventory(roomCode) {
  await line
  const res  = await fetch(`/api/inventory?room=${roomCode}`, { headers: authHeader() })
  const data = await safeJson(res)
  if (!res.ok) throw new Error(data.error ?? `Inventory fetch failed (${res.status})`)
  return data
}

export async function inventoryAction(roomCode, action, params = {}) {
  const res  = await fetch('/api/inventory/action', {
    method:  'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body:    JSON.stringify({ roomCode, action, ...params })
  })
  const data = await safeJson(res)
  if (!res.ok) throw new Error(data.error ?? `Inventory action failed (${res.status})`)
  return data
}

// Tell the server what an outcome won or lost, or the next sync takes it back.
// Never throws, and gives up after a few seconds so nothing waits on it for long.
// claim: a name for this loot, if other phones might send it too. The server pays each claim once.
export async function saveLoot(roomCode, { gold, items = {} }, claim) {
  if (!roomCode || (!gold && !Object.keys(items).length)) return
  const late = new Promise(resolve => setTimeout(resolve, 4000))
  const sent = save('/api/inventory/action', { roomCode, action: 'loot', gold, items, claim }).catch(err => console.warn('Loot not saved:', err))
  await Promise.race([sent, late])
}

// ── Boss fights ────────────────────────────────────────────────────────────

// The room's fight, or null. live: still going, so you can join it.
export async function fetchBattle(roomCode) {
  const res = await fetch(`/api/battle/state?room=${roomCode}`, { headers: authHeader() })
  if (!res.ok) throw new Error(`Battle fetch failed (${res.status})`)
  return (await res.json()).session
}

// what: 'start' (or join) | 'pick' | 'item'
export async function battleRequest(what, body) {
  const res  = await fetch(`/api/battle/${what}`, {
    method:  'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body:    JSON.stringify(body)
  })
  const data = await safeJson(res)
  if (!res.ok) throw Object.assign(new Error(data.error ?? `Battle ${what} failed (${res.status})`), { status: res.status })
  return data
}
