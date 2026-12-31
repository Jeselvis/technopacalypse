// Atmosphere screen for any location — crossfades scene frames like the shop does with Artemis.

import { keepTouches } from './phoneDialog.js'

export default class LocationScreen {
  constructor(frames, captions) {
    this._frames   = frames
    this._captions = captions
    this._el       = null
    this._frameIdx = 0
    this._front    = 'a'
    this._frameTimer = null
    this._snapTimer  = null
    this._capIdx   = 0
    this._capTimer = null
    this._escHandler = null
  }

  // frames: what the place looks like now, if that has changed
  open(frames) {
    if (this._el) { this.close(); return }
    if (frames?.length) this._frames = frames
    this._render()
  }

  close() {
    clearInterval(this._frameTimer)
    clearInterval(this._capTimer)
    clearTimeout(this._snapTimer)
    this._frameTimer = this._snapTimer = this._capTimer = null
    if (this._escHandler) {
      window.removeEventListener('keydown', this._escHandler)
      this._escHandler = null
    }
    this._el?.remove()
    this._el = null
  }

  _render() {
    this._el = document.createElement('div')
    this._el.className = 'loc-screen'
    keepTouches(this._el)
    this._el.innerHTML = `
      <img class="loc-frame loc-frame-a" id="loc-frame-a" src="${this._frames[0]}" alt="" />
      <img class="loc-frame loc-frame-b" id="loc-frame-b" src="${this._frames[1]}" alt="" aria-hidden="true" />
      <div class="loc-caption" id="loc-cap">${this._captions[0]}</div>
      <button class="loc-close" id="loc-close">✕</button>
    `

    this._frames.forEach(src => { const i = new Image(); i.src = src })

    document.body.appendChild(this._el)
    requestAnimationFrame(() => this._el?.classList.add('loc-visible'))

    this._el.querySelector('#loc-close').addEventListener('click', () => this.close())
    this._escHandler = e => { if (e.key === 'Escape') this.close() }
    window.addEventListener('keydown', this._escHandler)

    this._startFrameCycle()
    this._startCaptions()
  }

  _startFrameCycle() {
    this._frameIdx = 0
    this._front    = 'a'

    this._frameTimer = setInterval(() => {
      const fa = document.getElementById('loc-frame-a')
      const fb = document.getElementById('loc-frame-b')
      if (!fa || !fb) { clearInterval(this._frameTimer); return }

      this._frameIdx = (this._frameIdx + 1) % this._frames.length
      const incoming = this._front === 'a' ? fb : fa
      const outgoing = this._front === 'a' ? fa : fb
      this._front    = this._front === 'a' ? 'b' : 'a'

      incoming.src              = this._frames[this._frameIdx]
      incoming.style.zIndex     = '3'
      incoming.style.opacity    = '0'
      incoming.style.transition = 'none'
      requestAnimationFrame(() => requestAnimationFrame(() => {
        incoming.style.transition = 'opacity 0.6s ease'
        incoming.style.opacity    = '1'
      }))

      this._snapTimer = setTimeout(() => {
        outgoing.style.transition = 'none'
        outgoing.style.opacity    = '0'
        outgoing.style.zIndex     = '1'
        incoming.style.zIndex     = '2'
      }, 650)
    }, 2800)
  }

  _startCaptions() {
    this._capIdx = 0
    this._capTimer = setInterval(() => {
      const el = document.getElementById('loc-cap')
      if (!el) return
      el.style.opacity = '0'
      setTimeout(() => {
        this._capIdx = (this._capIdx + 1) % this._captions.length
        el.textContent = this._captions[this._capIdx]
        el.style.opacity = '0.5'
      }, 500)
    }, 6000)
  }
}
