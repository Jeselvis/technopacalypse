import Phaser from 'phaser'
import HeroCarousel from '../lib/heroCarousel.js'
import { makeActor } from '../actors.js'
import { init as initGS } from '../lib/gameState.js'
import { saveHeroPick } from '../lib/heroPick.js'

export default class Select extends Phaser.Scene {
  constructor() { super('Select') }

  create() {
    const t = { fontFamily: 'monospace', color: '#b6ff3b' }

    this.add.text(480, 28, 'TECHPOCALYPSE', { ...t, fontSize: 48 }).setOrigin(.5)
    this.add.text(480, 76, 'choose your problem', { ...t, fontSize: 18, color: '#f6ecff' }).setOrigin(.5)

    // Description panel — shown on hover, hidden by default
    this.descBg   = this.add.rectangle(480, 508, 900, 36, 0x120822, 0.9).setDepth(10)
    this.descText = this.add.text(480, 508, '', {
      ...t, fontSize: 12, color: '#c8b8ff', align: 'center',
      wordWrap: { width: 880 }
    }).setOrigin(0.5).setDepth(11)

    const heroes = this.cache.json.get('heroes').filter(h => h.id !== 'kevin')

    const actors = {}

    heroes.forEach((h, i) => {
      const col = i % 4, row = Math.floor(i / 4)
      const cols   = row === 0 ? 4 : heroes.length - 4
      const startX = 480 - ((cols - 1) * 210) / 2
      const x = startX + col * 210
      const y = 190 + row * 150

      const s = makeActor(this, h.id, x, y).setInteractive({ useHandCursor: true })
      actors[h.id] = s

      this.add.text(x, y + 24, h.name, { ...t, fontSize: 13, color: '#ffc93b' }).setOrigin(.5, 0)

      s.on('pointerover', () => this.descText.setText(h.description))
      s.on('pointerout',  () => this.descText.setText(''))
      s.on('pointerdown', () => {
        saveHeroPick(this.registry.get('userId'), this.registry.get('roomCode'), h.id)
        initGS(this.registry, h.id, this.cache.json.get('heroes'))
        this.scene.start('Map', { heroId: h.id })
      })
    })

    // Phones get one hero per screen instead (game.css decides which picker shows).
    // Picking there counts as tapping that hero here, so both go through one path.
    const carousel = new HeroCarousel(heroes, this.cache.json.get('sprites'), id => actors[id].emit('pointerdown'))
    this.events.once('shutdown', () => carousel.destroy())
  }
}
