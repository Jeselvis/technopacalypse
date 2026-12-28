// What the party has done, saved per room: how stirred up each location is, which ones
// are open or beaten, what's been set up there, and which once-only events have happened.

// In order. A location only ever moves forward, so an old copy on somebody's phone can't undo anything.
const STATES = 'undiscovered,active,cleared,controlled'

// GET /api/progress?room=CODE
export async function handleProgressGet(url, env) {
  const roomCode = url.searchParams.get('room')?.toUpperCase()
  if (!roomCode) return _json({ error: 'Missing room' }, 400)
  try {
    const [places, events] = await Promise.all([
      env.DB.prepare('SELECT node_id, state, chaos, install FROM room_places WHERE room_code = ?').bind(roomCode).all(),
      env.DB.prepare("SELECT event_id FROM room_events WHERE room_code = ? AND event_id NOT LIKE '%@%'").bind(roomCode).all(),
    ])
    // Names with an @ are arrivals that have been paid for (see saveOutcome), no use to phones
    return _json({
      ready:  true,
      places: Object.fromEntries(places.results.map(r =>
        [r.node_id, { state: r.state, chaos: r.chaos, install: r.install && JSON.parse(r.install) }])),
      events: events.results.map(r => r.event_id),
    })
  } catch (err) {
    if (_noTables(err)) return _json({ ready: false })
    throw err
  }
}

// POST /api/progress { roomCode, places: { nodeId: { state, chaos, install? } }, events: [id] }
export async function handleProgressSave(request, env) {
  const { roomCode, places = {}, events = [] } = await request.json().catch(() => ({}))
  const rows = Object.entries(places)
  if (!roomCode || !Array.isArray(events) || !events.every(id => typeof id === 'string') ||
      !rows.every(([, p]) => STATES.split(',').includes(p?.state) && Number.isInteger(p.chaos)))
    return _json({ error: 'Bad progress' }, 400)

  const writes = [
    ...rows.map(([nodeId, { state, chaos, install }]) => env.DB.prepare(`
      INSERT INTO room_places (room_code, node_id, state, chaos, install) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(room_code, node_id) DO UPDATE SET
        state   = CASE WHEN instr('${STATES}', excluded.state) > instr('${STATES}', state) THEN excluded.state ELSE state END,
        chaos   = excluded.chaos,
        install = COALESCE(excluded.install, install)
    `).bind(roomCode, nodeId, state, chaos, install ? JSON.stringify(install) : null)),
    ...events.map(id => _addEvent(roomCode, id, env.DB)),
  ]
  try {
    if (writes.length) await env.DB.batch(writes)
    return _json({ ok: true })
  } catch (err) {
    if (_noTables(err)) return _json({ ok: false })
    throw err
  }
}

// True the first time a room claims this. Also marks a once-only event as done.
export async function claimOnce(roomCode, claim, DB) {
  try {
    return (await _addEvent(roomCode, claim, DB).run()).meta.changes > 0
  } catch (err) {
    if (_noTables(err)) return true
    throw err
  }
}

const _addEvent = (roomCode, id, DB) =>
  DB.prepare('INSERT OR IGNORE INTO room_events (room_code, event_id) VALUES (?, ?)').bind(roomCode, id)

// The tables come from schema.sql, which is run by hand. Until then phones keep their own copy.
const _noTables = err => /no such table/i.test(err?.message)

function _json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' }
  })
}
