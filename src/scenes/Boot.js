import Phaser from 'phaser'
import { queueStatic } from '../lib/assets.js'
import { showLoading } from '../lib/loadingScreen.js'

export default class Boot extends Phaser.Scene {
  constructor() { super('Boot') }

  preload() {
    for (const f of ['heroes', 'bosses', 'sprites', 'map', 'items']) this.load.json(f, `data/${f}.json`)
    // Standing pictures of the heroes, for the picker and the map. All other art
    // loads with the scene that shows it (see lib/assets.js).
    const queueHeroes = () => {
      const heroes = this.cache.json.get('heroes')
      if (heroes && this.cache.json.has('sprites')) for (const h of heroes) queueStatic(this, h.id)
    }
    this.load.once('filecomplete-json-heroes', queueHeroes)
    this.load.once('filecomplete-json-sprites', queueHeroes)
    this.load.on('loaderror', f => console.warn(`Couldn't load ${f.url}. Check the file name in sprites.json.`))
    showLoading(this)
  }

  create() {
    this.scene.start('Login')
  }
}
