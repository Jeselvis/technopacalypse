import { ablyPublish } from './ably.js'
import { claimOnce } from './progressHandler.js'

// GET /api/inventory?room=CODE — fetch current shared state for a room
export async function handleInventoryGet(url, env) {
  const roomCode = url.searchParams.get('room')?.toUpperCase()
  if (!roomCode) return _json({ error: 'Missing room' }, 400)
  return _json(await _currentState(roomCode, env.DB))
}

// POST /api/inventory/action — buy / buyback / sell / use / drop / loot / check
export async function handleInventoryAction(request, env, ctx) {
  const body = await request.json().catch(() => null)
  if (!body) return _json({ error: 'Bad request' }, 400)

  const { roomCode, action, itemId, price = 0, nodeId, returnChance = 0 } = body
  if (!roomCode || !action) return _json({ error: 'Missing fields' }, 400)

  const { DB, ABLY_KEY } = env

  switch (action) {

    case 'buy': {
      // Atomically deduct gold — no change means insufficient funds
      const gr = await DB.prepare(
        'UPDATE room_gold SET gold = gold - ? WHERE room_code = ? AND gold >= ?'
      ).bind(price, roomCode, price).run()
      if (gr.meta.changes === 0) return _json({ error: 'Insufficient gold' }, 402)

      // If this item has limited stock, decrement it
      const sr = await DB.prepare(
        'UPDATE shop_stock SET qty = qty - 1 WHERE item_id = ? AND qty > 0'
      ).bind(itemId).run()
      // A shop_stock row exists but qty was already 0 → out of stock; refund gold
      const stockRow = await DB.prepare(
        'SELECT qty FROM shop_stock WHERE item_id = ?'
      ).bind(itemId).first()
      if (stockRow !== null && sr.meta.changes === 0) {
        await DB.prepare('UPDATE room_gold SET gold = gold + ? WHERE room_code = ?')
          .bind(price, roomCode).run()
        return _json({ error: 'Out of stock' }, 409)
      }

      await DB.prepare(
        'INSERT INTO room_inventory (room_code, item_id, qty) VALUES (?, ?, 1) ' +
        'ON CONFLICT(room_code, item_id) DO UPDATE SET qty = qty + 1'
      ).bind(roomCode, itemId).run()
      break
    }

    case 'sell': {
      const ir = await DB.prepare(
        'UPDATE room_inventory SET qty = qty - 1 WHERE room_code = ? AND item_id = ? AND qty > 0'
      ).bind(roomCode, itemId).run()
      if (ir.meta.changes === 0) return _json({ error: 'Item not in inventory' }, 409)

      await DB.prepare('UPDATE room_gold SET gold = gold + ? WHERE room_code = ?')
        .bind(price, roomCode).run()

      if (returnChance > 0 && Math.random() < returnChance && nodeId) {
        await DB.prepare(
          'INSERT INTO room_location_items (room_code, node_id, item_id, qty) VALUES (?, ?, ?, 1) ' +
          'ON CONFLICT(room_code, node_id, item_id) DO UPDATE SET qty = qty + 1'
        ).bind(roomCode, nodeId, itemId).run()
      }
      break
    }

    // Take back something the party sold or dropped here
    case 'buyback': {
      if (!nodeId || !Number.isInteger(price) || price < 0) return _json({ error: 'Bad request' }, 400)
      const taken = await DB.prepare(
        'UPDATE room_location_items SET qty = qty - 1 WHERE room_code = ? AND node_id = ? AND item_id = ? AND qty > 0'
      ).bind(roomCode, nodeId, itemId).run()
      if (taken.meta.changes === 0) return _json({ error: 'Out of stock' }, 409)

      const paid = await DB.prepare(
        'UPDATE room_gold SET gold = gold - ? WHERE room_code = ? AND gold >= ?'
      ).bind(price, roomCode, price).run()
      if (paid.meta.changes === 0) {
        await DB.prepare(
          'UPDATE room_location_items SET qty = qty + 1 WHERE room_code = ? AND node_id = ? AND item_id = ?'
        ).bind(roomCode, nodeId, itemId).run()
        return _json({ error: 'Insufficient gold' }, 402)
      }

      await DB.prepare(
        'INSERT INTO room_inventory (room_code, item_id, qty) VALUES (?, ?, 1) ' +
        'ON CONFLICT(room_code, item_id) DO UPDATE SET qty = qty + 1'
      ).bind(roomCode, itemId).run()
      break
    }

    case 'use': {
      await DB.prepare(
        'UPDATE room_inventory SET qty = qty - 1 WHERE room_code = ? AND item_id = ? AND qty > 0'
      ).bind(roomCode, itemId).run()
      break
    }

    case 'drop': {
      await DB.prepare(
        'UPDATE room_inventory SET qty = qty - 1 WHERE room_code = ? AND item_id = ? AND qty > 0'
      ).bind(roomCode, itemId).run()

      if (returnChance > 0 && Math.random() < returnChance && nodeId) {
        await DB.prepare(
          'INSERT INTO room_location_items (room_code, node_id, item_id, qty) VALUES (?, ?, ?, 1) ' +
          'ON CONFLICT(room_code, node_id, item_id) DO UPDATE SET qty = qty + 1'
        ).bind(roomCode, nodeId, itemId).run()
      }
      break
    }

    // Something happened to the party: gold and items it won or lost.
    // Friends who arrive together all send theirs, so a claim is only paid the first time.
    case 'loot': {
      const { gold = 0, items = {}, claim } = body
      const entries = Object.entries(items)
      if (!Number.isInteger(gold) || entries.length > 10 || !entries.every(([, n]) => Number.isInteger(n)))
        return _json({ error: 'Bad loot' }, 400)
      if (claim && !await claimOnce(roomCode, String(claim), DB)) break

      const changes = entries.map(([id, n]) => n > 0
        ? DB.prepare(
            'INSERT INTO room_inventory (room_code, item_id, qty) VALUES (?, ?, ?) ' +
            'ON CONFLICT(room_code, item_id) DO UPDATE SET qty = qty + excluded.qty'
          ).bind(roomCode, id, n)
        : DB.prepare(
            'UPDATE room_inventory SET qty = MAX(0, qty + ?) WHERE room_code = ? AND item_id = ?'
          ).bind(n, roomCode, id))
      if (gold) changes.push(addRoomGold(roomCode, gold, DB))
      if (changes.length) await DB.batch(changes)
      break
    }

    case 'check':
      break  // just broadcast current state

    default:
      return _json({ error: 'Unknown action' }, 400)
  }

  // Broadcast full state to all room members after every mutation
  ctx.waitUntil(
    _currentState(roomCode, DB)
      .then(state => ablyPublish(`room:${roomCode}`, 'inventory:sync', state, ABLY_KEY))
  )

  return _json({ ok: true })
}

// Called on room creation to seed the gold row
export async function initRoomInventory(roomCode, DB) {
  await DB.prepare(
    'INSERT OR IGNORE INTO room_gold (room_code, gold) VALUES (?, 100)'
  ).bind(roomCode).run()
}

export function addRoomGold(roomCode, amount, DB) {
  return DB.prepare('UPDATE room_gold SET gold = MAX(0, gold + ?) WHERE room_code = ?').bind(amount, roomCode)
}

// ── Internal ──────────────────────────────────────────────────────────────────

async function _currentState(roomCode, DB) {
  const [goldRow, invRows, locRows, stockRows] = await Promise.all([
    DB.prepare('SELECT gold FROM room_gold WHERE room_code = ?').bind(roomCode).first(),
    DB.prepare('SELECT item_id, qty FROM room_inventory WHERE room_code = ? AND qty > 0').bind(roomCode).all(),
    DB.prepare('SELECT node_id, item_id, qty FROM room_location_items WHERE room_code = ? AND qty > 0').bind(roomCode).all(),
    DB.prepare('SELECT item_id, qty FROM shop_stock').all(),
  ])

  const inventory = invRows.results.map(r => ({ id: r.item_id, qty: r.qty }))
  const shopStock = Object.fromEntries(stockRows.results.map(r => [r.item_id, r.qty]))

  const locationItems = {}
  for (const r of locRows.results) {
    if (!locationItems[r.node_id]) locationItems[r.node_id] = []
    locationItems[r.node_id].push({ id: r.item_id, qty: r.qty })
  }

  return { gold: goldRow?.gold ?? 100, inventory, locationItems, shopStock }
}

function _json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' }
  })
}
