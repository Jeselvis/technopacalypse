// Final Fantasy style: you pick, the bots pick in secret, everything resolves.
import Phaser from 'phaser'
import { makeActor, play, background } from '../actors.js'
import { queueActor, queueImage, registerAnims } from '../lib/assets.js'
import { showLoading } from '../lib/loadingScreen.js'
import { addGold, updateMember, getParty, getCurrentNode } from '../lib/gameState.js'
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
    for (const h of this.lineup) queueActor(this, h.id, ['file'])   // the party only ever attacks
    showLoading(this)
  }
  create({ bossId }) {
    registerAnims(this)
    background(this, this.bgId)
    this.boss = { ...this.cache.json.get('bosses')[bossId] }
    this.boss.max = this.boss.hp
    this.boss.s = makeActor(this, bossId, 700, this.boss.bossY ?? 215)
    this.party = this.lineup
      .map((h, i) => ({ ...h, max: h.hp, s: makeActor(this, h.id, 130 + (i % 2) * 110, 120 + i * 85), guard: false }))
    this.add.rectangle(480, 468, 950, 136, 0x120822, .92).setStrokeStyle(2, 0xffc93b)
    const st = { fontFamily: 'monospace', fontSize: 16, color: '#f6ecff' }
    this.status = this.add.text(205, 412, '', { ...st, lineSpacing: 8 })
    this.bossText = this.add.text(940, 12, '', { ...st, fontSize: 20, color: '#ffc93b' }).setOrigin(1, 0)
    this.log = this.add.text(545, 412, 'What do you do?', { ...st, fontSize: 13, color: '#b6ff3b', wordWrap: { width: 395 } })
    this.busy = false
    ;['Attack', 'Ability', 'Guard', 'Be a Dick'].forEach((a, i) => {
      this.add.text(28, 412 + i * 32, '> ' + a, {
        ...st, fontSize: 19, padding: { x: 8, y: 6 }
      }).setInteractive({ useHandCursor: true }).on('pointerdown', () => this.turn(a))
    })

    // HUD routes item use here via event — no pause, no busy check
    this.events.on('item:used', (_itemId, itemDef) => this._applyItem(itemDef))

    this.refresh()
  }
  refresh() {
    this.bossText.setText(`${this.boss.name}   HP ${Math.max(0, this.boss.hp)}/${this.boss.max}`)
    this.status.setText(this.party.map(h => `${h.name.padEnd(8)} ${String(Math.max(0, h.hp)).padStart(3)}/${h.max}`).join('\n'))
    this.party.forEach(h => { h.s.setAlpha(h.hp > 0 ? 1 : .3); h.s.label?.setAlpha(h.hp > 0 ? 1 : .3) })
  }
  act(h, a, out) {
    const hit = n => { this.boss.hp -= n; play(h.s, h.id, 'attack'); this._showHit(this.boss.s, n, '#ffc93b', 1); return n }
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
      out.push('', `${m.name}\n${m.line.replace('{target}', targetName)}${totalDmg ? ` ${totalDmg}.` : ''}`)
      this.cameras.main.shake(180, .006)
    }
    const k = this.party.find(h => h.id === 'kevin')
    if (k.hp > 0 && R(1, 3) === 1) out.push(`[Kevin] ${pick(KEVIN)}`)
    this.party.forEach(h => h.guard = false)
    this.refresh()
    if (this.party.every(h => h.hp <= 0)) return this.finish(this.boss.loseText ?? 'Defeated.', false)
    this.log.setText(out.slice(-7).join('\n'))
    this.time.delayedCall(700, () => {
      this.party.forEach(h => play(h.s, h.id, 'idle'))
      play(this.boss.s, this.bossId, 'idle')
      this.busy = false
    })
  }
  _flashAttackName(name) {
    const txt = this.add.text(480, 240, name, {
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
    this.tweens.add({ targets: sprite, x: ox + dir * -20, duration: 75, yoyo: true, ease: 'Cubic.easeOut' })

    // Floating damage number
    const txt = this.add.text(sprite.x, sprite.y - 30, `-${damage}`, {
      fontFamily: 'monospace', fontSize: 22, color, fontStyle: 'bold'
    }).setOrigin(0.5, 1).setDepth(20)
    this.tweens.add({
      targets: txt, y: txt.y - 60, alpha: 0, duration: 850, ease: 'Cubic.easeOut',
      onComplete: () => txt.destroy()
    })
  }

  _dragKevinForward(sprite) {
    const ox = sprite.x
    const oy = sprite.y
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
        { x: ox + 190, y: oy - 18, duration: 320, ease: 'Cubic.easeIn' },
        { y: oy, duration: 80 },
        // Exposed — holds while boss attack resolves
        { x: ox + 190, duration: 360 },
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
    this.log.setText(notify ?? (itemDef.name ? `Used ${itemDef.name}. ${log ?? ''}`.trim() : (log ?? '')))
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

  finish(msg, won) {
    this.party.forEach(h => updateMember(h.id, { hp: h.hp, alive: h.hp > 0 }))
    if (won) busEmit('bossDefeated', { bossId: this.bossId, nodeId: getCurrentNode() })
    this.refresh()
    this.log.setText(msg + '\n\n(tap to continue)')
    this.time.delayedCall(1200, () => this.input.once('pointerdown', () => {
      if (won) this.scene.start('Map')
      else     this.scene.start('Dead', { party: this.party, bossId: this.bossId })
    }))
  }
}
