import { TAGS, setScheme, lockToDestination, clearScheme } from '../systems/SchemeSystem.js'
import { isTouch, COVER } from './viewport.js'
import { openPhoneDialog, make, makeButton } from './phoneDialog.js'

const TAG_LABELS = {
  weird:      'wildcard, bitches!',
  sneaky:     "i'm playing both sides",
  aggressive: 'i am untethered and my rage knows no bounds!',
  defensive:  'i provided security. i kept everybody safe.',
  selfish:    'i am a golden god!',
}

const TAG_DESC = {
  weird:      'random item or random disaster — paladin decides',
  sneaky:     'free stuff, bonus gold, usually no fighting',
  aggressive: 'more fights, more loot — somebody is taking damage',
  defensive:  'party heals, usually no fighting',
  selfish:    'one character gets massive buffs — everyone else gets nothing',
}

const TAG_COLORS = {
  weird:      '#b6ff3b',
  sneaky:     '#3bf6ff',
  aggressive: '#ff4f6a',
  defensive:  '#ffc93b',
  selfish:    '#c93bff',
}

const SECONDS = 15

export default class SchemePanel {
  constructor(scene) {
    this.scene      = scene
    this._container = null
    this._timer     = null
    this._timerBar  = null
    this._descTxt   = null
    this._tagBgs    = {}
    this._selected  = TAGS[0]
    this.isOpen     = false
  }

  open(node, onDone) {
    this._destroy()
    this.isOpen    = true
    this._onDone   = onDone
    this._destId   = node.id ?? node
    this._nodeName = node.name ?? null
    this._selected = TAGS[0]
    if (isTouch()) this._renderPhone()
    else this._render()

    let remaining = SECONDS
    this._timer = this.scene.time.addEvent({
      delay: 1000, repeat: SECONDS - 1,
      callback: () => {
        remaining--
        this._phoneTimer?.(remaining)
        if      (remaining <= 5)  this._timerBar?.setFillStyle(0xff4f6a)
        else if (remaining <= 10) this._timerBar?.setFillStyle(0xffc93b)
        if (remaining <= 0) this._timeout()
      }
    })
  }

  // Phones: full screen. There's no hover on a phone, so every angle shows its description.
  _renderPhone() {
    const schemes = make('div', 'pd-schemes')
    for (const tag of TAGS) {
      const btn = makeButton({
        label: TAG_LABELS[tag] ?? tag,
        note:  TAG_DESC[tag],
        kind:  tag === this._selected ? 'default' : '',
        onTap: () => this._pick(tag)
      })
      btn.style.setProperty('--tag', TAG_COLORS[tag])
      schemes.append(btn)
    }

    const bar   = make('div', 'pd-timer-bar')
    const track = make('div', 'pd-timer')
    track.append(bar)

    this._container = openPhoneDialog(this.scene, {
      title:    "what's the angle?",
      subtitle: this._nodeName ? `stirring things up at ${this._nodeName}` : 'the gang has a scheme',
      body:     [schemes],
      actions:  [{ label: 'cancel — stay here', onTap: () => this._cancel() }]
    })
    this._container.el.classList.add('pd-wide')
    this._container.el.querySelector('.pd-head').append(track)

    // Each step slides over the next second, so aim for where the clock will be by then
    this._phoneTimer = remaining => {
      bar.style.width = `${Math.max(0, remaining - 1) / SECONDS * 100}%`
      if      (remaining <= 5)  bar.style.background = 'var(--danger)'
      else if (remaining <= 10) bar.style.background = 'var(--gold)'
    }
    requestAnimationFrame(() => this._phoneTimer?.(SECONDS))
  }

  _render() {
    const { scene } = this
    this._container = scene.add.container(0, 0).setDepth(15)
    const objs = []

    const PW = 480, PH = 330, cx = 480, cy = 270
    const BAR_W = PW - 32
    const top = cy - PH / 2

    // Dim
    objs.push(scene.add.rectangle(480, 270, COVER, COVER, 0x000000, 0.55))

    // Panel
    objs.push(scene.add.rectangle(cx, cy, PW, PH, 0x150c28).setStrokeStyle(1, 0x5a3a90))

    // Header — location name if available
    const locationLine = this._nodeName
      ? `STIRRING THINGS UP AT ${this._nodeName.toUpperCase()}`
      : 'THE GANG HAS A SCHEME'
    objs.push(scene.add.text(cx, top + 16, locationLine, {
      fontFamily: 'monospace', fontSize: 12, color: '#ffc93b', fontStyle: 'bold'
    }).setOrigin(0.5, 0))

    objs.push(scene.add.text(cx, top + 34, 'what\'s the angle?', {
      fontFamily: 'monospace', fontSize: 10, color: '#8a7aaa'
    }).setOrigin(0.5, 0))

    // Tag buttons — 2 rows, wider to fit quote labels
    const btnW = 144, btnH = 60, gap = 8
    const row1 = TAGS.slice(0, 3)
    const row2 = TAGS.slice(3)
    const rowY1 = top + 58
    const rowY2 = top + 128

    const startX1 = cx - (row1.length * btnW + (row1.length - 1) * gap) / 2
    const startX2 = cx - (row2.length * btnW + (row2.length - 1) * gap) / 2

    for (let i = 0; i < row1.length; i++) {
      objs.push(...this._tagBtn(row1[i], startX1 + i * (btnW + gap), rowY1, btnW, btnH))
    }
    for (let i = 0; i < row2.length; i++) {
      objs.push(...this._tagBtn(row2[i], startX2 + i * (btnW + gap), rowY2, btnW, btnH))
    }

    // Description area — updates on hover
    this._descTxt = scene.add.text(cx, top + 204, '', {
      fontFamily: 'monospace', fontSize: 10, color: '#9a8aba',
      wordWrap: { width: PW - 40 }, align: 'center'
    }).setOrigin(0.5, 0)
    objs.push(this._descTxt)

    // Cancel button
    const cancelBtn = scene.add.text(cx, top + PH - 42, 'cancel — stay here', {
      fontFamily: 'monospace', fontSize: 11, color: '#6a5a8a',
      padding: { x: 20, y: 10 }
    }).setOrigin(0.5, 0).setInteractive({ useHandCursor: true })
    cancelBtn.on('pointerover', () => cancelBtn.setColor('#9a8aba'))
    cancelBtn.on('pointerout',  () => cancelBtn.setColor('#6a5a8a'))
    cancelBtn.on('pointerdown', () => this._cancel())
    objs.push(cancelBtn)

    // Timer bar bg
    const barY = top + PH - 14
    objs.push(scene.add.rectangle(cx, barY, BAR_W, 7, 0x2a1a4a).setOrigin(0.5, 0.5))

    // Timer bar fg — shrinks from right to left over 15s
    this._timerBar = scene.add.rectangle(cx - BAR_W / 2, barY, BAR_W, 7, 0xb6ff3b).setOrigin(0, 0.5)
    objs.push(this._timerBar)
    scene.tweens.add({ targets: this._timerBar, displayWidth: 0, duration: 15000, ease: 'Linear' })

    this._container.add(objs)
    this._container.setAlpha(0)
    scene.tweens.add({ targets: this._container, alpha: 1, duration: 150 })

    // Highlight default selection after buttons are created
    this._updateSelection()
  }

  _tagBtn(tag, x, y, w, h) {
    const { scene } = this
    const color  = TAG_COLORS[tag] ?? '#7a6a9a'
    const colorN = parseInt(color.replace('#', ''), 16)
    const objs   = []

    const bg = scene.add.rectangle(x + w / 2, y + h / 2, w, h, 0x1a1035)
      .setStrokeStyle(1.5, colorN).setInteractive({ useHandCursor: true })
    const lbl = scene.add.text(x + w / 2, y + h / 2, TAG_LABELS[tag] ?? tag, {
      fontFamily: 'monospace', fontSize: 10, color,
      wordWrap: { width: w - 14 }, align: 'center'
    }).setOrigin(0.5)

    this._tagBgs[tag] = bg

    bg.on('pointerover', () => {
      bg.setFillStyle(0x2a1a4a)
      this._descTxt?.setText(TAG_DESC[tag] ?? '')
    })
    bg.on('pointerout', () => {
      bg.setFillStyle(tag === this._selected ? 0x2a1a50 : 0x1a1035)
      this._descTxt?.setText(TAG_DESC[this._selected] ?? '')
    })
    bg.on('pointerdown', () => this._pick(tag))
    objs.push(bg, lbl)
    return objs
  }

  _updateSelection() {
    for (const [tag, bg] of Object.entries(this._tagBgs)) {
      const color  = TAG_COLORS[tag] ?? '#7a6a9a'
      const colorN = parseInt(color.replace('#', ''), 16)
      if (tag === this._selected) {
        bg.setFillStyle(0x2a1a50).setStrokeStyle(2.5, colorN)
      } else {
        bg.setFillStyle(0x1a1035).setStrokeStyle(1.5, colorN)
      }
    }
    this._descTxt?.setText(TAG_DESC[this._selected] ?? '')
  }

  _pick(tag) {
    this._selected = tag
    this._updateSelection()
    setScheme([tag], this._destId)
    lockToDestination(this._destId)
    this._finish(true)
  }

  _timeout() {
    // Pick the currently-highlighted default scheme and travel
    if (this._selected) {
      setScheme([this._selected], this._destId)
      lockToDestination(this._destId)
    }
    this._finish(true)
  }

  _cancel() {
    this._timer?.remove()
    clearScheme()
    this._fadeAndClose(false)
  }

  _finish(callOnDone) {
    this._timer?.remove()
    this._timer = null
    this._fadeAndClose(callOnDone)
  }

  _fadeAndClose(callOnDone) {
    const picked  = this._selected
    const c       = this._container
    const onDone  = this._onDone
    this._container = null
    this._timerBar  = null
    this._descTxt   = null
    this._tagBgs    = {}
    this.isOpen     = false
    if (this._phoneTimer) {
      this._phoneTimer = null
      c?.destroy()
      if (callOnDone) onDone?.(picked)
    } else if (c) {
      this.scene.tweens.add({
        targets: c, alpha: 0, duration: 200,
        onComplete: () => { c.destroy(); if (callOnDone) onDone?.(picked) }
      })
    } else {
      if (callOnDone) onDone?.(picked)
    }
  }

  _destroy() {
    this._timer?.remove()
    this._container?.destroy()
    this._container = null
    this._phoneTimer = null
    this._timerBar  = null
    this._descTxt   = null
    this._timer     = null
    this._tagBgs    = {}
    this.isOpen     = false
  }
}
