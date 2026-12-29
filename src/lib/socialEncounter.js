import { keepTouches } from './phoneDialog.js'

export default class SocialEncounter {
  constructor() {
    this._el      = null
    this._onChoice = null
  }

  open(encounterData, onChoice) {
    this._destroy()
    this._onChoice = onChoice
    this._render(encounterData)
  }

  get isOpen() { return !!this._el }

  close() {
    this._destroy()
  }

  _render({ portrait, speakerName, text, choices }) {
    const src = portrait ? `assets/${portrait}.webp` : null

    this._el = document.createElement('div')
    this._el.className = 'se-overlay'
    this._el.innerHTML = `
      <div class="se-inner">
        ${src ? `
          <div class="se-portrait-wrap">
            <img class="se-portrait" src="${src}" alt="" />
          </div>` : ''}
        <div class="se-content">
          ${speakerName ? `<div class="se-speaker">${speakerName}</div>` : ''}
          ${text        ? `<div class="se-text">${speakerName ? `"${text}"` : text}</div>` : ''}
          <div class="se-choices">
            ${choices.map((c, i) =>
              `<button class="se-choice" data-idx="${i}">${c.label}</button>`
            ).join('')}
          </div>
        </div>
      </div>
    `

    keepTouches(this._el)
    document.body.appendChild(this._el)

    this._el.querySelectorAll('.se-choice').forEach(btn => {
      btn.addEventListener('click', () => {
        const choice = choices[parseInt(btn.dataset.idx)]
        const onChoice = this._onChoice   // _destroy clears it
        this._destroy()
        onChoice?.(choice.effects ?? [])
      })
    })

    requestAnimationFrame(() => this._el?.classList.add('se-visible'))
  }

  _destroy() {
    this._el?.remove()
    this._el      = null
    this._onChoice = null
  }
}
