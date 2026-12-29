import { tallSheets } from './lib/assets.js'

// Makes a character from sprites.json, or a labelled box if there's no art yet.
export function makeActor(scene, id, x, y) {
  const c = scene.cache.json.get('sprites')[id]
  const scale = c.scale || 1
  const staticKey = id + '_static'
  const feetY = y + (c.frameHeight || 64) * scale * 0.5
  const sw = (c.frameWidth || 64) * scale * 0.6
  const shadow = scene.add.ellipse(x, feetY, sw, sw * 0.25, 0x000000, 0.3)
  shadow._offsetY = feetY - y
  let s
  if (scene.textures.exists(id)) {
    s = scene.add.sprite(x, feetY, id).setOrigin(0.5, 1).setScale(scale).setFlipX(!!c.flip)
  } else if (scene.textures.exists(staticKey)) {
    // Only the standing picture is loaded, e.g. in the hero picker
    s = scene.add.sprite(x, feetY, staticKey).setOrigin(0.5, 1).setScale(scale).setFlipX(!!c.flip)
  } else {
    const boss = id === 'milk', w = boss ? 300 : 90, h = boss ? 250 : 90, key = 'ph_' + id
    if (!scene.textures.exists(key)) {
      const g = scene.make.graphics({ add: false })
      g.fillStyle(boss ? 0xd8cf8a : 0xff3fa4).fillRoundedRect(0, 0, w, h, 14).generateTexture(key, w, h)
      g.destroy()
    }
    s = scene.add.sprite(x, feetY, key).setOrigin(0.5, 1)
    s.label = scene.add.text(x, y, id, { fontFamily: 'monospace', fontSize: 16, color: '#000' }).setOrigin(.5).setDepth(5)
  }
  s.shadow = shadow
  s.artScale = s.baseScale = scale
  // Placeholder boxes have no frame size to match
  s.frameH = s.label ? null : c.frameHeight
  s.tall = tallSheets(id, c)
  play(s, id, 'idle')
  return s
}

// Size a character to `k` times its sprites.json scale
export function resizeActor(s, k) {
  s.baseScale = s.artScale * k
  s.shadow.setScale(k)
  matchFrame(s)
}

// Resize a character and stand it at (x, feetY), shadow included
export function placeActor(s, x, feetY, k) {
  resizeActor(s, k)
  s.setPosition(x, feetY)
  s.shadow.setPosition(x, feetY)
  s.label?.setPosition(x, feetY - s.displayHeight / 2)
}

// Some standing pictures were saved bigger than the animation frames. Draw every
// picture at the height of one frame, so nobody changes size between moves.
// Sheets listed in `heights` are taller on purpose and keep their size.
function matchFrame(s) {
  const h = s.tall[s.texture.key] ? s.frameH : s.frame.realHeight
  s.setScale(s.baseScale * (s.frameH ? s.frameH / h : 1))
  centreBody(s)
}

// Some frames are wider than others. Keep the body you bump into in the middle.
export function centreBody(s) {
  if (s.body) s.body.offset.x = (s.frame.realWidth - s.body.sourceWidth) / 2
}

export function play(s, id, anim) {
  if (anim === 'idle') {
    s.stop()
    if (s.scene.textures.exists(id + '_static')) s.setTexture(id + '_static')
    else if (s.scene.textures.exists(id)) { s.setTexture(id); s.setFrame(0) }
    matchFrame(s)
    return
  }
  const key = `${id}:${anim}`
  if (!s.scene.anims.exists(key)) return
  // Phaser auto-switches texture via each frame's textureKey — no manual setTexture needed
  s.play(key)
  matchFrame(s)
  // Only when this one ends: a hit cut short by dying must not stand them back up
  if (anim !== 'defeated')
    s.once('animationcomplete-' + key, () => play(s, id, 'idle'))
}
export function background(scene, id) {
  if (scene.textures.exists(id)) scene.add.image(480, 270, id).setDisplaySize(960, 540)
}
