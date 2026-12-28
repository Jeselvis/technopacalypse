// Final Fantasy style: you pick, the bots pick in secret, everything resolves.
import Phaser from 'phaser'
import { makeActor, placeActor, play } from '../actors.js'
import { queueActor, queueImage, registerAnims } from '../lib/assets.js'
import { showLoading } from '../lib/loadingScreen.js'
import { followScreen, fillRect } from '../lib/viewport.js'
import { addGold, updateMember, getHp, condition, getCurrentNode, applyInventorySync } from '../lib/gameState.js'
import { fetchInventory, inventoryAction } from '../lib/api.js'
import { battle as ablyBattle, getRoomCode, getUserId } from '../lib/ably.js'
import { resolveItemUse } from '../systems/ItemSystem.js'
import { emit as busEmit } from '../systems/EventBus.js'
import { checkTransition } from '../systems/LocationSystem.js'
const R = Phaser.Math.Between
const pick = a => a[R(0, a.length - 1)]
const _pickWeighted = moves => {
  const total = moves.reduce((s, m) => s + (m.weight ?? 1), 0)
  let roll = Math.random() * total
  for (const m of moves) { roll -= (m.weight ?? 1); if (roll <= 0) return m }
  return moves[moves.length - 1]
}
const HP_COLORS = { good: 0xb6ff3b, hurt: 0xffc93b, bad: 0xff4f6a, down: 0xff4f6a }
const KEVIN = ['why is it looking at me', 'guys should we stick together', 'brb dog ate a sock', 'haha nice one', 'i took off work for this']
const DICK_LINES = [
  'The gang found a use for Kevin.',
  'Kevin is now in front.',
  'Kevin was repositioned.',
  'Nobody asked Kevin.',
  'Kevin takes the hit so the gang doesn\'t have to.',
  'Somebody grabbed Kevin by the collar.',
]
export default class Battle extends Phaser.Scene {
  constructor() { super('Battle') }
  init({ heroId, bossId }) {
    const all    = this.cache.json.get('heroes')
    const others = Phaser.Utils.Array.Shuffle(all.filter(h => h.id !== heroId && h.id !== 'kevin')).slice(0, 2)
    this.lineup  = [all.find(h => h.id === heroId), ...others, all.find(h => h.id === 'kevin')]
    this.bgId    = this.cache.json.get('bosses')[bossId]?.bgId ?? 'bg_' + bossId
    this.bossId  = bossId
  }
  preload() {
    queueImage(this, this.bgId)
    queueActor(this, this.bossId)
    for (const h of this.lineup) queueActor(this, h.id, ['attackRightFile'])   // the party only ever attacks, and the boss is on the right
    showLoading(this)
  }
  create({ bossId }) {
    registerAnims(this)
    this.bg = this.textures.exists(this.bgId) ? this.add.image(0, 0, this.bgId) : null
    this.boss = { ...this.cache.json.get('bosses')[bossId] }
    this.boss.max = this.boss.hp
    this.boss.s = makeActor(this, bossId, 0, 0)
    this.party = this.lineup
      .map(h => ({ ...h, max: h.hp, hp: this._startHp(h), s: makeActor(this, h.id, 0, 0), guard: false }))
    for (const h of this.party) {
      h.barBg = this.add.rectangle(0, 0, 1, 1, 0x3a2060).setStrokeStyle(2, 0x0d0716)
      h.bar   = this.add.rectangle(0, 0, 1, 1).setOrigin(0, 0.5)
    }
    this.panel = this.add.rectangle(0, 0, 10, 10, 0x120822).setOrigin(0).setStrokeStyle(2, 0xffc93b)
    const st = { fontFamily: 'monospace', fontSize: 16, color: '#f6ecff' }
    this.status = this.add.text(0, 0, '', st)
    this.bossText = this.add.text(0, 0, '', { ...st, fontSize: 20, color: '#ffc93b', stroke: '#0d0716', strokeThickness: 5 })
    this.log = this.add.text(0, 0, '', { ...st, color: '#b6ff3b' })
    this.busy = false
    this._finished = false   // the scene is reused, so every fight has to start unfinished
    this._mp       = false   // true once multiplayer session confirmed
    this._mpUnsubs = []      // Ably unsubscribers
    this._timerSec = 0
    this._timerEvent = null
    this.buttons = ['Attack', 'Ability', 'Guard', 'Be a Dick'].map(a => {
      const box = this.add.rectangle(0, 0, 10, 10, 0x2a1a4a).setOrigin(0).setStrokeStyle(1, 0x5a4a7a)
        .setInteractive({ useHandCursor: true }).on('pointerdown', () => this._onAction(a))
      return { box, label: this.add.text(0, 0, a, st).setOrigin(0.5) }
    })
    this.timerText = this.add.text(0, 0, '', { fontFamily: 'monospace', fontSize: 11, color: '#ff9b3b' }).setDepth(5)

    // HUD routes item use here via event — no pause, no busy check
    this.events.on('item:used', (_itemId, itemDef) => this._applyItem(itemDef))

    this.refresh()
    followScreen(this, v => this._layout(v))
    this._setLog('What do you do?')

    const roomCode = this.registry.get('roomCode')
    if (roomCode) {
      fetchInventory(roomCode).then(s => applyInventorySync(s)).catch(() => {})
      this._initMultiplayer(roomCode, bossId)
    }
  }

  // You and Kevin bring the HP you walked in with. The other two are helpers who
  // only exist in this fight, so they show up fresh and nothing is saved for them.
  _mine(h) { return h.id === this.lineup[0].id || h.id === 'kevin' }
  _startHp(h) { return this._mine(h) ? Math.max(1, getHp(h.id) ?? h.hp) : h.hp }

  // Health bars stay under their fighter's feet through hits and Kevin being thrown
  update() {
    for (const { s, bar, barBg } of this.party) {
      const y = s.y + 7 * this.stage.u
      barBg.setPosition(s.x, y)
      bar.setPosition(s.x - barBg.width / 2, y)
    }
  }

  // The fighters stand on the stage; everything you read or tap is in the panel
  // under it. Fighters are sized to the stage, and a boss never outgrows it.
  _layout(v) {
    const { portrait } = v
    const right = v.x + v.w, bottom = v.y + v.h
    const PAD = 12
    const f = portrait ? Phaser.Math.Clamp(v.w / 500, 1, 1.4) : 1   // tablets get bigger text

    // Panel. Portrait stacks party, log and buttons, and stays clear of the bag
    // and chat buttons along the bottom. Landscape puts them side by side,
    // starting right of the bag.
    const btnH    = portrait ? 56 * f : v.css > 1 ? 68 : 58
    const statusH = 100 * f
    const logH    = Phaser.Math.Clamp(v.h * 0.17, 110, 170 * f)
    const clear   = Math.max(80, 66 * v.css)
    const panelH  = portrait ? PAD + statusH + 10 + logH + PAD + btnH * 2 + 8 + PAD + clear : v.css > 1 ? 156 : 136
    const top     = bottom - panelH - 4
    this.panel.setPosition(v.x + 4, top).setSize(v.w - 8, panelH)

    const tight = !portrait && v.w < 900   // small phone, sideways: leave the log some room
    const btnX = v.x + (portrait ? PAD + 4 : tight ? 120 : 128)
    const btnW = portrait ? (v.w - PAD * 2 - 16) / 2 : tight ? 100 : 116
    const btnY = portrait ? top + PAD + statusH + 10 + logH + PAD : top + 6
    this.buttons.forEach(({ box, label }, i) => {
      const x = btnX + (i % 2) * (btnW + 8), y = btnY + Math.floor(i / 2) * (btnH + 8)
      box.setPosition(x, y).setSize(btnW, btnH)
      box.input.hitArea.setSize(btnW, btnH)
      label.setPosition(x + btnW / 2, y + btnH / 2).setFontSize(portrait ? 22 * f : tight ? 16 : 17)
    })

    const statusX = portrait ? v.x + PAD + 6 : btnX + btnW * 2 + (tight ? 20 : 26)
    this.status.setPosition(statusX, top + PAD).setFontSize(portrait ? 18 * f : tight ? 13 : 15).setLineSpacing(portrait ? 4 * f : 9)

    const logX = portrait ? statusX : statusX + (tight ? 200 : 232)
    this.log.setPosition(logX, portrait ? top + PAD + statusH + 10 : top + PAD - 2)
      .setWordWrapWidth(right - logX - PAD - (portrait ? 0 : 20))
    this._logBox = { h: portrait ? logH : panelH - 18, size: portrait ? 18 * f : 16 }
    this._setLog(this.log.text)
    this.timerText?.setPosition(v.x + PAD + 6, bottom - 18).setFontSize(10 * f)

    // Stage
    const stageH = top - v.y
    const u = Math.min(v.w / (portrait ? 500 : 960), stageH / 400)
    this.stage = { x: v.x + v.w / 2, y: v.y + stageH * 0.6, w: v.w, u }
    if (this.bg) fillRect(this.bg, portrait ? { x: v.x, y: v.y, w: v.w, h: stageH + 4 } : v)

    const NAME_H = 34   // the boss's name and HP along the top
    this.bossText.setOrigin(portrait ? 0.5 : 1, 0).setPosition(portrait ? v.x + v.w / 2 : right - 20, v.y + 10)

    // Stop hit reactions first, or they'd drag everyone back to the old spots
    this.tweens.killTweensOf([this.boss.s, ...this.party.map(h => h.s)])

    const { s, bossY = 200 } = this.boss
    const { frameWidth: fw = 300, frameHeight: fh = 250 } = this.cache.json.get('sprites')[this.bossId]
    const full = Math.min(s.artScale * u, (stageH - NAME_H - 8) / fh, v.w * (portrait ? 0.62 : 0.5) / fw)
    const bossH = fh * full, bossW = fw * full
    placeActor(s,
      Math.min(v.x + v.w * 0.73, right - bossW / 2),
      v.y + Math.min(bossY / 400 * stageH + bossH / 2, stageH - 8),
      full / s.artScale)

    this.party.forEach((h, i) => placeActor(h.s,
      v.x + v.w * (0.13 + (i % 2) * (portrait ? 0.2 : 0.115)),
      v.y + stageH * (0.35 + i * 0.195), u))   // leaves room for the last one's health bar
    for (const { bar, barBg } of this.party) {
      barBg.setSize(64 * u, 7 * u)
      bar.setSize(64 * u, 7 * u)
    }
  }

  // Shrinks the text until it fits its box
  _setLog(msg) {
    let { h, size } = this._logBox
    this.log.setText(msg).setFontSize(size)
    while (this.log.height > h && size > 9) this.log.setFontSize(--size)
  }

  refresh() {
    this.bossText.setText(`${this.boss.name}   HP ${Math.max(0, this.boss.hp)}/${this.boss.max}`)
    this.status.setText(this.party.map(h => `${h.name.padEnd(8)} ${String(Math.max(0, h.hp)).padStart(3)}/${h.max}`).join('\n'))
    this.party.forEach(h => {
      const share = Math.max(0, h.hp / h.max)
      h.s.setAlpha(share ? 1 : .3)
      h.s.label?.setAlpha(share ? 1 : .3)
      h.bar.setScale(share, 1).setFillStyle(HP_COLORS[condition(share)])
    })
  }
  act(h, a, out) {
    const hit = n => { this.boss.hp -= n; play(h.s, h.id, 'attack_right'); this._showHit(this.boss.s, n, '#ffc93b', 1); return n }
    if (a === 'Guard') { h.guard = true; out.push(`${h.name} guards.`) }
    else if (a === 'Attack') out.push(`${h.name} hits for ${hit(R(h.attack * .8, h.attack * 1.2))}.`)
    else if (a === 'Ability') {
      const ab = h.ability
      if (ab.heal) { this.party.forEach(p => { if (p.hp > 0) p.hp = Math.min(p.max, p.hp + ab.heal) }); out.push(`${h.name}: ${ab.name}. Party heals ${ab.heal}.`) }
      else out.push(`${h.name}: ${ab.name}, ${hit(R(...ab.damage))} damage.`)
      if (ab.selfDamage) h.hp -= ab.selfDamage
    } else {
      const k = this.party.find(p => p.id === 'kevin' && p.hp > 0)
      if (k) {
        k.hp -= 150
        k.guard = false
        out.push(pick(DICK_LINES))
        this._dragKevinForward(k.s)
      } else {
        out.push('You are a dick to nobody in particular.')
      }
    }
  }
  turn(choice) {
    if (this.busy) return
    this.busy = true
    const out = []
    const picks = this.party.map((h, i) => [h, i === 0 ? choice : pick(['Attack', 'Attack', 'Ability', 'Guard'])])
    if (this.party[0].hp <= 0) picks.shift()
    picks.sort((a, b) => (b[1] === 'Guard') - (a[1] === 'Guard'))
    for (const [h, a] of picks) if (h.hp > 0 && this.boss.hp > 0) this.act(h, a, out)
    if (this.boss.hp <= 0) {
      play(this.boss.s, this.bossId, 'defeated')
      addGold(this.boss.goldReward ?? 0)
      checkTransition(this.bossId, 'boss_cleared')
      return this.finish(this.boss.winText ?? `${this.boss.name} defeated.`, true)
    }
    const log = [out.join(' ')]   // the party's moves run together so the log stays short
    const alive = this.party.filter(h => h.hp > 0)
    if (alive.length) {
      const moves = this.boss.moves
      const m = moves.some(x => x.weight != null) ? _pickWeighted(moves) : pick(moves)
      const targets = m.aoe ? alive : [pick(alive)]
      let totalDmg = 0
      for (const t of targets) {
        let d = R(...m.damage); if (t.guard) d = Math.round(d / 2)
        if (m.vulnerable?.includes(t.id)) d = Math.round(d * (m.vulnMultiplier ?? 2))
        t.hp -= d; totalDmg += d
        if (d > 0) this._showHit(t.s, d, '#ff4f6a', -1)
      }
      play(this.boss.s, this.bossId, m.anim)
      this._flashAttackName(m.name)
      const targetName = m.aoe ? 'everyone' : targets[0].name
      log.push(`${m.name}: ${m.line.replace('{target}', targetName)}${totalDmg ? ` ${totalDmg}.` : ''}`)
      this.cameras.main.shake(180, .006)
    }
    const k = this.party.find(h => h.id === 'kevin')
    if (k.hp > 0 && R(1, 3) === 1) log.push(`[Kevin] ${pick(KEVIN)}`)
    this.party.forEach(h => h.guard = false)
    this.refresh()
    if (this.party.every(h => h.hp <= 0)) return this.finish(this.boss.loseText ?? 'Defeated.', false)
    this._setLog(log.join('\n'))
    this.time.delayedCall(700, () => {
      this.party.forEach(h => play(h.s, h.id, 'idle'))
      play(this.boss.s, this.bossId, 'idle')
      this.busy = false
    })
  }
  _flashAttackName(name) {
    const txt = this.add.text(this.stage.x, this.stage.y, name, {
      fontFamily: 'monospace', fontSize: 28, color: '#ffc93b', fontStyle: 'bold',
      stroke: '#000000', strokeThickness: 4
    }).setOrigin(0.5).setDepth(25).setAlpha(0)
    this.tweens.add({
      targets: txt, alpha: 1, duration: 120, yoyo: false,
      onComplete: () => this.tweens.add({
        targets: txt, alpha: 0, duration: 500, delay: 300,
        onComplete: () => txt.destroy()
      })
    })
  }

  // dir: -1 = recoil left (party taking hit), 1 = recoil right (boss taking hit)
  _showHit(sprite, damage, color, dir) {
    // Flash white
    sprite.setTint(0xffffff)
    this.time.delayedCall(85, () => sprite.clearTint())

    // Recoil
    const ox = sprite.x
    this.tweens.add({ targets: sprite, x: ox + dir * -20 * this.stage.u, duration: 75, yoyo: true, ease: 'Cubic.easeOut' })

    // Floating damage number
    const txt = this.add.text(sprite.x, sprite.y - sprite.displayHeight * 0.4, `-${damage}`, {
      fontFamily: 'monospace', fontSize: 24, color, fontStyle: 'bold', stroke: '#0d0716', strokeThickness: 4
    }).setOrigin(0.5, 1).setDepth(20)
    this.tweens.add({
      targets: txt, y: txt.y - 60, alpha: 0, duration: 850, ease: 'Cubic.easeOut',
      onComplete: () => txt.destroy()
    })
  }

  _dragKevinForward(sprite) {
    const ox = sprite.x
    const oy = sprite.y
    const front = ox + this.stage.w * 0.2
    play(sprite, 'kevin', 'drag')
    this.tweens.chain({
      targets: sprite,
      tweens: [
        // Struggle — grabbed, tries to resist
        { x: ox - 14, duration: 55 },
        { x: ox + 14, duration: 55 },
        { x: ox - 10, duration: 55 },
        { x: ox + 10, duration: 55 },
        // Dragged forward toward the boss
        { x: front, y: oy - 18, duration: 320, ease: 'Cubic.easeIn' },
        { y: oy, duration: 80 },
        // Exposed — holds while boss attack resolves
        { x: front, duration: 360 },
        // Slinks back, defeated
        { x: ox, duration: 320, ease: 'Cubic.easeOut',
          onComplete: () => play(sprite, 'kevin', 'idle') },
      ]
    })
  }

  _applyItem(itemDef) {
    if (!itemDef) return
    const alive = this.party.filter(h => h.hp > 0)
    if (!alive.length) return
    const { effects, notify } = resolveItemUse(itemDef, { context: 'battle', bossId: this.bossId })
    if (!effects.length) return
    const log = this._applyBattleEffects(effects, alive)
    this._setLog(notify ?? (itemDef.name ? `Used ${itemDef.name}. ${log ?? ''}`.trim() : (log ?? '')))
    this.refresh()
  }

  _applyBattleEffects(effects, alive) {
    let log = null
    for (const fx of effects) {
      switch (fx.type) {
        case 'heal_party':
          alive.forEach(h => { h.hp = Math.min(h.max, h.hp + fx.amount) })
          log = `Party heals ${fx.amount}.`; break
        case 'heal_one':
          if (alive[0]) { alive[0].hp = Math.min(alive[0].max, alive[0].hp + fx.amount); log = `${alive[0].name} heals ${fx.amount}.` }; break
        case 'buff_attack':
          if (alive[0]) { alive[0].attack = (alive[0].attack ?? 0) + fx.amount; log = `${alive[0].name} +${fx.amount} attack.` }; break
        case 'buff_speed':
          log = `${alive[0]?.name} moves first.`; break
        case 'fight_milk':
          alive.forEach(h => { h.hp = Math.min(h.max, h.hp + 40); h.attack = (h.attack ?? 0) + 25 })
          log = `Fight Milk. +40 HP, +25 attack.`; break
        case 'dodge_once':
          if (alive[0]) { alive[0]._dodge = true; log = `${alive[0].name} will dodge next attack.` }; break
        case 'damage_party':
          this.party.forEach(h => { h.hp = Math.max(0, h.hp - fx.amount) })
          log = `-${fx.amount} HP party.`; break
        case 'damage_all_enemies':
          if (this.boss) { this.boss.hp = Math.max(0, this.boss.hp - fx.amount); log = `-${fx.amount} HP enemy.` }; break
        case 'gold_gain':
          addGold(fx.amount); log = `+$${fx.amount}.`; break
        case 'random_outcome': {
          const roll = Math.random(); let cum = 0
          for (const o of (fx.outcomes ?? [])) {
            cum += o.weight
            if (roll < cum) { log = this._applyBattleEffects(o.effects, alive); break }
          }
          break
        }
        case 'conditional_effect': {
          // Legacy: ifNode/then/else — migrate items to conditionalUse[] when convenient
          const matched = !fx.ifNode || getCurrentNode() === fx.ifNode
          const target  = matched ? fx.then : fx.else
          if (target) log = this._applyBattleEffects([target], alive)
          break
        }
        default: break
      }
    }
    return log
  }

  // ── Single / multiplayer action router ────────────────────────────────────

  _onAction(action) {
    if (this.busy) return
    if (this._mp) this._submitPick(action)
    else          this.turn(action)
  }

  // ── Multiplayer ────────────────────────────────────────────────────────────

  async _initMultiplayer(roomCode, bossId) {
    const boss     = this.cache.json.get('bosses')[bossId]
    const heroId   = this.registry.get('heroId')
    const myHero   = this.party.find(h => h.id === heroId)

    // Roster: local hero stats sent so Worker can calculate ability damage
    const roster = this.party.map(h => ({
      id: h.id, name: h.name, hp: h.hp, maxHp: h.max,
      attack: h.attack, ability: h.ability
    }))

    const sessionData = {
      bossMax:     boss.max ?? boss.hp,
      bossMoves:   boss.moves,
      roster,
      goldReward:  boss.goldReward ?? 0,
      winText:     boss.winText,
      loseText:    boss.loseText,
    }

    try {
      const res = await fetch('/api/battle/start', {
        method:  'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('tp_token')}` },
        body:    JSON.stringify({ roomCode, bossId, bossHp: boss.hp, sessionData })
      })
      const data = await res.json()
      if (!res.ok) return  // fall back to single-player

      // Sync HP if rejoining mid-fight
      if (data.exists) {
        this.boss.hp = data.bossHp
        for (const h of this.party) {
          if (data.partyHp?.[h.id] !== undefined) h.hp = data.partyHp[h.id]
        }
        this.refresh()
      }
    } catch { return }  // network error — fall back to single-player

    this._mp     = true
    this._heroId = heroId

    // Subscribe to battle events
    this._mpUnsubs = [
      ablyBattle.onPicked(({ userId, heroId: hid }) => this._onPicked(userId, hid)),
      ablyBattle.onRound(data => this._applyServerRound(data)),
      ablyBattle.onEnd(data  => this.finish(data.message, data.result === 'win')),
    ]

    this._readyMap = {}  // heroId → true when picked
    this._setLog('Pick your action.')
    this._startPickPhase()
  }

  _onPicked(userId, heroId) {
    if (!this._readyMap) this._readyMap = {}
    this._readyMap[heroId] = true
    const name = this.party.find(h => h.id === heroId)?.name ?? heroId
    this._setLog(this.log.text + `\n${name}: ready.`)
  }

  async _submitPick(action) {
    if (this.busy || this._picked) return
    this._picked = true
    this._stopPickPhase()
    this.buttons.forEach(({ box, label }) => {
      box.disableInteractive().setStrokeStyle(1, 0x2a1a4a)
      label.setColor('#5a4a7a')
    })
    this._setLog(`${this.party.find(h => h.id === this._heroId)?.name ?? 'You'}: ${action}. Waiting for the gang...`)

    const roomCode = this.registry.get('roomCode')
    try {
      await fetch('/api/battle/pick', {
        method:  'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('tp_token')}` },
        body:    JSON.stringify({ roomCode, action, heroId: this._heroId })
      })
    } catch { /* server will auto-resolve on timeout */ }
  }

  _startPickPhase() {
    this._picked   = false
    this._timerSec = 20
    this._readyMap = {}
    this.buttons.forEach(({ box, label }) => {
      box.setInteractive({ useHandCursor: true }).setStrokeStyle(1, 0x5a4a7a)
      label.setColor('#f6ecff')
    })
    this.timerText.setText('20s')

    this._timerEvent = this.time.addEvent({
      delay: 1000, loop: true, callback: () => {
        this._timerSec--
        this.timerText.setText(`${this._timerSec}s`)
        if (this._timerSec <= 0) {
          this._stopPickPhase()
          const actions = ['Attack', 'Attack', 'Attack', 'Ability', 'Guard']
          this._submitPick(actions[Math.floor(Math.random() * actions.length)])
        }
      }
    })
  }

  _stopPickPhase() {
    this._timerEvent?.remove()
    this._timerEvent = null
    this.timerText.setText('')
  }

  _applyServerRound({ partyActions, bossMove, hpAfter, log, won, lost, goldReward = 0 }) {
    if (this.busy) return
    this.busy = true

    // Animate party actions
    for (const { heroId, action, damage, healed } of partyActions) {
      const h = this.party.find(p => p.id === heroId)
      if (!h || h.hp <= 0) continue

      if (action === 'Attack' || (action === 'Ability' && damage > 0)) {
        play(h.s, h.id, 'attack_right')
        if (damage > 0) this._showHit(this.boss.s, damage, '#ffc93b', 1)
      }
      if (healed > 0) {
        this.party.filter(p => (hpAfter.party[p.id] ?? 0) > 0)
          .forEach(p => this._showHit(p.s, healed, '#b6ff3b', 0))
      }
      if (action === 'Be a Dick') {
        const k = this.party.find(p => p.id === 'kevin')
        if (k && k.hp > 0) this._dragKevinForward(k.s)
      }
    }

    // Animate boss move
    if (bossMove) {
      play(this.boss.s, this.bossId, bossMove.anim)
      this._flashAttackName(bossMove.name)
      this.cameras.main.shake(180, .006)
      for (const h of this.party) {
        const prev = h.hp, next = hpAfter.party[h.id] ?? h.hp
        if (prev > next && prev > 0) this._showHit(h.s, prev - next, '#ff4f6a', -1)
      }
    }

    // Apply server-authoritative HP
    for (const h of this.party) h.hp = hpAfter.party[h.id] ?? h.hp
    this.boss.hp = hpAfter.boss
    this.party.forEach(h => h.guard = false)

    this._setLog(log.join('\n'))
    this.refresh()

    if (won) {
      addGold(goldReward)
      return this.finish(this.boss.winText ?? 'Victory!', true)
    }
    if (lost) return this.finish(this.boss.loseText ?? 'Defeated.', false)

    this.time.delayedCall(700, () => {
      this.party.forEach(h => play(h.s, h.id, 'idle'))
      play(this.boss.s, this.bossId, 'idle')
      this.busy = false
      this._startPickPhase()
      this._setLog('Pick your action.')
    })
  }

  finish(msg, won) {
    if (this._finished) return
    this._finished = true
    this._stopPickPhase()
    this._mpUnsubs.forEach(off => off())
    this._mpUnsubs = []
    // Won: anyone knocked out crawls back with 1 HP, same as a street fight
    this.party.filter(h => this._mine(h)).forEach(h => {
      const hp = Math.max(won ? 1 : 0, h.hp)
      updateMember(h.id, { hp, alive: hp > 0 })
    })
    if (won) busEmit('bossDefeated', { bossId: this.bossId, nodeId: getCurrentNode() })
    this.refresh()
    this._setLog(msg + '\n\n(tap to continue)')
    this.time.delayedCall(1200, () => this.input.once('pointerdown', () => {
      if (won) this.scene.start('Map')
      else     this.scene.start('Dead', { party: this.party, bossId: this.bossId })
    }))
  }
}
