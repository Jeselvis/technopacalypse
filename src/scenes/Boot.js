import Phaser from 'phaser'
import { queueStatic } from '../lib/assets.js'

const LOAD_MESSAGES = [
  "Baron is making a deal.",
  "Godling is checking his hair.",
  "Paladin is finding something in the walls.",
  "Deacon is doing a karate stance.",
  "Bard is practicing her acting.",
  "Kevin is almost ready. He swears.",
  "Baron is eating something.",
  "Godling is being the best.",
  "Paladin is huffing something.",
  "Deacon is performing an ocular pat-down.",
  "Bard is being underestimated.",
  "Kevin is handling a situation.",
]

export default class Boot extends Phaser.Scene {
  constructor() { super('Boot') }

  preload() {
    this._buildLoadingScreen()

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
  }

  _buildLoadingScreen() {
    const W = 960, H = 540, cx = W / 2, cy = H / 2

    // Background
    this.add.rectangle(cx, cy, W, H, 0x0d0716)

    // Title
    this.add.text(cx, cy - 90, 'TECHNOPACALYPSE', {
      fontFamily: 'monospace', fontSize: 28, color: '#ffc93b', fontStyle: 'bold'
    }).setOrigin(0.5)

    this.add.text(cx, cy - 54, 'Doing a bit.', {
      fontFamily: 'monospace', fontSize: 14, color: '#7a6a9a'
    }).setOrigin(0.5)

    // Progress bar track
    const barW = 400, barH = 6, barX = cx - barW / 2, barY = cy + 10
    this.add.rectangle(cx, barY, barW, barH, 0x1a0f2e)
    const bar = this.add.rectangle(barX, barY, 0, barH, 0xffc93b).setOrigin(0, 0.5)

    // Cycling message text
    const msgText = this.add.text(cx, cy + 36, '', {
      fontFamily: 'monospace', fontSize: 12, color: '#c8b8e8'
    }).setOrigin(0.5)

    // Kevin line — hidden until done
    const kevinText = this.add.text(cx, cy + 70, 'ok im here. what did i miss', {
      fontFamily: 'monospace', fontSize: 11, color: '#3a2060'
    }).setOrigin(0.5).setAlpha(0)

    // Cycle messages on timer
    let msgIdx = Math.floor(Math.random() * LOAD_MESSAGES.length)
    msgText.setText(LOAD_MESSAGES[msgIdx])
    const msgTimer = this.time.addEvent({
      delay: 1500, loop: true,
      callback: () => {
        msgIdx = (msgIdx + 1) % LOAD_MESSAGES.length
        msgText.setText(LOAD_MESSAGES[msgIdx])
      }
    })

    // Progress bar fill
    this.load.on('progress', value => {
      bar.width = barW * value
    })

    // Done
    this.load.on('complete', () => {
      msgTimer.remove()
      msgText.setText('')
      this.tweens.add({ targets: kevinText, alpha: 1, duration: 400 })
    })
  }

  create() {
    this.scene.start('Login')
  }
}
