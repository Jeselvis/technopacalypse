// Final Fantasy style: you pick, the bots pick in secret, everything resolves.
import Phaser from 'phaser'
import { makeActor, placeActor, play } from '../actors.js'
import { queueActor, queueImage, registerAnims } from '../lib/assets.js'
import { showLoading } from '../lib/loadingScreen.js'
import { followScreen, fillRect } from '../lib/viewport.js'
import { addGold, updateMember, getHp, condition, getCurrentNode, applyInventorySync, setChaosLevel, attackBuff, endBuffs, isPoisoned, getSides } from '../lib/gameState.js'
import { fetchInventory, battleRequest, saveLoot } from '../lib/api.js'
import { battle as ablyBattle } from '../lib/ably.js'
import { places } from '../lib/progress.js'
import { resolveItemUse } from '../systems/ItemSystem.js'
import { addSide, tickSides, hitFor, hurtFor, acheFor, tooWired, inSight } from '../../worker/src/sideEffects.js'
import { getUp, sitsOut, skipTurns } from '../../worker/src/bossTricks.js'
import { emit as busEmit } from '../systems/EventBus.js'
import { checkTransition } from '../systems/LocationSystem.js'
import { onBack } from '../lib/ably.js'
import { track } from '../lib/analytics.js'
import { myLook, friendLook, dressed } from '../lib/outfit.js'
const R = Phaser.Math.Between
const pick = a => a[R(0, a.length - 1)]
const _pickWeighted = moves => {
  const total = moves.reduce((s, m) => s + (m.weight ?? 1), 0)
  let roll = Math.random() * total
  for (const m of moves) { roll -= (m.weight ?? 1); if (roll <= 0) return m }
  return moves[moves.length - 1]
}
const HP_COLORS = { good: 0xb6ff3b, hurt: 0xffc93b, bad: 0xff4f6a, down: 0xff4f6a }
const GET_UP = 2200  // ms a boss stays down before getting up again
const POISON = 20   // HP a round, same as in battleHandler.js
const POISON_COLOR = '#c77dff'
const SIDE_COLOR   = '#ff9b3b'
const KEVIN = ['why is it looking at me', 'guys should we stick together', 'brb dog ate a sock', 'haha nice one', 'i took off work for this']
// The boss is on the right, and nobody walks anywhere in here
const PARTY_ART = ['attackRightFile', 'abilityFile']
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
  // taken: heroes friends are playing, so no helper turns up as one of them
  // join: a friend's fight. If it's over by the time we get there, don't start another.
  init({ heroId, bossId, taken = [], join = false }) {
    this.joining = join
    const all    = this.cache.json.get('heroes')
    const spare  = all.filter(h => h.id !== heroId && h.id !== 'kevin')
    const free   = spare.filter(h => !taken.includes(h.id))
    const hero   = id => { const h = all.find(h => h.id === id); return { ...h, attack: h.attack + attackBuff(id) } }
    this.helpers = Phaser.Utils.Array.Shuffle(free.length < 2 ? spare : free).slice(0, 2).map(h => hero(h.id))
    this.myKey   = this.registry.get('userId') ?? heroId
    // In a room the server says who else is here (_setRoster), so wait for that
    this.shared  = !!this.registry.get('roomCode')
    this.lineup  = [{ key: this.myKey, ...dressed(this, hero(heroId), myLook(this.registry, heroId)) }, ...(this.shared ? [] : this.helpers), hero('kevin')]
    // Some places are always fought in as they are, whoever turns up (battleBg in map.json)
    const place  = this.cache.json.get('map').nodes.find(n => n.id === getCurrentNode())
    this.bgId    = place?.battleBg ?? this.cache.json.get('bosses')[bossId]?.bgId ?? 'bg_' + bossId
    this.bossId  = bossId
  }
  preload() {
    queueImage(this, this.bgId)
    queueActor(this, this.bossId)
    for (const h of this.lineup) queueActor(this, this._look(h), PARTY_ART)
    showLoading(this)
  }
  // Who to draw them as: anybody could be in the Green Man suit
  _look({ key, userId, id }) {
    return key === this.myKey ? myLook(this.registry, id) : userId ? friendLook(userId, id) : id
  }
  create({ bossId }) {
    registerAnims(this)
    track('fight_started', { type: 'boss', bossId, nodeId: getCurrentNode() })
    this.bg = this.textures.exists(this.bgId) ? this.add.image(0, 0, this.bgId) : null
    this.boss = { ...this.cache.json.get('bosses')[bossId] }
    this.boss.max = this.boss.hp
    this.boss.s = makeActor(this, bossId, 0, 0)
    this.party = this.lineup.map(h => this._makeFighter(h, h.hp, this._startHp(h)))
    for (const h of this.party) {
      h.poisoned = this._mine(h) && isPoisoned(h.id)
      h.sides    = this._mine(h) ? getSides(h.id) : []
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
    this._checkEvent = null
    this._rev        = 0
    this._serverHp   = null
    this._seq        = 0
    this._usedEarly  = []      // items used before the server answered
    this.buttons = ['Attack', 'Dodge', 'Ability', 'Guard', 'Be a Dick'].map(a => {
      const box = this.add.rectangle(0, 0, 10, 10, 0x2a1a4a).setOrigin(0).setStrokeStyle(1, 0x5a4a7a)
        .setInteractive({ useHandCursor: true }).on('pointerdown', () => this._onAction(a))
      return { box, label: this.add.text(0, 0, a, st).setOrigin(0.5) }
    })
    this.timerText = this.add.text(0, 0, '', { fontFamily: 'monospace', fontSize: 11, color: '#ff9b3b' }).setDepth(5)

    // HUD routes item use here via event — no pause, no busy check
    this.events.on('item:used', (_itemId, itemDef) => this._applyItem(itemDef))
    this.events.once('shutdown', () => {
      this.events.off('item:used')   // or the next fight uses every item twice
      this._stopListening()
    })

    this.refresh()
    followScreen(this, v => this._layout(v))
    this._setLog('What do you do?')

    const roomCode = this.registry.get('roomCode')
    if (roomCode) {
      fetchInventory(roomCode).then(s => applyInventorySync(s)).catch(() => {})
      this._initMultiplayer(roomCode, bossId)
    }
  }

  // hero: { key?, id, name, attack, ability }. key tells apart two players with the same hero.
  _makeFighter({ key, ...hero }, max, hp) {
    const look = this._look({ key, ...hero })
    return {
      sides: [], ...hero, key: key ?? hero.id, look, max, hp, guard: false,
      s:     makeActor(this, look, 0, 0),
      barBg: this.add.rectangle(0, 0, 1, 1, 0x3a2060).setStrokeStyle(2, 0x0d0716),
      bar:   this.add.rectangle(0, 0, 1, 1).setOrigin(0, 0.5),
      sick:  this.add.text(0, 0, '', { fontFamily: 'monospace', fontStyle: 'bold', stroke: '#0d0716', strokeThickness: 4 }).setOrigin(0.5, 1)
    }
  }

  // You and Kevin bring the HP you walked in with. Helpers only exist in this fight,
  // so they show up fresh and nothing is saved for them. Friends save their own.
  _mine(h) { return h.key === this.myKey || h.id === 'kevin' }
  _startHp(h) { return h === this.lineup[0] || h.id === 'kevin' ? Math.max(1, getHp(h.id) ?? h.hp) : h.hp }

  // Health bars stay under their fighter's feet through hits and Kevin being thrown
  update() {
    for (const { s, bar, barBg, sick } of this.party) {
      const y = s.y + 7 * this.stage.u
      barBg.setPosition(s.x, y)
      bar.setPosition(s.x - barBg.width / 2, y)
      sick.setPosition(s.x, y - 4 * this.stage.u)   // over their feet: below is the next fighter's head
    }
  }

  // The fighters stand on the stage; everything you read or tap is in the panel
  // under it. Fighters are sized to the stage, and a boss never outgrows it.
  _layout(v) {
    this._view = v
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
    const panelH  = portrait ? PAD + statusH + 10 + logH + PAD + btnH * 3 + 16 + PAD + clear : v.css > 1 ? 156 : 136
    const top     = bottom - panelH - 4
    this.panel.setPosition(v.x + 4, top).setSize(v.w - 8, panelH)

    const tight = !portrait && v.w < 900   // small phone, sideways: leave the log some room
    const btnX = v.x + (portrait ? PAD + 4 : tight ? 120 : 128)
    const btnW = portrait ? (v.w - PAD * 2 - 16) / 2 : tight ? 84 : 100
    const lastW = portrait ? btnW : tight ? 56 : 68   // "Be a Dick" stands beside the other four in landscape
    const btnY = portrait ? top + PAD + statusH + 10 + logH + PAD : top + 6
    this.buttons.forEach(({ box, label }, i) => {
      const beside = !portrait && i === 4
      const x = beside ? btnX + (btnW + 8) * 2 : btnX + (i % 2) * (btnW + 8)
      const y = beside ? btnY : btnY + Math.floor(i / 2) * (btnH + 8)
      const w = beside ? lastW : btnW, h = beside ? btnH * 2 + 8 : btnH
      box.setPosition(x, y).setSize(w, h)
      box.input.hitArea.setSize(w, h)
      if (i === 4) label.setText(beside ? 'Be a\nDick' : 'Be a Dick').setAlign('center')
      label.setPosition(x + w / 2, y + h / 2).setFontSize(portrait ? 22 * f : tight ? 16 : 17)
    })

    const crowd = Math.min(1, 4 / this.party.length)   // four friends and Kevin makes five
    const statusX = portrait ? v.x + PAD + 6 : btnX + btnW * 2 + lastW + (tight ? 24 : 34)
    this.status.setPosition(statusX, top + PAD).setFontSize((portrait ? 18 * f : tight ? 13 : 15) * crowd).setLineSpacing((portrait ? 4 * f : 9) * crowd ** 3)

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
      v.y + stageH * (0.35 + i * 0.585 / Math.max(3, this.party.length - 1)), u))   // leaves room for the last one's health bar
    for (const { bar, barBg, sick } of this.party) {
      barBg.setSize(64 * u, 7 * u)
      bar.setSize(64 * u, 7 * u)
      sick.setFontSize(Math.max(10, 12 * u))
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
      const wrong = [h.poisoned && 'POISONED', ...new Set(h.sides.map(s => s.label.toUpperCase()))].filter(Boolean)
      h.sick.setText(wrong.length > 1 ? `${wrong[0]} +${wrong.length - 1}` : wrong[0] ?? '').setColor(h.poisoned ? POISON_COLOR : SIDE_COLOR).setVisible(share > 0)
    })
  }
  act(h, a, out) {
    if (tooWired(h.sides, a)) {
      out.push(`${h.name} is too wired to ${a.toLowerCase()}.`)
      a = 'Attack'
    }
    // What lands, after whatever they ate. 0 is a miss.
    const hit = n => {
      n = hitFor(h.sides, n)
      this.boss.hp -= n
      if (n) this._showHit(this.boss.s, n, '#ffc93b', 1)
      return n
    }
    if (a === 'Guard') { h.guard = true; out.push(`${h.name} guards.`) }
    else if (a === 'Dodge') { h._dodge = true; out.push(`${h.name} gets out of the way.`) }
    else if (a === 'Attack') {
      play(h.s, h.look, 'attack_right')
      const n = hit(R(h.attack * .8, h.attack * 1.2))
      out.push(n ? `${h.name} hits for ${n}.` : `${h.name} swings and misses.`)
    }
    else if (a === 'Ability') {
      const ab = h.ability
      play(h.s, h.look, 'ability')
      if (ab.heal) { this.party.forEach(p => { if (p.hp > 0) p.hp = Math.min(p.max, p.hp + ab.heal) }); out.push(ab.line ?? `${h.name}: ${ab.name}. Party heals ${ab.heal}.`) }
      else {
        const n = hit(R(...ab.damage))
        out.push((ab.line ?? `${h.name}: ${ab.name}, ${n} damage.`) + (n ? '' : ' It misses.'))
      }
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
    const picks = this.party.map((h, i) => [h, i === 0 ? choice : pick(['Attack', 'Attack', 'Ability', 'Guard', 'Dodge'])])
    if (this.party[0].hp <= 0) picks.shift()
    picks.sort((a, b) => (b[1] === 'Guard') - (a[1] === 'Guard'))
    for (const [h, a] of picks) if (h.hp > 0 && this.boss.hp > 0) this.act(h, a, out)
    const upAgain = this.boss.hp <= 0 ? getUp(this.boss, this.boss.max) : 0
    if (this.boss.hp <= 0 && !upAgain) {
      this._earn(this.boss.goldReward ?? 0)
      return this.finish(this.boss.winText ?? `${this.boss.name} defeated.`, true)
    }
    const log = [out.join(' ')]   // the party's moves run together so the log stays short
    if (upAgain) {   // that was his turn
      this.boss.hp = upAgain
      log.push(this.boss.revive.line)
      this._playGetUp()
    } else {
      this._sufferPoison(log)
      this._sufferAches(log)
    }
    const alive = this.party.filter(h => h.hp > 0)
    if (!upAgain && sitsOut(this.boss)) log.push('The boss is out of order this round.')
    else if (!upAgain && alive.length) {
      const moves = this.boss.moves
      const m = moves.some(x => x.weight != null) ? _pickWeighted(moves) : pick(moves)
      const targets = m.aoe ? alive : [pick(inSight(alive, h => h.sides))]
      let totalDmg = 0
      const poisoned = []
      for (const t of targets) {
        if (t._dodge) { t._dodge = false; log.push(`${t.name} dodges.`); continue }
        let d = R(...m.damage); if (t.guard) d = Math.round(d / 2)
        if (m.vulnerable?.includes(t.id)) d = Math.round(d * (m.vulnMultiplier ?? 2))
        d = hurtFor(t.sides, d)
        t.hp -= d; totalDmg += d
        if (d > 0) this._showHit(t.s, d, '#ff4f6a', -1)
        if (m.poison && !t.poisoned && t.hp > 0) { t.poisoned = true; poisoned.push(t.name) }
      }
      this._playBossMove(m.anim)
      this._flashAttackName(m.name)
      const targetName = m.aoe ? 'everyone' : targets[0].name
      log.push(`${m.name}: ${m.line.replaceAll('{target}', targetName)}${totalDmg ? ` ${totalDmg}.` : ''}`)
      if (poisoned.length) log.push(`Poisoned: ${poisoned.join(', ')}. Cat food and a beer would fix that.`)
      this.cameras.main.shake(180, .006)
    }
    const k = this.party.find(h => h.id === 'kevin')
    if (k.hp > 0 && R(1, 3) === 1) log.push(`[Kevin] ${pick(KEVIN)}`)
    this.party.forEach(h => { h.guard = false; h.sides = tickSides(h.sides) })
    this.refresh()
    if (this.party.every(h => h.hp <= 0)) return this.finish(this.boss.loseText ?? 'Defeated.', false)
    this._setLog(log.join('\n'))
    this.time.delayedCall(upAgain ? GET_UP + 400 : 700, () => {
      this._backToIdle()
      this.busy = false
    })
  }
  // Down like he's beaten, then back on his feet
  _playGetUp() {
    play(this.boss.s, this.bossId, 'defeated')
    this._upTimer?.remove()
    this._upTimer = this.time.delayedCall(GET_UP, () => { if (!this._finished) play(this.boss.s, this.bossId, 'idle') })
  }
  // Playing dead is a move too, and he has to get up from it
  _playBossMove(anim) {
    if (anim === 'defeated') return this._playGetUp()
    this._upTimer?.remove()
    play(this.boss.s, this.bossId, anim)
  }
  // Moves finish by themselves and go back to standing. Only the looping ones have to be told.
  _backToIdle() {
    for (const { s, look } of [...this.party, { s: this.boss.s, look: this.bossId }])
      if (s.anims.isPlaying && s.anims.currentAnim.repeat === -1) play(s, look, 'idle')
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

  // Poison bites before the boss moves, so whoever just caught it has a round to cure it
  _sufferPoison(log) {
    const sick = this.party.filter(h => h.poisoned && h.hp > 0)
    if (!sick.length) return
    for (const h of sick) {
      h.hp = Math.max(0, h.hp - POISON)
      this.time.delayedCall(350, () => h.s.active && this._showHit(h.s, POISON, POISON_COLOR, 0))   // after the boss's hit, so both can be read
    }
    log.push(`Poison: -${POISON} HP for ${sick.map(h => h.name).join(', ')}.`)
  }

  _sufferAches(log) {
    const aching = this.party.filter(h => acheFor(h.sides, h.hp) > 0)
    for (const h of aching) h.hp -= acheFor(h.sides, h.hp)
    if (aching.length) log.push(`Not feeling great: ${aching.length > 2 ? 'the gang' : aching.map(h => h.name).join(', ')}.`)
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
    if (!itemDef || this._finished) return
    if (this._mp) return this._shareItem(itemDef)
    if (this.shared && this.busy && this._usedEarly) { this._usedEarly.push(itemDef); return }
    const alive = this.party.filter(h => h.hp > 0)
    if (!alive.length) return
    const { effects, notify } = resolveItemUse(itemDef, { context: 'battle', bossId: this.bossId })
    if (!effects.length) return
    const log = this._applyBattleEffects(this._settle(effects), alive)
    this._setLog(notify ?? `Used ${itemDef.name}. ${log}`.trim())
    this.refresh()
  }

  // Gold the server doesn't know about yet. It adds the reward for a shared win itself.
  _earn(gold) {
    addGold(gold)
    saveLoot(this.registry.get('roomCode'), { gold })
  }

  // The server applies it, so it counts for everyone and the next round keeps it
  async _shareItem(itemDef) {
    const { effects } = resolveItemUse(itemDef, { context: 'battle', bossId: this.bossId })
    const settled = this._settle(effects)
    for (const fx of settled) if (fx.type === 'gold_gain') this._earn(fx.amount)
    try {
      await battleRequest('item', { roomCode: this.registry.get('roomCode'), item: itemDef.name, effects: settled })
    } catch (err) {
      console.warn('Item did not land:', err)
      if (this.scene.isActive() && !this._finished) this._setLog(`${itemDef.name} didn't land. Nobody saw that.`)
    }
  }

  // Roll the dice and check the location here, leaving a plain list of effects
  _settle(effects) {
    return effects.flatMap(fx => {
      if (fx.type === 'random_outcome') {
        let roll = Math.random()
        return this._settle((fx.outcomes ?? []).find(o => (roll -= o.weight) < 0)?.effects ?? [])
      }
      if (fx.type === 'conditional_effect') {
        const target = !fx.ifNode || getCurrentNode() === fx.ifNode ? fx.then : fx.else
        return target ? this._settle([target]) : []
      }
      return [fx]
    })
  }

  _applyServerItem({ hpAfter, log, won, gotUp, goldReward }) {
    if (this._finished) return
    if (gotUp) this._playGetUp()
    this._takeHp(hpAfter)
    this._setLog(this.busy ? `${this.log.text}\n${log}` : log)
    this.refresh()
    if (won) addGold(goldReward)
  }

  // HP from the server, unless we already have something newer
  _takeHp({ boss, party, poisoned = [], sides = {}, seq = 0 }) {
    if (seq < this._seq) return
    this._seq      = seq
    this._serverHp = party
    this.boss.hp   = boss
    for (const h of this.party) { h.hp = party[h.key] ?? h.hp; h.poisoned = poisoned.includes(h.key); h.sides = sides[h.key] ?? [] }
  }

  _applyBattleEffects(effects, alive) {
    const log = []
    let ate = null   // who a heal_one went to
    for (const fx of effects) {
      switch (fx.type) {
        case 'heal_party':
          alive.forEach(h => { h.hp = Math.min(h.max, h.hp + fx.amount) })
          log.push(`Party heals ${fx.amount}.`); break
        case 'heal_one':
          if (alive[0]) {
            const sick = fx.cleanse && alive.find(h => h.poisoned)
            const h    = sick || alive[0]
            h.hp = Math.min(h.max, h.hp + fx.amount)
            h.poisoned = h.poisoned && !sick
            ate = h
            log.push(`${h.name} heals ${fx.amount}.${sick ? ' Not poisoned anymore.' : ''}`)
          }
          break
        case 'buff_attack':
          if (alive[0]) { alive[0].attack = (alive[0].attack ?? 0) + fx.amount; log.push(`${alive[0].name} +${fx.amount} attack.`) }; break
        case 'buff_speed':
          log.push(`${alive[0]?.name} moves first.`); break
        case 'fight_milk':
          alive.forEach(h => { h.hp = Math.min(h.max, h.hp + 40); h.attack = (h.attack ?? 0) + 25 })
          log.push(`Party +40 HP, +25 attack.`); break
        case 'dodge_once':
          if (alive[0]) { alive[0]._dodge = true; log.push(`${alive[0].name} will dodge next attack.`) }; break
        case 'damage_party':
          this.party.forEach(h => { h.hp = Math.max(0, h.hp - fx.amount) })
          log.push(`-${fx.amount} HP party.`); break
        case 'damage_all_enemies':
          if (this.boss) { this.boss.hp = Math.max(0, this.boss.hp - fx.amount); log.push(`-${fx.amount} HP enemy.`) }; break
        case 'boss_skip':
          skipTurns(this.boss, fx.turns); log.push('The boss sits the next one out.'); break
        case 'gold_gain':
          this._earn(fx.amount); log.push(`+$${fx.amount}.`); break
        // Whoever had the item gets the catch, or everybody if it says so
        case 'poison': {
          const h = ate ?? alive[0]
          h.poisoned = true
          log.push(`${h.name} is poisoned. Cat food and a beer would fix that.`); break
        }
        case 'side_effect': {
          const who = fx.party ? alive : [ate ?? alive[0]]
          who.forEach(h => { h.sides = addSide(h.sides, fx) })
          log.push(`${fx.party ? 'Everyone' : who[0].name}: ${fx.label}.`); break
        }
        default: break
      }
    }
    return log.join(' ')
  }

  // ── Single / multiplayer action router ────────────────────────────────────

  _onAction(action) {
    if (this.busy) return
    if (this._mp) this._submitPick(action)
    else          this.turn(action)
  }

  // ── Multiplayer ────────────────────────────────────────────────────────────

  async _initMultiplayer(roomCode, bossId) {
    const { hp, moves, goldReward = 0, winText, loseText, revive } = this.boss
    const stats = (h, now = h.hp) => ({ id: h.id, name: h.name, hp: now, poisoned: !!h.poisoned, sides: h.sides, maxHp: h.max ?? h.hp, attack: h.attack, ability: h.ability })
    const [me, kevin] = this.party

    this.busy = true
    this._setLog('Waiting for the gang...')

    // Listen first, so nobody can join between asking and hearing back
    this._mpUnsubs = [
      ablyBattle.onRoster(state => this._setRoster(state)),
      ablyBattle.onPicked(({ key }) => this._onPicked(key)),
      ablyBattle.onItem(data => { if (this._mp) this._applyServerItem(data) }),
      ablyBattle.onRound(data => { if (this._mp) this._applyServerRound(data) }),
      onBack(() => { if (this._mp && !this.busy && !this._finished) this._check() }),   // rounds may have gone by
      ablyBattle.onEnd(data  => { if (this._mp) this.finish(data.message, data.result === 'win') }),
    ]

    let state
    try {
      state = await battleRequest('start', {
        roomCode, bossId, nodeId: this.registry.get('currentNode'), join: this.joining,
        boss: { bossMax: hp, bossMoves: moves, goldReward, winText, loseText, revive },
        me: stats(me, me.hp), kevin: stats(kevin, kevin.hp), helpers: this.helpers.map(h => stats(h))
      })
    } catch (err) {
      if (!this.scene.isActive()) return
      if (this.joining && err.status === 409) return this._leave()
      console.warn('Fighting this one alone:', err)
      this._goSolo()
      return
    }
    if (!this.scene.isActive()) return

    this._mp = true
    this._setRoster(state)
    this._catchUp(state)
    this._useEarlyItems()
  }

  _useEarlyItems() {
    const items = this._usedEarly
    this._usedEarly = null
    items?.forEach(item => this._applyItem(item))
  }

  // This fight is over, or it went on without us. Back to wherever the gang is.
  _leave() {
    this._finished = true
    this.registry.set('missedFight', true)
    this.scene.start('Map')
  }

  // No server: your phone runs the fight, with helpers
  _goSolo() {
    this._mp = false
    this._stopListening()
    const others = this.helpers.slice(0, Math.max(0, 4 - this.party.length)).filter(h => !this.party.some(p => p.id === h.id))
    this._loadArt(others, () => {
      this.party.splice(1, 0, ...others.map(h => this._makeFighter(h, h.hp, h.hp)))
      this._rearrange()
      this.busy = false
      this._enableButtons(true)
      this._setLog('What do you do?')
      this._useEarlyItems()
    })
  }

  // Who's in the fight, from the server. Comes with the start and whenever a friend joins.
  _setRoster({ roster, partyHp, poisoned = [], sides = {}, rev }) {
    if (rev <= this._rev || this._finished) return
    this._rev = rev
    this._loadArt(roster, () => {
      if (rev < this._rev || this._finished) return   // somebody else joined while this loaded
      const old = Object.fromEntries(this.party.map(h => [h.key, h]))
      this.party = roster.map(({ key, maxHp, ...h }) => {
        const had = old[key]
        delete old[key]
        if (had) return had
        if (h.userId) this._setLog(`${this.log.text}\n${h.name} showed up.`)
        return this._makeFighter({ key, ...h, poisoned: poisoned.includes(key), sides: sides[key] ?? [] }, maxHp, this._serverHp?.[key] ?? partyHp[key])
      }).sort((a, b) => (b.key === this.myKey) - (a.key === this.myKey))   // you're always first
      for (const { s, bar, barBg, sick } of Object.values(old))
        for (const o of [s.shadow, s.label, s, bar, barBg, sick]) o?.destroy()
      this._rearrange()
    })
  }

  _rearrange() {
    this.refresh()
    this._layout(this._view)
  }

  _loadArt(heroes, done) {
    const run = () => { if (this.scene.isActive()) { registerAnims(this); done() } }
    for (const h of heroes) queueActor(this, this._look(h), PARTY_ART)
    if (!this.load.isLoading() && !this.load.list.size) return run()
    this.load.once('complete', run)
    this.load.start()
  }

  // Take over the server's version of the fight
  _catchUp({ bossHp, partyHp, poisoned, sides, seq, round, status }) {
    this.round = round
    this._takeHp({ boss: bossHp, party: partyHp, poisoned, sides, seq })
    this.refresh()
    if (status === 'done') {
      const won = bossHp <= 0
      return this.finish((won ? this.boss.winText : this.boss.loseText) ?? (won ? 'Victory!' : 'Defeated.'), won)
    }
    this.busy = false
    this._startPickPhase()
  }

  _onPicked(key) {
    if (!this._mp || key === this.myKey) return
    const name = this.party.find(h => h.key === key)?.name ?? 'Somebody'
    this._setLog(this.log.text + `\n${name}: ready.`)
  }

  _submitPick(action) {
    if (this.busy || this._picked) return
    this._picked = action
    this._stopPickPhase()
    this._enableButtons(false)
    this._setLog(`${this.party[0].name}: ${action}. Waiting for the gang...`)
    this._check()
    this._checkEvent = this.time.addEvent({ delay: 6000, loop: true, callback: () => this._check() })
  }

  // Send your pick. Repeats until the round comes back, in case it got lost or the
  // friend everyone was waiting for has left.
  async _check() {
    const round = this.round
    let res
    try {
      res = await battleRequest('pick', { roomCode: this.registry.get('roomCode'), round, action: this._picked || undefined })
    } catch (err) {
      // 409: this fight isn't ours any more. Anything else might work next time.
      if (err.status === 409 && this.scene.isActive() && !this._finished && this._mp) {
        this._leave()
      }
      return
    }
    if (!this.scene.isActive() || this._finished) return
    if (res.late && res.state.bossId !== this.bossId) return this._leave()
    // The round already happened and we never heard. Give its message a moment to arrive.
    if (res.late) this.time.delayedCall(1500, () => {
      if (this.round !== round || this._finished || this.busy) return
      this._setRoster(res.state)
      this._stopPickPhase()
      this._catchUp(res.state)
    })
  }

  _enableButtons(on) {
    this.buttons.forEach(({ box, label }) => {
      if (on) box.setInteractive({ useHandCursor: true })
      else    box.disableInteractive()
      box.setStrokeStyle(1, on ? 0x5a4a7a : 0x2a1a4a)
      label.setColor(on ? '#f6ecff' : '#5a4a7a')
    })
  }

  _startPickPhase() {
    this._stopPickPhase()
    this._picked = null

    if (this.party[0].hp <= 0) {
      // Watching from the floor. If no player is left standing, somebody still has to
      // keep the helpers going.
      const anyone = this.party.some(h => h.userId && h.hp > 0)
      this._enableButtons(false)
      this._setLog("You're down. The gang carries on without you.")
      if (!anyone) this.time.delayedCall(1500, () => { if (!this._finished) this._check() })
      this._checkEvent = this.time.addEvent({ delay: 6000, loop: true, callback: () => this._check() })
      return
    }

    this._timerSec = 20
    this._enableButtons(true)
    this._setLog('Pick your action.')
    this.timerText.setText('20s')

    this._timerEvent = this.time.addEvent({
      delay: 1000, loop: true, callback: () => {
        this._timerSec--
        this.timerText.setText(`${this._timerSec}s`)
        if (this._timerSec <= 0) {
          this._stopPickPhase()
          const actions = ['Attack', 'Attack', 'Attack', 'Ability', 'Guard', 'Dodge']
          this._submitPick(actions[Math.floor(Math.random() * actions.length)])
        }
      }
    })
  }

  _stopPickPhase() {
    this._timerEvent?.remove()
    this._checkEvent?.remove()
    this._timerEvent = this._checkEvent = null
    this.timerText.setText('')
  }

  _stopListening() {
    this._mpUnsubs.forEach(off => off())
    this._mpUnsubs = []
  }

  _applyServerRound({ round, partyActions, bossMove, hpAfter, log, won, lost, gotUp, goldReward = 0 }) {
    if (this._finished || round < this.round) return
    this.busy  = true
    this.round = round + 1
    this._stopPickPhase()

    // Animate party actions
    for (const { key, action, damage, healed } of partyActions) {
      const h = this.party.find(p => p.key === key)
      if (!h || h.hp <= 0) continue

      if (action === 'Attack' || (action === 'Ability' && damage > 0 && !this.party.find(p => p.key === key)?.ability?.heal)) {
        play(h.s, h.look, 'attack_right')
        if (damage > 0) this._showHit(this.boss.s, damage, '#ffc93b', 1)
      }
      if (action === 'Ability') {
        play(h.s, h.look, 'ability')
      }
      if (healed > 0) {
        this.party.filter(p => (hpAfter.party[p.key] ?? 0) > 0)
          .forEach(p => this._showHit(p.s, healed, '#b6ff3b', 0))
      }
      if (action === 'Be a Dick') {
        const k = this.party.find(p => p.id === 'kevin')
        if (k && k.hp > 0) this._dragKevinForward(k.s)
      }
    }

    if (gotUp) this._playGetUp()

    // Animate boss move
    if (bossMove) {
      this._playBossMove(bossMove.anim)
      this._flashAttackName(bossMove.name)
      this.cameras.main.shake(180, .006)
      for (const h of this.party) {
        const prev = h.hp, next = hpAfter.party[h.key] ?? h.hp
        if (prev > next && prev > 0) this._showHit(h.s, prev - next, '#ff4f6a', -1)
      }
    }

    this._takeHp(hpAfter)   // server-authoritative
    this.party.forEach(h => h.guard = false)

    this._setLog(log.join('\n'))
    this.refresh()

    if (won) {
      addGold(goldReward)
      return this.finish(this.boss.winText ?? 'Victory!', true)
    }
    if (lost) return this.finish(this.boss.loseText ?? 'Defeated.', false)

    this.time.delayedCall(gotUp ? GET_UP + 400 : 700, () => {
      if (this._finished) return   // an item ended it meanwhile
      this._backToIdle()
      this.busy = false
      const said = this.log.text
      this._startPickPhase()
      this._setLog(`${said}\n${this.log.text}`)   // keep what just happened on screen
    })
  }

  // Beating a location's boss clears the location, which opens the road onward, and
  // things there calm down. Mini bosses (`mini` in bosses.json) are just passing through.
  // Returns what beating it set off, to show.
  _won() {
    const nodeId = getCurrentNode()
    play(this.boss.s, this.bossId, 'defeated')
    const news = busEmit('bossDefeated', { bossId: this.bossId, nodeId }).filter(e => e.type === 'notify').map(e => e.text)
    if (this.boss.mini) return news
    checkTransition(nodeId, 'boss_cleared')
    setChaosLevel(nodeId, 0)
    places.share({ nodeId, chaos: 0, cleared: true })
    return news
  }

  finish(msg, won) {
    if (this._finished) return
    this._finished = true
    track('fight_ended', { type: 'boss', bossId: this.bossId, nodeId: getCurrentNode(), result: won ? 'won' : 'lost' })
    this._stopPickPhase()
    this._stopListening()
    endBuffs('next_combat')
    // Won: anyone knocked out crawls back with 1 HP, same as a street fight
    this.party.filter(h => this._mine(h)).forEach(h => {
      const hp = Math.max(won ? 1 : 0, h.hp)
      updateMember(h.id, { hp, alive: hp > 0, poisoned: !!h.poisoned && h.hp > 0, sides: [] })
    })
    const news = won ? this._won() : []
    this.refresh()
    this._setLog([msg, ...news, '(tap to continue)'].join('\n\n'))
    this.time.delayedCall(1200, () => this.input.once('pointerdown', () => {
      if (won) this.scene.start('Map')
      else     this.scene.start('Dead', { party: this.party, bossId: this.bossId })
    }))
  }
}
