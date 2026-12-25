import Phaser from 'phaser'
import { getGold, spendGold, healParty, getParty, getInventory, useItem, updateMember, setCurrentNode } from '../lib/gameState.js'

const REJOIN_COST = 50
const CRAWL_HP_PCT = 0.15

const CURDLED = [
  "You've been curdled.",
  "You got Milk'd.",
  "The gang did not make it.",
  "Nobody's having a good time.",
  "This is a setback.",
  "The dairy wins this round.",
]

const KEVIN_LINES = [
  "tell my dog i said hey",
  "i thought we had more time",
  "this is fine. this is totally fine.",
  "i'm going to need a minute",
]

export default class Dead extends Phaser.Scene {
  constructor() { super('Dead') }

  create({ party = [], bossId } = {}) {
    this.add.rectangle(480, 270, 960, 540, 0x0d0716)

    const st = { fontFamily: 'monospace', color: '#f6ecff' }

    // Death message
    const msg = CURDLED[Math.floor(Math.random() * CURDLED.length)]
    this.add.text(480, 70, msg, { ...st, fontSize: 22, color: '#ff4f6a', fontStyle: 'bold' })
      .setOrigin(0.5)

    // Fallen heroes
    this.add.text(480, 118, 'the fallen:', { ...st, fontSize: 13, color: '#5a4a7a' }).setOrigin(0.5)
    const fallen = party.filter(h => h.hp <= 0)
    fallen.forEach((h, i) =>
      this.add.text(480, 142 + i * 22, h.name, { ...st, fontSize: 14, color: '#7a6a9a' }).setOrigin(0.5)
    )

    const gold    = getGold()
    const inv     = getInventory().filter(i => i.qty > 0)
    const lastItem = inv[inv.length - 1] ?? null

    this.add.text(480, 268, `gold: $${gold}`, { ...st, fontSize: 14, color: '#ffc93b' }).setOrigin(0.5)

    // ── Rejoin ($50) — full heal, stay in place ──────────────────────────────
    const canRejoin = gold >= REJOIN_COST
    const rejoinBtn = this.add.text(480, 316,
      canRejoin ? `Rejoin ($${REJOIN_COST}) — full heal, stay here` : `Rejoin needs $${REJOIN_COST} — not enough gold`,
      { ...st, fontSize: 15, color: canRejoin ? '#b6ff3b' : '#3a2a5a' }
    ).setOrigin(0.5)

    if (canRejoin) {
      rejoinBtn.setInteractive({ useHandCursor: true })
      rejoinBtn.on('pointerover', () => rejoinBtn.setColor('#ffc93b'))
      rejoinBtn.on('pointerout',  () => rejoinBtn.setColor('#b6ff3b'))
      rejoinBtn.on('pointerdown', () => {
        spendGold(REJOIN_COST)
        healParty(999)
        this.scene.start('Map')
      })
    }

    // ── Crawl to Paddy's — cost tier based on resources ─────────────────────
    const { crawlLabel, crawlAction } = this._crawlOption(gold, lastItem)
    const crawlBtn = this.add.text(480, 364, crawlLabel, { ...st, fontSize: 15, color: '#c8b8e8' })
      .setOrigin(0.5).setInteractive({ useHandCursor: true })
    crawlBtn.on('pointerover', () => crawlBtn.setColor('#f6ecff'))
    crawlBtn.on('pointerout',  () => crawlBtn.setColor('#c8b8e8'))
    crawlBtn.on('pointerdown', () => {
      crawlAction()
      this._crawlRevive()
      setCurrentNode('paddy')
      this.scene.start('Map')
    })

    // ── Bail — full reset ────────────────────────────────────────────────────
    const bailBtn = this.add.text(480, 418, 'Leave the gang behind — back to Select', {
      ...st, fontSize: 13, color: '#3a2a5a'
    }).setOrigin(0.5).setInteractive({ useHandCursor: true })
    bailBtn.on('pointerover', () => bailBtn.setColor('#7a6a9a'))
    bailBtn.on('pointerout',  () => bailBtn.setColor('#3a2a5a'))
    bailBtn.on('pointerdown', () => this.scene.start('Select'))

    // Kevin line
    if (getParty().find(p => p.id === 'kevin')) {
      const line = KEVIN_LINES[Math.floor(Math.random() * KEVIN_LINES.length)]
      this.add.text(480, 490, `[Kevin] ${line}`, { ...st, fontSize: 11, color: '#3a2a5a' }).setOrigin(0.5)
    }
  }

  // Returns label + zero-arg action thunk for the crawl button
  _crawlOption(gold, lastItem) {
    if (gold >= REJOIN_COST) {
      return {
        crawlLabel:  'Crawl to Paddy\'s — 15% HP, free',
        crawlAction: () => {}
      }
    }
    if (gold > 0) {
      return {
        crawlLabel:  `Stumble to Paddy's — lose $${gold}, 15% HP`,
        crawlAction: () => spendGold(gold)
      }
    }
    if (lastItem) {
      return {
        crawlLabel:  `Drag yourselves home — lose ${lastItem.id}, 15% HP`,
        crawlAction: () => useItem(lastItem.id)
      }
    }
    return {
      crawlLabel:  'Crawl to Paddy\'s — 15% HP',
      crawlAction: () => {}
    }
  }

  // Revive all party members at 15% of their own maxHp
  _crawlRevive() {
    getParty().forEach(p => {
      const hp = Math.max(1, Math.ceil((p.maxHp ?? 100) * CRAWL_HP_PCT))
      updateMember(p.id, { hp, alive: true })
    })
  }
}
