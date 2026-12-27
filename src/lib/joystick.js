// Virtual joystick + attack button for Field.js
// Desktop: hold + drag on base to steer, right-click anywhere to attack
// Mobile:  left thumb joystick, right thumb attack button
// Falls back to colored shapes if sprites aren't loaded yet

import { isTouch } from './viewport.js'

const DESKTOP = {
  baseR:  62, knobR: 22,
  btnR:   30, btnOffset: 24,  // px right of base edge
}
const MOBILE = {
  baseR:  88, knobR: 36,
  btnR:   52,
}

export default class Joystick {
  constructor(scene, { onMove, onAttack }) {
    this._scene    = scene
    this._onMove   = onMove
    this._onAttack = onAttack
    this._grabbed  = false
    this._ptrId    = null
    this._mobile   = isTouch()

    const cfg      = this._mobile ? MOBILE : DESKTOP
    this._baseR    = cfg.baseR
    this._knobR    = cfg.knobR
    this._btnR     = cfg.btnR
    this._cx       = 0
    this._cy       = 0
    this._ax       = 0
    this._ay       = 0

    this._build()
    this._bindInput()
  }

  // Call from Field._layoutUI — positions knob + button to match current screen
  layout(v) {
    const pad  = this._mobile ? 24 : 18
    const cx   = v.x + this._baseR + pad
    const cy   = v.y + v.h - this._baseR - pad - (this._mobile ? 16 : 0)
    this._cx   = cx
    this._cy   = cy

    this._base.setPosition(cx, cy)
    this._knob.setPosition(cx, cy)

    // Attack button: mobile = bottom-right; desktop = right of base
    const ax = this._mobile
      ? v.x + v.w - this._btnR - pad
      : cx + this._baseR + DESKTOP.btnOffset + this._btnR
    const ay = this._mobile ? cy : cy
    this._ax = ax
    this._ay = ay
    this._btn.setPosition(ax, ay)
  }

  // ── Build sprites (falls back to geometry if textures not loaded) ───────────

  _build() {
    const { _scene: s, _baseR: br, _knobR: kr, _btnR: btnR, _mobile: mob } = this
    const depth = 50

    if (s.textures.exists('joystick_base')) {
      this._base = s.add.image(0, 0, 'joystick_base')
        .setDisplaySize(br * 2.4, br * 2.4).setAlpha(0.88).setDepth(depth)
    } else {
      this._base = s.add.circle(0, 0, br, 0x1a0f2e, 0.75)
        .setStrokeStyle(2, 0x5a4a7a).setDepth(depth)
    }

    if (s.textures.exists('joystick_knob')) {
      this._knob = s.add.image(0, 0, 'joystick_knob')
        .setDisplaySize(kr * 2, kr * 2).setDepth(depth + 1)
    } else {
      this._knob = s.add.circle(0, 0, kr, 0x7a6a9a, 0.95)
        .setStrokeStyle(2, 0xb6ff3b).setDepth(depth + 1)
    }

    const btnSize = mob ? btnR * 2 : btnR * 2.2
    if (s.textures.exists('attack_btn_idle')) {
      this._btn = s.add.image(0, 0, 'attack_btn_idle')
        .setDisplaySize(btnSize, btnSize).setDepth(depth)
    } else {
      this._btn = s.add.circle(0, 0, btnR, 0x7a0000, 0.9)
        .setStrokeStyle(2, 0xff4f6a).setDepth(depth)
    }

    // Label on fallback button
    if (!s.textures.exists('attack_btn_idle')) {
      this._btnLbl = s.add.text(0, 0, mob ? 'ATK' : 'RMB', {
        fontFamily: 'monospace', fontSize: 10, color: '#ff4f6a'
      }).setOrigin(0.5).setDepth(depth + 1)
    }
  }

  // ── Input binding ───────────────────────────────────────────────────────────

  _bindInput() {
    const s = this._scene

    // Suppress browser default behaviours on the canvas
    if (!this._mobile) {
      s.input.mouse?.disableContextMenu()

      // Prevent text selection and default drag behaviour
      s.game.canvas.addEventListener('mousedown',    e => e.preventDefault(), { passive: false })
      s.game.canvas.addEventListener('contextmenu',  e => e.preventDefault(), { passive: false })
      s.game.canvas.addEventListener('selectstart',  e => e.preventDefault(), { passive: false })
      s.game.canvas.addEventListener('dragstart',    e => e.preventDefault(), { passive: false })
      this._canvasListeners = true
    }

    s.input.on('pointerdown', ptr => {
      // Attack: desktop = right-click (button 2) anywhere; mobile = touch inside btn zone
      const isAttack = this._mobile
        ? Math.hypot(ptr.x - this._ax, ptr.y - this._ay) <= this._btnR * 1.3
        : ptr.button === 2
      if (isAttack) { this._triggerAttack(); return }

      // Joystick grab: left button, inside base zone, only one grab at a time
      if (!this._grabbed && ptr.button !== 2) {
        const dist = Math.hypot(ptr.x - this._cx, ptr.y - this._cy)
        if (dist <= this._baseR * 1.4) {
          this._grabbed = true
          this._ptrId   = ptr.id
          this._updateKnob(ptr.x, ptr.y)
        }
      }
    })

    s.input.on('pointermove', ptr => {
      if (this._grabbed && ptr.id === this._ptrId) {
        this._updateKnob(ptr.x, ptr.y)
      }
    })

    s.input.on('pointerup', ptr => {
      if (ptr.id === this._ptrId) {
        this._grabbed = false
        this._ptrId   = null
        this._springBack()
      }
    })

    // Also spring back if pointer leaves the canvas (desktop only)
    if (!this._mobile) {
      s.game.canvas.addEventListener('mouseleave', () => {
        if (this._grabbed) { this._grabbed = false; this._ptrId = null; this._springBack() }
      })
    }
  }

  _updateKnob(px, py) {
    const dx  = px - this._cx
    const dy  = py - this._cy
    const len = Math.hypot(dx, dy)
    const max = this._baseR * 0.82

    const kx = len > max ? (dx / len) * max : dx
    const ky = len > max ? (dy / len) * max : dy

    this._knob.setPosition(this._cx + kx, this._cy + ky)
    this._btnLbl?.setPosition(this._ax, this._ay)

    this._onMove?.({ dx: kx / max, dy: ky / max })
  }

  _springBack() {
    this._onMove?.({ dx: 0, dy: 0 })
    this._scene.tweens.add({
      targets: this._knob,
      x: this._cx, y: this._cy,
      duration: 160, ease: 'Back.Out'
    })
  }

  _triggerAttack() {
    this._onAttack?.()

    // Button press visual
    if (this._scene.textures.exists('attack_btn_pressed')) {
      this._btn.setTexture('attack_btn_pressed')
      this._scene.time.delayedCall(130, () => {
        if (this._btn?.active) this._btn.setTexture('attack_btn_idle')
      })
    } else {
      this._scene.tweens.add({
        targets: this._btn, scaleX: 0.82, scaleY: 0.82,
        duration: 55, yoyo: true
      })
    }
  }

  destroy() {
    // Clean up canvas event listeners if we added them
    if (this._canvasListeners) {
      const c = this._scene.game.canvas
      c.removeEventListener('mousedown',   e => e.preventDefault())
      c.removeEventListener('contextmenu', e => e.preventDefault())
      c.removeEventListener('selectstart', e => e.preventDefault())
      c.removeEventListener('dragstart',   e => e.preventDefault())
    }
    this._base?.destroy()
    this._knob?.destroy()
    this._btn?.destroy()
    this._btnLbl?.destroy()
  }
}
