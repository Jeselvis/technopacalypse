// Who's in the gang and how they're holding up. A row of faces with HP bars that
// stays on the map; tap it for a page with everyone's numbers.
//
// Your HP comes from this browser's game state. Everyone else's comes from Ably
// presence, which HUD.js keeps up to date. Kevin is the exception: each browser
// plays its own Kevin, so the one shown here is yours. He isn't listed until he has
// turned up in chat (_kevinArrives in Map.js).

import { presence, GREENMAN } from './ably.js'
import { abilityText } from './heroCarousel.js'
import { keepTouches, make, openPhoneDialog } from './phoneDialog.js'
import { isTouch, pxPerCss } from './viewport.js'
import * as GS from './gameState.js'
import { myLook, lookOf, dressed, wearing, GREEN_MAN } from './outfit.js'

const KEVIN_ID = 'kevin-bot'

export default class PartyStrip {
  // scene: the Map. The strip hides while it sleeps and goes away when it stops.
  constructor(scene) {
    this._scene   = scene
    this._heroes  = scene.cache.json.get('heroes')
    this._sprites = scene.cache.json.get('sprites')
    this._members = []
    this._page    = null

    this._el = make('button', 'party-strip')
    this._el.setAttribute('aria-label', 'The gang: HP and stats')
    this._el.addEventListener('click', () => this._openPage())
    keepTouches(this._el)
    document.body.append(this._el)

    const draw = () => this.draw()
    const hide = () => this._el.classList.add('hidden')
    const show = () => this._el.classList.remove('hidden')
    GS.onChange(draw)
    scene.registry.events.on('outfit', draw)
    const unsubscribe = presence.on(members => { this._members = members; draw() })
    scene.events.on('sleep', hide)
    scene.events.on('wake', show)
    scene.events.once('shutdown', () => {
      GS.offChange(draw)
      scene.registry.events.off('outfit', draw)
      unsubscribe()
      scene.events.off('sleep', hide)
      scene.events.off('wake', show)
      this._el.remove()
    })
    draw()
  }

  // Nothing tappable may end up under the strip. On a phone it covers this much,
  // in canvas pixels: across the top when upright, the right corner when sideways.
  // Desktop has room to spare, so it counts as nothing there.
  area() {
    if (!isTouch()) return { left: 0, right: 0, bottom: 0 }
    const { left, right, bottom } = this._el.getBoundingClientRect()
    const k = pxPerCss(this._scene)
    return { left: left * k, right: right * k, bottom: bottom * k }
  }

  // Height to keep clear when upright
  headroom() { return this._upright() ? this.area().bottom : 0 }

  // Width to keep clear on the right when sideways
  sideroom() { return this._upright() || !isTouch() ? 0 : this._scene.scale.gameSize.width - this.area().left }

  _upright() {
    const { width, height } = this._scene.scale.gameSize
    return height > width
  }

  // ── Who's here ─────────────────────────────────────────────────────────────

  _people() {
    const { registry } = this._scene
    const myId   = registry.get('userId')
    const heroId = registry.get('heroId')
    const people = [this._person(wearing(registry) ? GREENMAN : 'you', heroId, GS.getHp(heroId), this._scene.traveling ? null : this._scene._nodeName(), GS.isPoisoned(heroId), myLook(registry, heroId))]

    // Someone who just rejoined is listed twice for a while. Keep the newest.
    const latest = {}
    for (const m of this._members) {
      if (m.clientId === myId || m.clientId === KEVIN_ID) continue
      if (!(latest[m.clientId]?.timestamp > m.timestamp)) latest[m.clientId] = m
    }
    for (const id of Object.keys(latest).sort()) {
      const { heroId, hp, location, poisoned } = latest[id].data ?? {}
      people.push(this._person(presence.name(latest[id].data) ?? 'somebody', heroId, hp, location, poisoned, lookOf(latest[id].data)))
    }

    if (!registry.get('kevinHere')) return people
    const kevin = this._person('Kevin', 'kevin', GS.getHp('kevin'), undefined, GS.isPoisoned('kevin'))
    kevin.where = GS.kevinLeft() ? 'went home' : GS.hasCow() ? 'with the cow' : 'with you'
    if (GS.kevinLeft()) kevin.status = 'had to deal with something'
    else if (kevin.hp > 0) kevin.status = "says he's fine"
    return [...people, kevin]
  }

  // look: whose picture to show, if not their hero's
  _person(name, heroId, hp, location, poisoned, look = heroId) {
    const hero = this._heroes.find(h => h.id === heroId)
    const pct  = hero && Number.isFinite(hp) ? Math.min(1, Math.max(0, hp / hero.hp)) : null
    const [mood, status] = !hero ? ['unknown', 'still picking a character'] : _condition(pct)
    return {
      name, hero, look, hp, pct, mood, status, poisoned,
      where: !hero || location === undefined ? '' : location ?? 'on the road'
    }
  }

  // ── Drawing ────────────────────────────────────────────────────────────────

  draw() {
    const people = this._people()
    const now = JSON.stringify(people)
    if (now === this._last) return   // game state changes often, usually not about this
    this._last = now

    const joined = this._el.childElementCount && this._el.childElementCount !== people.length
    this._el.replaceChildren(...people.map(p => {
      const cell = make('span', `ps-cell hp-${p.mood}${p.poisoned ? ' poisoned' : ''}`)
      cell.append(this._face(p), _bar(p), make('span', 'ps-name', p.name))
      return cell
    }))
    this._page?.replaceChildren(...people.map(p => this._card(p)))
    if (joined) this._scene.stripResized()
  }

  _face({ hero, look }) {
    const face = make('span', 'ps-face', hero ? '' : '?')
    if (hero) face.style.backgroundImage = `url("assets/${this._sprites[look].staticFile}")`
    return face
  }

  _openPage() {
    this._page = make('div', 'pd-party')
    this._page.append(...this._people().map(p => this._card(p)))
    const { el } = openPhoneDialog(this._scene, {
      title:    'The Gang Gets a Checkup',
      subtitle: 'nobody here is a doctor',
      body:     [this._page],
      actions:  [{ label: "We're Fine", kind: 'go', onTap: () => { this._page = null } }]
    })
    el.classList.add('pd-wide', 'pd-checkup')
  }

  _card(p) {
    const card = make('div', `pd-member hp-${p.mood}${p.poisoned ? ' poisoned' : ''}`)
    const info = make('div', 'pd-member-info')
    info.append(make('div', 'pd-item-name', p.name))
    if (p.hero && p.look !== GREEN_MAN && p.hero.name !== p.name) info.append(make('div', 'pd-item-desc', p.hero.name))
    info.append(make('div', 'pd-member-status', [p.status, p.poisoned && 'poisoned', p.where].filter(Boolean).join(' · ')))
    card.append(this._face(p), info)
    if (!p.hero) return card

    const hp = make('div', 'pd-member-hp')
    hp.append(_bar(p), make('span', '', `${p.pct === null ? '?' : Math.ceil(p.hp)}/${p.hero.hp} HP`))
    const { attack, speed, ability } = dressed(this._scene, p.hero, p.look)
    card.append(hp,
      make('div', 'pd-member-stats', `ATK ${attack} · SPD ${speed}`),
      make('div', 'pd-item-desc', `${ability.name}: ${abilityText(ability)}`))
    return card
  }
}

function _bar({ pct }) {
  const bar  = make('span', 'ps-bar')
  const fill = make('span', 'ps-fill')
  fill.style.width = `${(pct ?? 0) * 100}%`
  bar.append(fill)
  return bar
}

const STATUS = { down: 'on the floor', bad: 'basically dead', hurt: 'been better', good: 'fine' }

function _condition(pct) {
  if (pct === null) return ['unknown', 'nobody knows']
  const mood = GS.condition(pct)
  return [mood, STATUS[mood]]
}
