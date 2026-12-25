import Phaser from 'phaser'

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
    this.load.once('filecomplete-json-sprites', (k, t, data) => {
      for (const [id, c] of Object.entries(data)) {
        if (!c || !c.file) continue
        if (id.startsWith('bg_') || id.startsWith('icon_') || id.startsWith('portrait_') || !c.frameWidth)
          this.load.image(id, `assets/${c.file}`)
        else this.load.spritesheet(id, `assets/${c.file}`, { frameWidth: c.frameWidth, frameHeight: c.frameHeight })
        if (c.staticFile) this.load.image(id + '_static', `assets/${c.staticFile}`)
        if (c.deadFile)   this.load.spritesheet(id + '_dead', `assets/${c.deadFile}`, { frameWidth: c.frameWidth, frameHeight: c.frameHeight })
        if (c.altFile)    this.load.spritesheet(id + '_alt',  `assets/${c.altFile}`,  { frameWidth: c.frameWidth, frameHeight: c.frameHeight })
        if (c.walkFile)        this.load.spritesheet(id + '_walk',         `assets/${c.walkFile}`,        { frameWidth: c.frameWidth, frameHeight: c.frameHeight })
        if (c.walkRightFile)   this.load.spritesheet(id + '_walk_right',   `assets/${c.walkRightFile}`,   { frameWidth: c.frameWidth, frameHeight: c.frameHeight })
        if (c.attackRightFile) this.load.spritesheet(id + '_attack_right', `assets/${c.attackRightFile}`, { frameWidth: c.frameWidth, frameHeight: c.frameHeight })
        if (c.moves) for (const mv of c.moves)
          this.load.spritesheet(id + '_' + mv.id, `assets/${mv.file}`, { frameWidth: c.frameWidth, frameHeight: c.frameHeight })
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
    for (const [id, c] of Object.entries(this.cache.json.get('sprites'))) {
      if (!c?.anims || !this.textures.exists(id)) continue
      for (const [name, [start, end]] of Object.entries(c.anims))
        this.anims.create({ key: `${id}:${name}`, frameRate: 6,
          frames: this.anims.generateFrameNumbers(id, { start, end }),
          // mob flag: all anims loop (attack loops while in range)
          repeat: (name === 'idle' || c.mob) ? -1 : 0 })
      // Walk anim (looped) — mobs and any character with walkFile
      if (c.walkFile && this.textures.exists(id + '_walk'))
        this.anims.create({ key: `${id}:walk`, frameRate: 8,
          frames: this.anims.generateFrameNumbers(id + '_walk', { start: 0, end: (c.walkFrames ?? 8) - 1 }),
          repeat: -1 })
      // Walk-right anim — asymmetric mobs with dedicated right-facing walk sheet
      if (c.walkRightFile && this.textures.exists(id + '_walk_right'))
        this.anims.create({ key: `${id}:walk_right`, frameRate: 8,
          frames: this.anims.generateFrameNumbers(id + '_walk_right', { start: 0, end: (c.walkFrames ?? 8) - 1 }),
          repeat: -1 })
      // Death anim — use deadFrames if set, default 8
      if (c.deadFile && this.textures.exists(id + '_dead'))
        this.anims.create({ key: `${id}:defeated`, frameRate: 6,
          frames: this.anims.generateFrameNumbers(id + '_dead', { start: 0, end: (c.deadFrames ?? 8) - 1 }),
          repeat: 0 })
      // Right-facing attack sheet
      if (c.attackRightFile && this.textures.exists(id + '_attack_right'))
        this.anims.create({ key: `${id}:attack_right`, frameRate: 6,
          frames: this.anims.generateFrameNumbers(id + '_attack_right', { start: 0, end: 7 }),
          repeat: 0 })
      // Alt attack on separate texture
      if (c.altFile && this.textures.exists(id + '_alt'))
        this.anims.create({ key: `${id}:attack2`, frameRate: 6,
          frames: this.anims.generateFrameNumbers(id + '_alt', { start: 0, end: 7 }),
          repeat: 0 })
      // Multi-move boss attack sheets
      if (c.moves) for (const mv of c.moves) {
        if (!this.textures.exists(id + '_' + mv.id)) continue
        this.anims.create({ key: `${id}:${mv.id}`, frameRate: 6,
          frames: this.anims.generateFrameNumbers(id + '_' + mv.id, { start: 0, end: 7 }),
          repeat: 0 })
      }
    }
    this.scene.start('Login')
  }
}
