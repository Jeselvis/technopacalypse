import { ablyPublish, ablyPresence } from './ably.js'

const KEVIN_LINES   = ['why is it looking at me', 'guys should we stick together', 'haha nice one', 'i took off work for this']
const KEVIN_ACTIONS = ['Attack', 'Attack', 'Attack', 'Ability', 'Guard']

// GET /api/battle/state?room=CODE — current session (for rejoin mid-fight)
export async function handleBattleState(url, env) {
  const roomCode = url.searchParams.get('room')?.toUpperCase()
  if (!roomCode) return _json({ error: 'Missing room' }, 400)

  const session = await env.DB.prepare(
    'SELECT * FROM battle_sessions WHERE room_code = ?'
  ).bind(roomCode).first()

  if (!session) return _json({ session: null })

  const data    = JSON.parse(session.session_data)
  const partyHp = JSON.parse(session.party_hp)

  return _json({
    session: {
      bossId:   session.boss_id,
      round:    session.round,
      bossHp:   session.boss_hp,
      bossMax:  data.bossMax,
      partyHp,
      roster:   data.roster,
      status:   session.status,
    }
  })
}

// POST /api/battle/start — create or return existing session, broadcast battle:start
export async function handleBattleStart(request, env) {
  const { roomCode, bossId, bossHp, sessionData } = await request.json()
  // sessionData: { bossMax, bossMoves[], roster[], goldReward, winText, loseText }
  if (!roomCode || !bossId) return _json({ error: 'Missing fields' }, 400)

  const existing = await env.DB.prepare(
    'SELECT boss_hp, party_hp, session_data, round, status FROM battle_sessions WHERE room_code = ?'
  ).bind(roomCode).first()

  if (existing && existing.status === 'picking') {
    // Battle already started — return current state so late-joiner can sync
    const data    = JSON.parse(existing.session_data)
    const partyHp = JSON.parse(existing.party_hp)
    return _json({ exists: true, bossHp: existing.boss_hp, bossMax: data.bossMax, partyHp, round: existing.round, roster: data.roster })
  }

  // Fresh battle
  const partyHp = {}
  for (const h of sessionData.roster) partyHp[h.id] = h.hp

  await env.DB.prepare(`
    INSERT INTO battle_sessions (room_code, boss_id, round, boss_hp, party_hp, session_data, status)
    VALUES (?, ?, 1, ?, ?, ?, 'picking')
    ON CONFLICT(room_code) DO UPDATE SET
      boss_id = excluded.boss_id, round = 1, boss_hp = excluded.boss_hp,
      party_hp = excluded.party_hp, session_data = excluded.session_data, status = 'picking'
  `).bind(roomCode, bossId, bossHp, JSON.stringify(partyHp), JSON.stringify(sessionData)).run()

  await ablyPublish(`room:${roomCode}`, 'battle:start', {
    bossId, bossHp, bossMax: sessionData.bossMax, roster: sessionData.roster
  }, env.ABLY_KEY)

  return _json({ ok: true, bossHp, partyHp, round: 1 })
}

// POST /api/battle/pick — record action, resolve round when all present players picked
export async function handleBattlePick(request, env, payload, ctx) {
  const { roomCode, action, heroId } = await request.json()
  if (!roomCode || !action || !heroId) return _json({ error: 'Missing fields' }, 400)

  const session = await env.DB.prepare(
    'SELECT * FROM battle_sessions WHERE room_code = ?'
  ).bind(roomCode).first()
  if (!session || session.status === 'done') return _json({ error: 'No active battle' }, 404)

  // Upsert pick (player can change their mind until round resolves)
  await env.DB.prepare(`
    INSERT INTO battle_picks (room_code, round, user_id, hero_id, action) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(room_code, round, user_id) DO UPDATE SET hero_id = excluded.hero_id, action = excluded.action
  `).bind(roomCode, session.round, payload.sub, heroId, action).run()

  // Tell everyone this player is ready (not what they picked)
  await ablyPublish(`room:${roomCode}`, 'battle:picked', { userId: payload.sub, heroId }, env.ABLY_KEY)

  // Check if all present (non-Kevin) players have picked
  const members = await ablyPresence(`room:${roomCode}`, env.ABLY_KEY)
  const present = [...new Set(members.map(m => m.clientId).filter(id => id !== 'kevin-bot'))]

  const picks = await env.DB.prepare(
    'SELECT user_id, hero_id, action FROM battle_picks WHERE room_code = ? AND round = ?'
  ).bind(roomCode, session.round).all()

  const pickedUsers = new Set(picks.results.map(p => p.user_id))
  const allPicked   = present.every(uid => pickedUsers.has(uid))

  if (allPicked) {
    ctx.waitUntil(_resolveRound(roomCode, session, picks.results, env))
  }

  return _json({ ok: true })
}

// ── Round resolution ──────────────────────────────────────────────────────────

async function _resolveRound(roomCode, session, picks, env) {
  const data    = JSON.parse(session.session_data)
  const partyHp = JSON.parse(session.party_hp)
  const { bossMoves, roster, goldReward, winText, loseText, bossMax } = data

  let bossHp = session.boss_hp
  const log  = []
  const partyActions = []

  // Build heroId → action map
  const heroPickMap = Object.fromEntries(picks.map(p => [p.hero_id, p.action]))

  // Party actions (roster order)
  for (const hero of roster) {
    if ((partyHp[hero.id] ?? 0) <= 0) continue

    const action = hero.id === 'kevin'
      ? KEVIN_ACTIONS[Math.floor(Math.random() * KEVIN_ACTIONS.length)]
      : (heroPickMap[hero.id] ?? 'Attack')  // Auto-Attack if timer expired

    let damage = 0, healed = 0, selfDamage = 0

    switch (action) {
      case 'Attack': {
        damage = _rand(hero.attack * 0.8, hero.attack * 1.2)
        bossHp -= damage
        log.push(`${hero.name} hits for ${damage}.`)
        break
      }
      case 'Ability': {
        const ab = hero.ability
        if (ab.heal) {
          healed = ab.heal
          for (const h of roster) {
            if ((partyHp[h.id] ?? 0) > 0)
              partyHp[h.id] = Math.min(h.maxHp, (partyHp[h.id] ?? 0) + healed)
          }
          log.push(`${hero.name}: ${ab.name}. Party heals ${healed}.`)
        } else if (ab.damage) {
          damage = _rand(...ab.damage)
          bossHp -= damage
          if (ab.selfDamage) {
            selfDamage = ab.selfDamage
            partyHp[hero.id] = Math.max(0, (partyHp[hero.id] ?? 0) - selfDamage)
          }
          log.push(`${hero.name}: ${ab.name}, ${damage} damage.${ab.selfDamage ? ` (costs ${selfDamage} HP)` : ''}`)
        }
        break
      }
      case 'Guard': {
        log.push(`${hero.name} guards.`)
        break
      }
      case 'Be a Dick': {
        const kevin = roster.find(h => h.id === 'kevin')
        if (kevin && (partyHp.kevin ?? 0) > 0) {
          partyHp.kevin = Math.max(0, (partyHp.kevin ?? 0) - 150)
          log.push(`Kevin takes the hit.`)
        } else {
          log.push(`You are a dick to nobody in particular.`)
        }
        break
      }
    }

    partyActions.push({ heroId: hero.id, action, damage, healed, selfDamage })
  }

  // Boss turn
  let bossMove = null
  bossHp = Math.max(0, bossHp)

  if (bossHp > 0) {
    const guardedIds  = partyActions.filter(a => a.action === 'Guard').map(a => a.heroId)
    const aliveHeroes = roster.filter(h => (partyHp[h.id] ?? 0) > 0)

    if (aliveHeroes.length > 0) {
      bossMove = bossMoves.some(m => m.weight != null) ? _pickWeighted(bossMoves) : bossMoves[Math.floor(Math.random() * bossMoves.length)]
      const targets = bossMove.aoe ? aliveHeroes : [aliveHeroes[Math.floor(Math.random() * aliveHeroes.length)]]

      let totalDmg = 0
      for (const target of targets) {
        let d = _rand(...bossMove.damage)
        if (guardedIds.includes(target.id)) d = Math.round(d / 2)
        if (bossMove.vulnerable?.includes(target.id)) d = Math.round(d * (bossMove.vulnMultiplier ?? 2))
        partyHp[target.id] = Math.max(0, (partyHp[target.id] ?? 0) - d)
        totalDmg += d
      }

      const targetName = bossMove.aoe ? 'everyone' : targets[0].name
      log.push(`${bossMove.name}: ${(bossMove.line ?? '').replace('{target}', targetName)}${totalDmg ? ` ${totalDmg}.` : ''}`)
    }
  }

  // Kevin quip
  if ((partyHp.kevin ?? 0) > 0 && Math.random() < 0.33)
    log.push(`[Kevin] ${KEVIN_LINES[Math.floor(Math.random() * KEVIN_LINES.length)]}`)

  // Reset guards
  partyActions.forEach(a => { if (a.action === 'Guard') a.guard = true })

  const won  = bossHp <= 0
  const lost = !won && Object.values(partyHp).every(hp => hp <= 0)
  const newStatus = (won || lost) ? 'done' : 'picking'

  await env.DB.prepare(`
    UPDATE battle_sessions SET boss_hp = ?, party_hp = ?, round = ?, status = ?
    WHERE room_code = ?
  `).bind(bossHp, JSON.stringify(partyHp), session.round + 1, newStatus, roomCode).run()

  await env.DB.prepare('DELETE FROM battle_picks WHERE room_code = ? AND round = ?')
    .bind(roomCode, session.round).run()

  await ablyPublish(`room:${roomCode}`, 'battle:round', {
    round: session.round,
    partyActions,
    bossMove,
    hpAfter: { boss: bossHp, bossMax, party: partyHp },
    log,
    won,
    lost,
    goldReward: won ? (goldReward ?? 0) : 0,
  }, env.ABLY_KEY)

  if (won || lost) {
    await ablyPublish(`room:${roomCode}`, 'battle:end', {
      result:    won ? 'win' : 'lose',
      goldReward: won ? (goldReward ?? 0) : 0,
      message:   won ? (winText ?? 'Victory!') : (loseText ?? 'Defeated.'),
    }, env.ABLY_KEY)
  }
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function _rand(min, max) { return Math.round(min + Math.random() * (max - min)) }

function _pickWeighted(moves) {
  const total = moves.reduce((s, m) => s + (m.weight ?? 1), 0)
  let roll = Math.random() * total
  for (const m of moves) { roll -= (m.weight ?? 1); if (roll <= 0) return m }
  return moves[moves.length - 1]
}

function _json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' }
  })
}
