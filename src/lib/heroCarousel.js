// Hero picker: one hero per slide, swipe/arrow to browse, pick button to confirm.
// DOM overlay on top of the Select scene. Shows on all screen sizes; CSS handles layout.

export default class HeroCarousel {
  // heroes: rows from heroes.json. sprites: sprites.json. onPick(heroId)
  constructor(heroes, sprites, onPick) {
    this._index = 0

    this._el = document.createElement('div')
    this._el.className = 'hero-carousel'
    this._el.innerHTML = `
      <div class="hc-header">
        <div class="hc-titles">
          <div class="hc-game-title">TECHPOCALYPSE</div>
          <div class="hc-subtitle">choose your problem</div>
        </div>
        <div class="hc-nav">
          <button class="hc-arrow" data-step="-1" aria-label="Previous character">‹</button>
          <div class="hc-dots">${heroes.map(() => '<span class="hc-dot"></span>').join('')}</div>
          <button class="hc-arrow" data-step="1" aria-label="Next character">›</button>
        </div>
      </div>
      <div class="hc-track">
        ${heroes.map(h => _slide(h, sprites[h.id])).join('')}
      </div>
      <button class="btn hc-pick">My Problem Now</button>
    `
    document.body.appendChild(this._el)

    // Phaser also listens on window, so a swipe here would pick whichever hero
    // is sitting underneath on the canvas. Keep touches to ourselves.
    for (const type of ['touchstart', 'touchmove', 'touchend', 'mousedown', 'mouseup'])
      this._el.addEventListener(type, e => e.stopPropagation(), { passive: true })

    this._track  = this._el.querySelector('.hc-track')
    this._dots   = [...this._el.querySelectorAll('.hc-dot')]
    this._arrows = [...this._el.querySelectorAll('.hc-arrow')]

    // The browser does the swiping (CSS scroll snap) — just follow along
    this._track.addEventListener('scroll', () => {
      const w = this._track.clientWidth
      if (w) this._setIndex(Math.round(this._track.scrollLeft / w))
    })
    this._arrows.forEach(btn => btn.addEventListener('click', () => {
      this._track.scrollTo({
        left: (this._index + Number(btn.dataset.step)) * this._track.clientWidth,
        behavior: 'smooth'
      })
    }))
    this._el.querySelector('.hc-pick').addEventListener('click', () => onPick(heroes[this._index].id))

    // Keyboard navigation on desktop
    this._onKey = e => {
      if (e.key === 'ArrowLeft')  this._track.scrollTo({ left: (this._index - 1) * this._track.clientWidth, behavior: 'smooth' })
      else if (e.key === 'ArrowRight') this._track.scrollTo({ left: (this._index + 1) * this._track.clientWidth, behavior: 'smooth' })
      else if (e.key === 'Enter') onPick(heroes[this._index].id)
    }
    window.addEventListener('keydown', this._onKey)

    // Rotating changes the slide width — stay on the same hero
    this._resize = new ResizeObserver(() => {
      this._track.scrollLeft = this._index * this._track.clientWidth
    })
    this._resize.observe(this._track)

    this._setIndex(0)
  }

  _setIndex(i) {
    this._index = Math.max(0, Math.min(i, this._dots.length - 1))
    this._dots.forEach((dot, n) => dot.classList.toggle('active', n === this._index))
    this._arrows[0].disabled = this._index === 0
    this._arrows[1].disabled = this._index === this._dots.length - 1
  }

  destroy() {
    this._resize.disconnect()
    window.removeEventListener('keydown', this._onKey)
    this._el.remove()
  }
}

function _slide(h, sprite) {
  return `
    <div class="hc-slide">
      <div class="hc-art"><img src="assets/${sprite.staticFile}" alt="" draggable="false" /></div>
      <div class="hc-info">
        <div class="hc-name">${h.name}</div>
        <div class="hc-desc">${h.description}</div>
        <div class="hc-bars">
          ${_bar('HP',  h.hp,     510)}
          ${_bar('ATK', h.attack, 105)}
          ${_bar('SPD', h.speed,  200)}
        </div>
        <div class="hc-ability"><b>${h.ability.name}</b> — ${abilityText(h.ability)}</div>
      </div>
    </div>
  `
}

function _bar(label, val, max) {
  const pct = Math.round(val / max * 100)
  return `<div class="hc-bar-row">
    <span class="hc-bar-label">${label}</span>
    <div class="hc-bar-track"><div class="hc-bar-fill" style="width:${pct}%"></div></div>
    <span class="hc-bar-num">${val}</span>
  </div>`
}

export function abilityText({ damage, heal, selfDamage }) {
  const parts = []
  if (damage)     parts.push(`${damage[0]}–${damage[1]} damage`)
  if (heal)       parts.push(`heals ${heal}`)
  if (selfDamage) parts.push(`costs you ${selfDamage} HP`)
  return parts.join(', ')
}
