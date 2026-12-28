import { handleAuth, verifyJWT } from './auth.js'
import { ablyPresence, ablyPublish } from './ably.js'
import { runKevinCron } from './kevinCron.js'
import { KEVIN_ID, KEVIN_NAME, kevinLine } from './kevin.js'
import { replyAsKevin } from './kevinReply.js'
import { handleInventoryGet, handleInventoryAction, initRoomInventory } from './inventoryHandler.js'
import { handleProgressGet, handleProgressSave } from './progressHandler.js'
import { handleBattleState, handleBattleStart, handleBattlePick, handleBattleItem } from './battleHandler.js'

const MAX_PLAYERS = 4
const KEVIN_AGREE_MS = 2_000   // Kevin catches up, then the gang leaves

export default {
  async fetch(request, env, ctx) {
    try {
      return await handleRequest(request, env, ctx)
    } catch (err) {
      console.error('Worker error:', err)
      return json({ error: err?.message ?? 'Internal server error' }, 500)
    }
  },

  async scheduled(event, env) {
    await runKevinCron(env)
  }
}

async function handleRequest(request, env, ctx) {
    const url = new URL(request.url)

    if (request.method === 'OPTIONS') return cors()

    // Auth — no token needed
    if (url.pathname.startsWith('/api/auth/')) return handleAuth(request, env)

    // All other routes require a valid JWT
    const token = request.headers.get('Authorization')?.replace('Bearer ', '')
    const payload = token ? await verifyJWT(token, env.JWT_SECRET) : null
    if (!payload) return json({ error: 'Unauthorized' }, 401)

    // POST /api/rooms — create a room, return code
    if (url.pathname === '/api/rooms' && request.method === 'POST') {
      const code = randomCode()
      await env.DB.prepare('INSERT INTO rooms (code, created_by) VALUES (?, ?)')
        .bind(code, payload.sub).run()
      await initRoomInventory(code, env.DB)
      return json({ code })
    }

    // GET /api/rooms/:code — check room exists
    if (url.pathname.startsWith('/api/rooms/') && request.method === 'GET') {
      const code = url.pathname.split('/').pop().toUpperCase()
      const room = await env.DB.prepare('SELECT code FROM rooms WHERE code = ?').bind(code).first()
      if (!room) return json({ error: 'Room not found' }, 404)
      return json({ code })
    }

    // GET /api/ably-token — issue a signed Ably TokenRequest (no Ably REST call needed)
    if (url.pathname === '/api/ably-token' && request.method === 'GET') {
      const roomCode = url.searchParams.get('room')?.toUpperCase()
      if (!roomCode) return json({ error: 'Missing room' }, 400)

      const [keyName, keySecret] = env.ABLY_KEY.split(':')
      const token = await makeAblyToken(keyName, keySecret, payload.sub, roomCode)
      return json(token)
    }

    // POST /api/kevin/mention — someone said Kevin's name in chat, he answers
    if (url.pathname === '/api/kevin/mention' && request.method === 'POST') {
      const { roomCode, text } = await request.json()
      if (!roomCode || typeof text !== 'string' || !/kevin/i.test(text)) {
        return json({ error: 'Missing fields' }, 400)
      }
      const room = await env.DB.prepare('SELECT code FROM rooms WHERE code = ?').bind(roomCode).first()
      if (!room) return json({ error: 'Room not found' }, 404)

      // waitUntil keeps the Worker alive after we respond, long enough to "type"
      ctx.waitUntil(replyAsKevin(env, roomCode, payload.username, text.slice(0, 200)))
      return json({ ok: true })
    }

    // GET /api/inventory — fetch shared room state (called on join + before battle)
    if (url.pathname === '/api/inventory' && request.method === 'GET') {
      return handleInventoryGet(url, env)
    }

    // POST /api/inventory/action — buy / sell / use / drop / check
    if (url.pathname === '/api/inventory/action' && request.method === 'POST') {
      return handleInventoryAction(request, env, ctx)
    }

    // GET / POST /api/progress — chaos, locations and once-only events for the room
    if (url.pathname === '/api/progress' && request.method === 'GET')  return handleProgressGet(url, env)
    if (url.pathname === '/api/progress' && request.method === 'POST') return handleProgressSave(request, env)

    // GET  /api/battle/state — current session for rejoin
    if (url.pathname === '/api/battle/state' && request.method === 'GET') {
      return handleBattleState(url, env)
    }

    // POST /api/battle/start — start the room's fight, or join it
    if (url.pathname === '/api/battle/start' && request.method === 'POST') {
      return handleBattleStart(request, env, payload)
    }

    // POST /api/battle/pick — record action, resolve round when all present picked
    if (url.pathname === '/api/battle/pick' && request.method === 'POST') {
      return handleBattlePick(request, env, payload, ctx)
    }

    // POST /api/battle/item — apply an item to the shared fight
    if (url.pathname === '/api/battle/item' && request.method === 'POST') {
      return handleBattleItem(request, env, payload)
    }

    // POST /api/vote — record vote, check consensus, publish if resolved
    if (url.pathname === '/api/vote' && request.method === 'POST') {
      const { roomCode, nodeId } = await request.json()
      if (!roomCode || !nodeId) return json({ error: 'Missing fields' }, 400)

      // Upsert this player's vote
      await env.DB.prepare(
        'INSERT INTO votes (room_code, user_id, node_id) VALUES (?, ?, ?) ON CONFLICT(room_code, user_id) DO UPDATE SET node_id = excluded.node_id'
      ).bind(roomCode, payload.sub, nodeId).run()

      // Broadcast updated vote map to room
      const allVotes = await env.DB.prepare('SELECT user_id, node_id FROM votes WHERE room_code = ?').bind(roomCode).all()
      const voteMap  = Object.fromEntries(allVotes.results.map(r => [r.user_id, r.node_id]))
      await ablyPublish(`room:${roomCode}`, 'vote:update', { votes: voteMap }, env.ABLY_KEY)

      // Who is actually here? Presence lists a player twice while an old connection
      // lingers after a rejoin, so count people, not connections.
      // If Ably can't say, this throws: guessing "nobody's here" would let one vote move everyone.
      const members = await ablyPresence(`room:${roomCode}`, env.ABLY_KEY)
      const present = new Set(members.map(m => m.clientId))
      present.add(payload.sub)
      present.delete(KEVIN_ID)

      // Only players who are here count — a vote left by someone who quit can't block the gang
      const votesHere   = allVotes.results.filter(r => present.has(r.user_id))
      const uniqueNodes = new Set(votesHere.map(r => r.node_id))

      if (votesHere.length === present.size && uniqueNodes.size === 1) {
        // Clearing the votes claims the result, so two simultaneous last votes resolve once
        const cleared = await env.DB.prepare('DELETE FROM votes WHERE room_code = ?').bind(roomCode).run()
        if (cleared.meta.changes > 0) {
          // waitUntil keeps the Worker alive past the response; a bare setTimeout is dropped
          ctx.waitUntil(resolveVote(roomCode, nodeId, env))
        }
      }

      return json({ ok: true })
    }

    return json({ error: 'Not found' }, 404)
}

async function resolveVote(roomCode, nodeId, env) {
  await new Promise(resolve => setTimeout(resolve, KEVIN_AGREE_MS))
  try {
    await ablyPublish(`room:${roomCode}`, 'chat:message', {
      userId: KEVIN_ID, username: KEVIN_NAME,
      text: kevinLine('vote', { node: nodeId }), ts: Date.now()
    }, env.ABLY_KEY)
  } finally {
    // Kevin's chat line failing must never strand the party
    await ablyPublish(`room:${roomCode}`, 'vote:resolved', { nodeId, trip: crypto.randomUUID() }, env.ABLY_KEY)
  }
}

function randomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  return Array.from(crypto.getRandomValues(new Uint8Array(4)), b => chars[b % chars.length]).join('')
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' }
  })
}

async function makeAblyToken(keyName, keySecret, clientId, roomCode) {
  const capability = JSON.stringify({ [`room:${roomCode}`]: ['subscribe', 'publish', 'presence'] })
  const timestamp  = Date.now()
  const nonce      = crypto.randomUUID().replace(/-/g, '')
  const ttl        = 3_600_000

  const text = `${keyName}\n${ttl}\n${capability}\n${clientId}\n${timestamp}\n${nonce}\n`
  const key  = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(keySecret),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']
  )
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(text))
  const mac = btoa(String.fromCharCode(...new Uint8Array(sig)))

  return { keyName, timestamp, nonce, ttl, capability, clientId, mac }
}

function cors() {
  return new Response(null, {
    status: 204,
    headers: {
      'Access-Control-Allow-Origin':  '*',
      'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    }
  })
}
