import Phaser from 'phaser'

const LOAD_MESSAGES = [
  "Frank is making a deal.",
  "Dennis is checking his hair.",
  "Charlie is finding something in the walls.",
  "Mac is doing a karate stance.",
  "Dee is practicing her acting.",
  "Kevin is almost ready. He swears.",
  "Frank is eating something.",
  "Dennis is being the best.",
  "Charlie is huffing something.",
  "Mac is protecting the gang.",
  "Dee is being underestimated.",
  "Kevin is handling a situation.",
]

export default class Boot extends Phaser.Scene {
  constructor() { super('Boot') }

  preload() {
    this._buildLoadingScreen()

    for (const f of ['heroes', 'bosses', 'sprites', 'map', 'items']) this.load.json(f, `data/${f}.json`)
    this.load.once('filecomplete-json-sprites', (k, t, data) => {
      for (const [id, c] of Object.entries(data)) {
        if (!c || !c.file) continue
        if (id.startsWith('bg_') || id.startsWith('icon_')) this.load.image(id, `assets/${c.file}`)
        else this.load.spritesheet(id, `assets/${c.file}`, { frameWidth: c.frameWidth, frameHeight: c.frameHeight })
        if (c.staticFile) this.load.image(id + '_static', `assets/${c.staticFile}`)
      }
    })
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
      fontFamily: 'monospace', fontSize: 14, color: '#3a2060'
    }).setOrigin(0.5)

    // Progress bar track
    const barW = 400, barH = 6, barX = cx - barW / 2, barY = cy + 10
    this.add.rectangle(cx, barY, barW, barH, 0x1a0f2e)
    const bar = this.add.rectangle(barX, barY, 0, barH, 0xffc93b).setOrigin(0, 0.5)

    // Cycling message text
    const msgText = this.add.text(cx, cy + 36, '', {
      fontFamily: 'monospace', fontSize: 12, color: '#7a6a9a'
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
    for (const [id, c] of Object.entries(this.cache.json.get('sprites'))) {
      if (!c?.anims || !this.textures.exists(id)) continue
      for (const [name, [start, end]] of Object.entries(c.anims))
        this.anims.create({ key: `${id}:${name}`, frameRate: 6,
          frames: this.anims.generateFrameNumbers(id, { start, end }),
          repeat: name === 'idle' ? -1 : 0 })
    }
    this.scene.start('Login')
  }
}
