import Phaser from 'phaser'
import HeroCarousel from '../lib/heroCarousel.js'
import { init as initGS } from '../lib/gameState.js'
import { saveHeroPick } from '../lib/heroPick.js'

export default class Select extends Phaser.Scene {
  constructor() { super('Select') }

  create() {
    const heroes = this.cache.json.get('heroes').filter(h => h.id !== 'kevin')

    const pick = id => {
      saveHeroPick(this.registry.get('userId'), this.registry.get('roomCode'), id)
      initGS(this.registry, id, this.cache.json.get('heroes'))
      this.scene.start('Map', { heroId: id })
    }

    const carousel = new HeroCarousel(heroes, this.cache.json.get('sprites'), pick)
    this.events.once('shutdown', () => carousel.destroy())
  }
}
