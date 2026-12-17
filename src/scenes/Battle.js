// Final Fantasy style: you pick, the bots pick in secret, everything resolves.
import Phaser from 'phaser'
import { makeActor, play, background } from '../actors.js'
import { addGold, updateMember, getParty } from '../lib/gameState.js'
import { checkTransition } from '../systems/LocationSystem.js'
import InventoryPanel from '../lib/inventoryPanel.js'
const R = Phaser.Math.Between
const pick = a => a[R(0, a.length - 1)]
const KEVIN = ['why is it looking at me', 'guys should we stick together', 'brb dog ate a sock', 'haha nice one', 'i took off work for this']
export default class Battle extends Phaser.Scene {
  constructor() { super('Battle') }
  create({ heroId, bossId }) {
    background(this, 'bg_' + bossId)
    this.bossId = bossId
    this.boss = { ...this.cache.json.get('bosses')[bossId] }
    this.boss.max = this.boss.hp
    this.boss.s = makeActor(this, bossId, 700, 215)
    const all = this.cache.json.get('heroes')
    const others = Phaser.Utils.Array.Shuffle(all.filter(h => h.id !== heroId && h.id !== 'kevin')).slice(0, 2)
    this.party = [all.find(h => h.id === heroId), ...others, all.find(h => h.id === 'kevin')]
      .map((h, i) => ({ ...h, max: h.hp, s: makeActor(this, h.id, 130 + (i % 2) * 110, 120 + i * 85), guard: false }))
    this.add.rectangle(480, 468, 950, 136, 0x120822, .92).setStrokeStyle(2, 0xffc93b)
    const st = { fontFamily: 'monospace', fontSize: 16, color: '#f6ecff' }
    this.status = this.add.text(205, 412, '', { ...st, lineSpacing: 8 })
    this.bossText = this.add.text(940, 12, '', { ...st, fontSize: 20, color: '#ffc93b' }).setOrigin(1, 0)
    this.log = this.add.text(545, 412, 'What do you do?', { ...st, fontSize: 13, color: '#b6ff3b', wordWrap: { width: 395 } })
    this.busy = false
    this.inventoryPanel = new InventoryPanel(this)
    ;['Attack', 'Ability', 'Guard', 'Be a Dick'].forEach((a, i) => {
      this.add.text(28, 414 + i * 30, '> ' + a, { ...st, fontSize: 19 })
        .setInteractive({ useHandCursor: true }).on('pointerdown', () => this.turn(a))
    })

    // Bag button — bottom-right of battle panel
    const bagBtn = this.add.text(932, 524, '[ BAG ]', {
      fontFamily: 'monospace', fontSize: 12, color: '#5a4a7a'
    }).setOrigin(1, 1).setDepth(5).setInteractive({ useHandCursor: true })
    bagBtn.on('pointerover', () => bagBtn.setColor('#b6ff3b'))
    bagBtn.on('pointerout',  () => bagBtn.setColor('#5a4a7a'))
    bagBtn.on('pointerdown', () => {
      if (this.busy) return
      if (this.inventoryPanel.isOpen) { this.inventoryPanel.close(); return }
      this.inventoryPanel.open({
        mode: 'battle',
        onUse: (itemId, itemDef) => this._applyItem(itemDef),
      })
    })

    this.refresh()
  }
  refresh() {
    this.bossText.setText(`${this.boss.name}   HP ${Math.max(0, this.boss.hp)}/${this.boss.max}`)
    this.status.setText(this.party.map(h => `${h.name.padEnd(8)} ${String(Math.max(0, h.hp)).padStart(3)}/${h.max}`).join('\n'))
    this.party.forEach(h => { h.s.setAlpha(h.hp > 0 ? 1 : .3); h.s.label?.setAlpha(h.hp > 0 ? 1 : .3) })
  }
  act(h, a, out) {
    const hit = n => { this.boss.hp -= n; play(h.s, h.id, 'attack'); return n }
    if (a === 'Guard') { h.guard = true; out.push(`${h.name} guards.`) }
    else if (a === 'Attack') out.push(`${h.name} hits for ${hit(R(h.attack * .8, h.attack * 1.2))}.`)
    else if (a === 'Ability') {
      const ab = h.ability
      if (ab.heal) { this.party.forEach(p => { if (p.hp > 0) p.hp = Math.min(p.max, p.hp + ab.heal) }); out.push(`${h.name}: ${ab.name}. Party heals ${ab.heal}.`) }
      else out.push(`${h.name}: ${ab.name}, ${hit(R(...ab.damage))} damage.`)
      if (ab.selfDamage) h.hp -= ab.selfDamage
    } else {
      const k = this.party.find(p => p.id === 'kevin' && p.hp > 0)
      if (k) { k.hp -= 150; k.guard = false; out.push('Someone moved Kevin directly in front of the jug.') }
      else out.push('You are a dick to nobody in particular.')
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
      const m = pick(this.boss.moves), t = pick(alive)
      let d = R(...m.damage); if (t.guard) d = Math.round(d / 2)
      t.hp -= d
      play(this.boss.s, this.bossId, m.anim)
      out.push('', m.line.replace('{target}', t.name) + (d ? ` ${d}.` : ''))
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
  _applyItem(itemDef) {
    if (!itemDef?.effect) return
    const { type, amount } = itemDef.effect
    const alive = this.party.filter(h => h.hp > 0)
    if (!alive.length) return

    if (type === 'heal_party') {
      alive.forEach(h => { h.hp = Math.min(h.max, h.hp + amount) })
      this.log.setText(`Used ${itemDef.name}. Party heals ${amount}.`)
    } else if (type === 'heal_one') {
      const target = alive[0]
      target.hp = Math.min(target.max, target.hp + amount)
      this.log.setText(`Used ${itemDef.name}. ${target.name} heals ${amount}.`)
    } else if (type === 'buff_attack') {
      alive[0].attack = (alive[0].attack ?? 0) + amount
      this.log.setText(`Used ${itemDef.name}. ${alive[0].name} +${amount} attack.`)
    } else if (type === 'buff_speed') {
      this.log.setText(`Used ${itemDef.name}. ${alive[0].name} moves first.`)
    }
    this.refresh()
  }

  finish(msg, won) {
    // Sync HP back to gameState
    this.party.forEach(h => updateMember(h.id, { hp: h.hp, alive: h.hp > 0 }))
    this.refresh()
    this.log.setText(msg + '\n\n(tap to continue)')
    this.time.delayedCall(1200, () => this.input.once('pointerdown', () => {
      if (won) this.scene.start('Map')
      else     this.scene.start('Dead', { party: this.party, bossId: this.bossId })
    }))
  }
}
