import Phaser from 'phaser'
import { getGold, spendGold, healParty, getParty } from '../lib/gameState.js'

const REJOIN_COST = 50

const CURDLED = [
  "You've been curdled.",
  "You got Milk'd.",
  "The gang did not make it.",
  "Nobody's having a good time.",
  "This is a setback.",
  "The dairy wins this round.",
]

export default class Dead extends Phaser.Scene {
  constructor() { super('Dead') }

  create({ party = [], bossId } = {}) {
    this.add.rectangle(480, 270, 960, 540, 0x0d0716)

    const st = { fontFamily: 'monospace', color: '#f6ecff' }

    // Death message
    const msg = CURDLED[Math.floor(Math.random() * CURDLED.length)]
    this.add.text(480, 80, msg, { ...st, fontSize: 22, color: '#ff4f6a', fontStyle: 'bold' })
      .setOrigin(0.5)

    // Fallen heroes
    this.add.text(480, 130, 'the fallen:', { ...st, fontSize: 13, color: '#5a4a7a' }).setOrigin(0.5)
    const fallen = party.filter(h => h.hp <= 0)
    fallen.forEach((h, i) => {
      this.add.text(480, 158 + i * 24, h.name, { ...st, fontSize: 15, color: '#7a6a9a' }).setOrigin(0.5)
    })

    const gold = getGold()
    const canRejoin = gold >= REJOIN_COST

    // Gold display
    this.add.text(480, 310, `gold: $${gold}`, { ...st, fontSize: 14, color: '#ffc93b' }).setOrigin(0.5)

    // Rejoin option
    const rejoinColor = canRejoin ? '#b6ff3b' : '#3a2a5a'
    const rejoinBtn = this.add.text(480, 360,
      canRejoin ? `Rejoin (pay $${REJOIN_COST})` : `No gold to rejoin ($${REJOIN_COST} needed)`,
      { ...st, fontSize: 16, color: rejoinColor }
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

    // Bail option
    const bailBtn = this.add.text(480, 410, 'Leave the gang behind — back to Select', {
      ...st, fontSize: 13, color: '#3a2a5a'
    }).setOrigin(0.5).setInteractive({ useHandCursor: true })
    bailBtn.on('pointerover', () => bailBtn.setColor('#7a6a9a'))
    bailBtn.on('pointerout',  () => bailBtn.setColor('#3a2a5a'))
    bailBtn.on('pointerdown', () => this.scene.start('Select'))

    // Kevin line
    const kevinParty = getParty().find(p => p.id === 'kevin')
    if (kevinParty) {
      this.add.text(480, 490,
        `[Kevin] tell my dog i said hey`,
        { ...st, fontSize: 11, color: '#3a2a5a' }
      ).setOrigin(0.5)
    }
  }
}
