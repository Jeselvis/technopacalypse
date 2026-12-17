import Phaser from 'phaser'
export default class Boot extends Phaser.Scene {
  constructor() { super('Boot') }
  preload() {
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
