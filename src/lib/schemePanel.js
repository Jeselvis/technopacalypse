import { TAGS, setScheme, lockToDestination, clearScheme } from '../systems/SchemeSystem.js'

// Shows after vote resolves, before travel.
// 15s countdown — pick a tag or skip. Calls onDone(picked) when resolved.
// picked = true if a scheme was chosen, false if skipped/timed out.

const TAG_LABELS = {
  weird:      'Weird Idea',
  sneaky:     'The System',
  aggressive: 'Direct Action',
  defensive:  'Watch Each Other',
  selfish:    'Looking Out for #1',
}

const TAG_COLORS = {
  weird:      '#b6ff3b',
  sneaky:     '#3bf6ff',
  aggressive: '#ff4f6a',
  defensive:  '#ffc93b',
  selfish:    '#c93bff',
}

export default class SchemePanel {
  constructor(scene) {
    this.scene      = scene
    this._container = null
    this._timer     = null
    this._timerTxt  = null
    this.isOpen     = false
  }

  open(destinationId, onDone) {
    this._destroy()
    this.isOpen   = true
    this._onDone  = onDone
    this._destId  = destinationId
    this._render()

    // 15s countdown then auto-skip
    let remaining = 15
    this._timerTxt?.setText(`${remaining}s`)
    this._timer = this.scene.time.addEvent({
      delay: 1000, repeat: 14,
      callback: () => {
        remaining--
        this._timerTxt?.setText(`${remaining}s`)
        if (remaining <= 0) this._skip()
      }
    })
  }

  _render() {
    const { scene } = this
    this._container = scene.add.container(0, 0).setDepth(15)
    const objs = []

    const PW = 420, PH = 260, cx = 480, cy = 270

    // Dim
    const dim = scene.add.rectangle(0, 0, 960, 540, 0x000000, 0.5).setOrigin(0, 0)
    objs.push(dim)

    // Panel
    objs.push(scene.add.rectangle(cx, cy, PW, PH, 0x150c28).setStrokeStyle(1, 0x3a2060))

    // Header
    objs.push(scene.add.text(cx, cy - PH / 2 + 16, "THE GANG HAS A SCHEME", {
      fontFamily: 'monospace', fontSize: 13, color: '#ffc93b', fontStyle: 'bold'
    }).setOrigin(0.5, 0))

    objs.push(scene.add.text(cx, cy - PH / 2 + 34, "pick one or skip", {
      fontFamily: 'monospace', fontSize: 10, color: '#5a4a7a'
    }).setOrigin(0.5, 0))

    this._timerTxt = scene.add.text(cx + PW / 2 - 14, cy - PH / 2 + 14, '15s', {
      fontFamily: 'monospace', fontSize: 11, color: '#3a2a5a'
    }).setOrigin(1, 0)
    objs.push(this._timerTxt)

    // Tag buttons — 2 rows of 3 (5 tags + skip)
    const btnW = 120, btnH = 44, gap = 8
    const row1 = TAGS.slice(0, 3)
    const row2 = TAGS.slice(3)
    const rowY1 = cy - 28
    const rowY2 = cy + 10

    const startX1 = cx - (row1.length * btnW + (row1.length - 1) * gap) / 2
    const startX2 = cx - (row2.length * btnW + (row2.length - 1) * gap) / 2

    for (let i = 0; i < row1.length; i++) {
      objs.push(...this._tagBtn(row1[i], startX1 + i * (btnW + gap), rowY1, btnW, btnH))
    }
    for (let i = 0; i < row2.length; i++) {
      objs.push(...this._tagBtn(row2[i], startX2 + i * (btnW + gap), rowY2, btnW, btnH))
    }

    // Skip button
    const skipBtn = scene.add.text(cx, cy + PH / 2 - 8, 'skip — no scheme', {
      fontFamily: 'monospace', fontSize: 12, color: '#3a2a5a',
      padding: { x: 20, y: 12 }
    }).setOrigin(0.5, 1).setInteractive({ useHandCursor: true })
    skipBtn.on('pointerover', () => skipBtn.setColor('#7a6a9a'))
    skipBtn.on('pointerout',  () => skipBtn.setColor('#3a2a5a'))
    skipBtn.on('pointerdown', () => this._skip())
    objs.push(skipBtn)

    this._container.add(objs)
    this._container.setAlpha(0)
    scene.tweens.add({ targets: this._container, alpha: 1, duration: 150 })
  }

  _tagBtn(tag, x, y, w, h) {
    const { scene } = this
    const color   = TAG_COLORS[tag] ?? '#7a6a9a'
    const colorN  = parseInt(color.replace('#', ''), 16)
    const objs    = []

    const bg = scene.add.rectangle(x + w / 2, y + h / 2, w, h, 0x1a1035)
      .setStrokeStyle(1, colorN).setInteractive({ useHandCursor: true })
    const lbl = scene.add.text(x + w / 2, y + h / 2, TAG_LABELS[tag] ?? tag, {
      fontFamily: 'monospace', fontSize: 10, color
    }).setOrigin(0.5)

    bg.on('pointerover',  () => bg.setFillStyle(0x2a1a4a))
    bg.on('pointerout',   () => bg.setFillStyle(0x1a1035))
    bg.on('pointerdown',  () => this._pick(tag))
    objs.push(bg, lbl)
    return objs
  }

  _pick(tag) {
    setScheme([tag], this._destId)
    lockToDestination(this._destId)
    this._finish(true)
  }

  _skip() {
    clearScheme()
    this._finish(false)
  }

  _finish(picked) {
    this._timer?.remove()
    this._destroy()
    this._onDone?.(picked)
  }

  _destroy() {
    this._timer?.remove()
    this._container?.destroy()
    this._container = null
    this._timerTxt  = null
    this._timer     = null
    this.isOpen     = false
  }
}
