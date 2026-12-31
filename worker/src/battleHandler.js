import { ablyPublish, ablyPresence } from './ably.js'
import { addRoomGold } from './inventoryHandler.js'
import { addSide, tickSides, hitFor, hurtFor, acheFor, tooWired, inSight } from './sideEffects.js'
import { getUp, sitsOut, skipTurns } from './bossTricks.js'

const KEVIN_LINES   = ['why is it looking at me', 'guys should we stick together', 'haha nice one', 'i took off work for this']
const KEVIN_ACTIONS = ['Attack', 'Attack', 'Attack', 'Ability', 'Guard', 'Dodge']

const PARTY_SIZE  = 4         // friends first, then Kevin, then helpers to fill up
const MAX_PLAYERS = 4
const ROUND_LIMIT = 28_000    // phones pick for you at 20s; after this the round goes without you
const ABANDONED   = 120_000   // no round for this long: nobody's coming back to it
const TRIES       = 6
const POISON      = 20        // HP a round, same as in Battle.js

// The fight lives in one battle_sessions row that several phones change at once.
// Every write only goes through if nobody else has changed the row since we read it;
// otherwise read it again and redo the work.
//
// session_data: { bossMax, bossMoves[], goldReward, winText, loseText, nodeId, roster[], rev, roundAt, seq, dodging[] }
//   rev goes up when the roster changes, seq whenever anybody's HP might have. Messages
//   can arrive out of order, so phones ignore HP with a lower seq than they already have.
//   poisoned[] in session_data: keys of whoever is losing HP every round until an item cures them.
//   revive, gotUp and skips in session_data: see bossTricks.js
//   sides in session_data: { key: [side effects] }, what items did to people, see sideEffects.js
// roster[]:     { key, userId?, id, name, maxHp, attack, ability }
//   key is the player's user id, or the hero id for Kevin and helpers. Two players can
//   bring the same hero, so HP and actions go by key.

const _read = (roomCode, env) =>
  env.DB.prepare('SELECT * FROM battle_sessions WHERE room_code = ?').bind(roomCode).first()

async function _write(before, { bossId = before.boss_id, bossHp, partyHp, data, round, status = 'picking' }, env) {
  data.seq = (data.seq ?? 0) + 1
  const res = await env.DB.prepare(`
    UPDATE battle_sessions SET boss_id = ?, boss_hp = ?, party_hp = ?, session_data = ?, round = ?, status = ?
    WHERE room_code = ? AND round = ? AND status = ? AND party_hp = ? AND session_data = ?
  `).bind(bossId, bossHp, JSON.stringify(partyHp), JSON.stringify(data), round, status,
          before.room_code, before.round, before.status, before.party_hp, before.session_data).run()
  return res.meta.changes === 1
}

function _state(session) {
  const data = JSON.parse(session.session_data)
  return {
    bossId: session.boss_id, bossHp: session.boss_hp, bossMax: data.bossMax, poisoned: data.poisoned ?? [], sides: data.sides ?? {},
    partyHp: JSON.parse(session.party_hp), roster: data.roster, rev: data.rev, seq: data.seq,
    round: session.round, status: session.status,
    nodeId: data.nodeId, live: _isLive(session, session.boss_id)
  }
}

// GET /api/battle/state?room=CODE — current session (for rejoin mid-fight)
export async function handleBattleState(url, env) {
  const roomCode = url.searchParams.get('room')?.toUpperCase()
  if (!roomCode) return _json({ error: 'Missing room' }, 400)
  const session = await _read(roomCode, env)
  return _json({ session: session ? _state(session) : null })
}

// POST /api/battle/start — start the room's fight, or join the one that's going
export async function handleBattleStart(request, env, payload) {
  // boss: { bossMax, bossMoves[], goldReward, winText, loseText }
  // me, kevin, helpers[]: { id, name, hp, maxHp, attack, ability }
  // join: only if it's still going, never start a new one
  const { roomCode, bossId, nodeId, boss, me, kevin, helpers = [], join } = await request.json()
  if (!roomCode || !bossId || !boss || !me || !kevin) return _json({ error: 'Missing fields' }, 400)
  const channel = `room:${roomCode}`

  for (let i = 0; i < TRIES; i++) {
    const session = await _read(roomCode, env)

    if (session && _isLive(session, bossId)) {
      const data    = JSON.parse(session.session_data)
      const partyHp = JSON.parse(session.party_hp)
      if (data.roster.some(h => h.key === payload.sub)) return _json(_state(session))   // back from a reload
      if (!_join(data, partyHp, payload.sub, me)) return _json({ error: 'The fight is full' }, 409)
      if (!await _write(session, { bossHp: session.boss_hp, partyHp, data, round: session.round }, env)) continue

      const state = _state(await _read(roomCode, env))
      await ablyPublish(channel, 'battle:roster', state, env.ABLY_KEY)
      return _json(state)
    }

    if (join) return _json({ error: 'That fight is over' }, 409)

    const seq     = session ? JSON.parse(session.session_data).seq ?? 0 : 0   // carries on, like rounds do
    const data    = { ...boss, nodeId, roster: [], rev: 0, seq }
    const partyHp = {}
    for (const h of [...helpers.slice(0, PARTY_SIZE - 2), kevin]) _add(data, partyHp, h.id, h)
    _join(data, partyHp, payload.sub, me)

    // Rounds keep counting up from the last fight, so a late pick from it can't land in this one
    const round = (session?.round ?? 0) + 1
    const made  = session
      ? await _write(session, { bossId, bossHp: boss.bossMax, partyHp, data, round }, env)
      : (await env.DB.prepare(`
          INSERT INTO battle_sessions (room_code, boss_id, round, boss_hp, party_hp, session_data, status)
          VALUES (?, ?, ?, ?, ?, ?, 'picking') ON CONFLICT(room_code) DO NOTHING
        `).bind(roomCode, bossId, round, boss.bossMax, JSON.stringify(partyHp), JSON.stringify(data)).run()).meta.changes === 1
    if (!made) continue

    await env.DB.prepare('DELETE FROM battle_picks WHERE room_code = ? AND round < ?').bind(roomCode, round).run()
    await ablyPublish(channel, 'battle:start', { bossId, nodeId, userId: payload.sub }, env.ABLY_KEY)
    return _json(_state(await _read(roomCode, env)))
  }
  return _json({ error: 'Too many people at once, try again' }, 409)
}

function _isLive(session, bossId) {
  const { roundAt = 0 } = JSON.parse(session.session_data)
  return session.status !== 'done' && session.boss_id === bossId && Date.now() - roundAt < ABANDONED
}

function _add(data, partyHp, key, { hp, poisoned, sides, ...hero }, userId) {
  if (sides?.length) data.sides = { ...data.sides, [key]: sides }
  if (poisoned) data.poisoned = [...(data.poisoned ?? []), key]
  data.roster.push({ key, userId, ...hero })
  partyHp[key] = hp
  data.rev++
  data.roundAt ??= Date.now()
}

// A player takes a helper's place, their own double first
function _join(data, partyHp, userId, me) {
  const players = data.roster.filter(h => h.userId)
  if (players.length >= MAX_PLAYERS) return false

  const helpers = data.roster.filter(h => !h.userId && h.id !== 'kevin')
  const out     = helpers.find(h => h.id === me.id) ?? (data.roster.length >= PARTY_SIZE ? helpers.at(-1) : null)
  const rest    = data.roster.filter(h => !h.userId && h !== out)
  if (out) {
    delete partyHp[out.key]
    data.poisoned = data.poisoned?.filter(key => key !== out.key)
    delete data.sides?.[out.key]
  }

  data.roster = players
  _add(data, partyHp, userId, me, userId)
  data.roster.push(...rest)
  return true
}

// POST /api/battle/pick — record an action, and resolve the round if it's time.
// Phones also call it every few seconds while they wait (without an action if their
// hero is down), so the round still goes when somebody leaves.
export async function handleBattlePick(request, env, payload, ctx) {
  const { roomCode, action, round } = await request.json()
  if (!roomCode || !round) return _json({ error: 'Missing fields' }, 400)

  const session = await _read(roomCode, env)
  const data    = session && JSON.parse(session.session_data)
  const mine    = data?.roster.find(h => h.key === payload.sub)
  if (!mine) return _json({ error: 'Not in this fight' }, 409)
  if (session.status === 'done' || session.round !== round) return _json({ late: true, state: _state(session) })

  const readPicks = async () => (await env.DB.prepare(
    'SELECT user_id, action FROM battle_picks WHERE room_code = ? AND round = ?'
  ).bind(roomCode, round).all()).results

  if (action) {
    const first = !(await readPicks()).some(p => p.user_id === payload.sub)
    await env.DB.prepare(`
      INSERT INTO battle_picks (room_code, round, user_id, hero_id, action) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(room_code, round, user_id) DO UPDATE SET hero_id = excluded.hero_id, action = excluded.action
    `).bind(roomCode, round, payload.sub, mine.id, action).run()

    // Tell everyone this player is ready (not what they picked)
    if (first) await ablyPublish(`room:${roomCode}`, 'battle:picked', { key: mine.key }, env.ABLY_KEY)
  }

  // Wait for players who are in this fight, still standing, and still in the room
  const members = await ablyPresence(`room:${roomCode}`, env.ABLY_KEY)
  const present = new Set(members.map(m => m.clientId)).add(payload.sub)
  const picked  = new Set((await readPicks()).map(p => p.user_id))
  const partyHp = JSON.parse(session.party_hp)
  const waiting = data.roster.filter(h => h.userId && partyHp[h.key] > 0 && present.has(h.userId) && !picked.has(h.userId))

  if (!waiting.length || Date.now() - data.roundAt > ROUND_LIMIT) {
    ctx.waitUntil(_resolveRound(roomCode, round, readPicks, env))
  }
  return _json({ ok: true })
}

// POST /api/battle/item — somebody used an item. Doesn't cost them their pick.
// effects: what it does, already settled by their phone (dice rolled, location checked).
export async function handleBattleItem(request, env, payload) {
  const { roomCode, item = 'something', effects } = await request.json()
  if (!roomCode || !Array.isArray(effects)) return _json({ error: 'Missing fields' }, 400)

  for (let i = 0; i < TRIES; i++) {
    const session = await _read(roomCode, env)
    const data    = session && JSON.parse(session.session_data)
    const mine    = data?.roster.find(h => h.key === payload.sub)
    if (!mine) return _json({ error: 'Not in this fight' }, 409)
    if (session.status === 'done') return _json({ late: true, state: _state(session) })

    const partyHp = JSON.parse(session.party_hp)
    const fight   = { data, partyHp, bossHp: session.boss_hp }
    const said    = effects.map(fx => _useItem(fight, mine, fx)).filter(Boolean)
    _dropCured(data, partyHp)
    const gotUp   = fight.bossHp <= 0 && (fight.bossHp = getUp(data, data.bossMax)) > 0
    if (gotUp) said.push(data.revive.line)
    const won     = fight.bossHp <= 0
    const lost    = !won && Object.values(partyHp).every(hp => hp <= 0)

    if (!await _write(session, {
      bossHp: fight.bossHp, partyHp, data, round: session.round, status: won || lost ? 'done' : 'picking'
    }, env)) continue

    if (won && data.goldReward) await addRoomGold(roomCode, data.goldReward, env.DB).run()
    await ablyPublish(`room:${roomCode}`, 'battle:item', {
      hpAfter: { boss: fight.bossHp, party: partyHp, poisoned: data.poisoned, sides: data.sides, seq: data.seq },
      log: `${mine.name} used ${String(item).slice(0, 60)}. ${said.join(' ')}`.trim(),
      won, lost, gotUp, goldReward: won ? (data.goldReward ?? 0) : 0,
    }, env.ABLY_KEY)
    if (won || lost) await _announceEnd(roomCode, won, data, env)
    return _json({ ok: true })
  }
  return _json({ error: 'Too many people at once, try again' }, 503)
}

// Poison ends when it, or anything else, knocks you out
function _dropCured(data, partyHp) {
  data.poisoned = (data.poisoned ?? []).filter(key => partyHp[key] > 0)
  data.sides    = Object.fromEntries(Object.entries(data.sides ?? {}).filter(([key, list]) => partyHp[key] > 0 && list.length))
}

// Same effects as _applyBattleEffects in Battle.js. Returns what to tell everyone.
function _useItem(fight, user, fx) {
  const { type, amount, cleanse } = fx
  const { data, partyHp } = fight
  const up     = data.roster.filter(h => partyHp[h.key] > 0)
  const target = up.find(h => h === user) ?? up[0]   // you, or if you're down, whoever's still standing
  const n      = Number(amount) || 0
  const heal   = (h, by) => { partyHp[h.key] = Math.min(h.maxHp, partyHp[h.key] + by) }
  if (!target) return null

  switch (type) {
    case 'heal_party':  up.forEach(h => heal(h, n)); return `Party heals ${n}.`
    case 'heal_one': {
      const isSick = h => cleanse && data.poisoned?.includes(h.key)
      const sick   = isSick(target) ? target : up.find(isSick)   // yours first, then whoever needs it
      if (sick) data.poisoned = data.poisoned.filter(key => key !== sick.key)
      heal(sick ?? target, n)
      fight.ate = sick ?? target
      return `${(sick ?? target).name} heals ${n}.${sick ? ' Not poisoned anymore.' : ''}`
    }
    case 'buff_attack': target.attack += n; return `${target.name} +${n} attack.`
    case 'fight_milk':  up.forEach(h => { heal(h, 40); h.attack += 25 }); return 'Party +40 HP, +25 attack.'
    case 'dodge_once':
      data.dodging = [...new Set([...(data.dodging ?? []), target.key])]
      return `${target.name} will dodge the next attack.`
    case 'damage_party':
      data.roster.forEach(h => { partyHp[h.key] = Math.max(0, partyHp[h.key] - n) })
      return `-${n} HP party.`
    case 'damage_all_enemies':
      fight.bossHp = Math.max(0, fight.bossHp - n)
      return `-${n} HP enemy.`
    case 'boss_skip':
      skipTurns(data, fx.turns)
      return 'The boss sits the next one out.'
    // Whoever had the item gets the catch, or everybody if it says so
    case 'poison': {
      const h = fight.ate ?? target
      if (!data.poisoned?.includes(h.key)) data.poisoned = [...(data.poisoned ?? []), h.key]
      return `${h.name} is poisoned. Cat food and a beer would fix that.`
    }
    case 'side_effect': {
      data.sides ??= {}
      const who = fx.party ? up : [fight.ate ?? target]
      for (const h of who) data.sides[h.key] = addSide(data.sides[h.key], fx)
      return `${fx.party ? 'Everyone' : who[0].name}: ${fx.label}.`
    }
    default: return null
  }
}

// ── Round resolution ──────────────────────────────────────────────────────────

async function _resolveRound(roomCode, round, readPicks, env) {
  for (let i = 0; i < TRIES; i++) {
    const session = await _read(roomCode, env)
    if (!session || session.round !== round || session.status === 'done') return   // another phone's request did it
    const result = _playRound(session, await readPicks())
    if (await _write(session, result.next, env)) return _announceRound(roomCode, round, result, env)
  }
}

function _playRound(session, picks) {
  const data    = JSON.parse(session.session_data)
  const partyHp = JSON.parse(session.party_hp)
  const { bossMoves, roster } = data
  const dodging = new Set(data.dodging)
  const poisoned = new Set(data.poisoned)
  const sides = data.sides ?? {}

  let bossHp = session.boss_hp
  const log  = []
  const partyActions = []

  const pickMap = Object.fromEntries(picks.map(p => [p.user_id, p.action]))

  // Party actions (roster order)
  for (const hero of roster) {
    if ((partyHp[hero.key] ?? 0) <= 0) continue

    let action = hero.id === 'kevin'
      ? KEVIN_ACTIONS[Math.floor(Math.random() * KEVIN_ACTIONS.length)]
      : (pickMap[hero.key] ?? 'Attack')   // helpers, and anyone who left or ran out of time

    if (tooWired(sides[hero.key], action)) {
      log.push(`${hero.name} is too wired to ${action.toLowerCase()}.`)
      action = 'Attack'
    }

    let damage = 0, healed = 0, selfDamage = 0

    switch (action) {
      case 'Attack': {
        damage = hitFor(sides[hero.key], _rand(hero.attack * 0.8, hero.attack * 1.2))
        bossHp -= damage
        log.push(damage ? `${hero.name} hits for ${damage}.` : `${hero.name} swings and misses.`)
        break
      }
      case 'Ability': {
        const ab = hero.ability
        if (ab.heal) {
          healed = ab.heal
          for (const h of roster) {
            if ((partyHp[h.key] ?? 0) > 0)
              partyHp[h.key] = Math.min(h.maxHp, (partyHp[h.key] ?? 0) + healed)
          }
          log.push(ab.line ?? `${hero.name}: ${ab.name}. Party heals ${healed}.`)
        } else if (ab.damage) {
          damage = hitFor(sides[hero.key], _rand(...ab.damage))
          bossHp -= damage
          if (ab.selfDamage) {
            selfDamage = ab.selfDamage
            partyHp[hero.key] = Math.max(0, (partyHp[hero.key] ?? 0) - selfDamage)
          }
          log.push(ab.line ?? `${hero.name}: ${ab.name}, ${damage} damage.${ab.selfDamage ? ` (costs ${selfDamage} HP)` : ''}`)
          if (!damage) log.push('It misses.')
        }
        break
      }
      case 'Guard': {
        log.push(`${hero.name} guards.`)
        break
      }
      case 'Dodge': {
        dodging.add(hero.key)
        log.push(`${hero.name} gets out of the way.`)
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

    partyActions.push({ key: hero.key, action, damage, healed, selfDamage })
  }

  // Boss turn
  let bossMove = null
  bossHp = Math.max(0, bossHp)
  const gotUp = !bossHp && (bossHp = getUp(data, data.bossMax)) > 0
  if (gotUp) log.push(data.revive.line)   // that was his turn

  if (bossHp > 0 && !gotUp) {
    // Poison bites before the boss moves, so whoever just caught it has a round to cure it
    const sick = roster.filter(h => poisoned.has(h.key) && (partyHp[h.key] ?? 0) > 0)
    for (const h of sick) partyHp[h.key] = Math.max(0, partyHp[h.key] - POISON)
    if (sick.length) log.push(`Poison: -${POISON} HP for ${sick.map(h => h.name).join(', ')}.`)

    const aching = roster.filter(h => acheFor(sides[h.key], partyHp[h.key] ?? 0) > 0)
    for (const h of aching) partyHp[h.key] -= acheFor(sides[h.key], partyHp[h.key])
    if (aching.length) log.push(`Not feeling great: ${aching.length > 2 ? 'the gang' : aching.map(h => h.name).join(', ')}.`)

    const guardedIds  = partyActions.filter(a => a.action === 'Guard').map(a => a.key)
    const aliveHeroes = roster.filter(h => (partyHp[h.key] ?? 0) > 0)

    if (sitsOut(data)) {
      log.push('The boss is out of order this round.')
    } else if (aliveHeroes.length > 0) {
      bossMove = bossMoves.some(m => m.weight != null) ? _pickWeighted(bossMoves) : bossMoves[Math.floor(Math.random() * bossMoves.length)]
      const inReach = inSight(aliveHeroes, h => sides[h.key])
      const targets = bossMove.aoe ? aliveHeroes : [inReach[Math.floor(Math.random() * inReach.length)]]

      let totalDmg = 0
      const caught = []
      for (const target of targets) {
        let d = _rand(...bossMove.damage)
        if (dodging.has(target.key)) {
          dodging.delete(target.key)
          log.push(`${target.name} dodges.`)
          continue
        }
        if (guardedIds.includes(target.key)) d = Math.round(d / 2)
        if (bossMove.vulnerable?.includes(target.id)) d = Math.round(d * (bossMove.vulnMultiplier ?? 2))
        d = hurtFor(sides[target.key], d)
        partyHp[target.key] = Math.max(0, (partyHp[target.key] ?? 0) - d)
        totalDmg += d
        if (bossMove.poison && !poisoned.has(target.key) && partyHp[target.key] > 0) { poisoned.add(target.key); caught.push(target.name) }
      }

      const targetName = bossMove.aoe ? 'everyone' : targets[0].name
      log.push(`${bossMove.name}: ${(bossMove.line ?? '').replaceAll('{target}', targetName)}${totalDmg ? ` ${totalDmg}.` : ''}`)
      if (caught.length) log.push(`Poisoned: ${caught.join(', ')}. Cat food and a beer would fix that.`)
    }
  }

  // Kevin quip
  if ((partyHp.kevin ?? 0) > 0 && Math.random() < 0.33)
    log.push(`[Kevin] ${KEVIN_LINES[Math.floor(Math.random() * KEVIN_LINES.length)]}`)

  const won  = bossHp <= 0
  const lost = !won && Object.values(partyHp).every(hp => hp <= 0)
  data.poisoned = [...poisoned]
  data.sides    = Object.fromEntries(Object.entries(sides).map(([key, list]) => [key, tickSides(list)]))
  _dropCured(data, partyHp)
  return {
    partyActions, bossMove, log, won, lost, gotUp, data,
    next: {
      bossHp, partyHp, round: session.round + 1, status: (won || lost) ? 'done' : 'picking',
      data: { ...data, roundAt: Date.now(), dodging: [...dodging] }
    }
  }
}

async function _announceRound(roomCode, round, { partyActions, bossMove, log, won, lost, gotUp, data, next }, env) {
  const goldReward = won ? (data.goldReward ?? 0) : 0
  // Phones show it right away and fetch the real total when they're back on the map
  if (goldReward) await addRoomGold(roomCode, goldReward, env.DB).run()

  await env.DB.prepare('DELETE FROM battle_picks WHERE room_code = ? AND round = ?')
    .bind(roomCode, round).run()

  await ablyPublish(`room:${roomCode}`, 'battle:round', {
    round,
    partyActions,
    bossMove,
    hpAfter: { boss: next.bossHp, bossMax: data.bossMax, party: next.partyHp, poisoned: next.data.poisoned, sides: next.data.sides, seq: next.data.seq },
    log,
    won,
    lost,
    gotUp,
    goldReward,
  }, env.ABLY_KEY)

  if (won || lost) await _announceEnd(roomCode, won, data, env)
}

function _announceEnd(roomCode, won, data, env) {
  return ablyPublish(`room:${roomCode}`, 'battle:end', {
    result:     won ? 'win' : 'lose',
    goldReward: won ? (data.goldReward ?? 0) : 0,
    message:    won ? (data.winText ?? 'Victory!') : (data.loseText ?? 'Defeated.'),
  }, env.ABLY_KEY)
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
