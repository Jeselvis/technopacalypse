import * as GS from './gameState.js'
import { calledNow } from './outfit.js'
import { collect as collectInstallation, setup as setupInstallation } from '../systems/InstallationSystem.js'
import { evaluate as evalEvents, applyChoiceEffects, shareEffects, shareInstallation, isWaiting } from '../systems/EventSystem.js'
import SocialEncounter from './socialEncounter.js'
import { hiddenSpotActions } from './socket.js'
import { inventoryActions } from './socket.js'
import { chat } from './ably.js'
import { saveSince, saveOutcome, spots } from './progress.js'
import { checkTransition } from '../systems/LocationSystem.js'
import ShopOverlay from './shopOverlay.js'
import paddysScreen from './paddysScreen.js'
import wildwoodScreen from './wildwoodScreen.js'
import alleyScreen from './alleyScreen.js'
import mallScreen from './mallScreen.js'
import suburbsScreen from './suburbsScreen.js'
import dairyScreen from './dairyScreen.js'
import bridgeScreen from './bridgeScreen.js'
import apartmentScreen from './apartmentScreen.js'
import { queueImage, queueFrames, frameKeys, frameFiles } from './assets.js'
import { backgroundOf, usualBackground } from './backgrounds.js'
import { isTouch, viewRect, COVER } from './viewport.js'
import { openPhoneDialog, make } from './phoneDialog.js'

// Desktop art panel — left side, full height
const IMG_W = 460
const IMG_H = 540

// Touch layout — art fills the page, with room for the title and buttons
const HEAD_H = 72
const FOOT_H = 88

// Moving backgrounds: how long each picture stays, and how long the next takes to fade in
const FRAME_MS = 2800
const FADE_MS  = 600

export default class LocationMap {
  constructor(scene) {
    this.scene      = scene
    this._container = null
    this._shopPanel = null
    this._confirmModal = null
    this._resultModal  = null
    this._shopOverlay      = new ShopOverlay(scene)
    this._socialEncounter  = new SocialEncounter()
    this.isOpen            = false
  }

  open(node) {
    this._destroy()
    this._node  = node
    this.isOpen = true
    this._render(node)
    this._loadArt(node)
  }

  close() {
    this._destroy()
    this.scene.events.emit('panel:closed')
  }

  // Something bigger is happening: drop everything, no event
  interrupt() {
    this._socialEncounter.close()
    this._destroy()
  }

  // Something is on screen that has to be dealt with first
  isBusy() { return this._socialEncounter.isOpen || !!this._resultModal?.active }

  refresh() {
    if (this._node) this.open(this._node)
  }

  // Screen changed shape — redraw the page, leave any open modal or shop alone
  relayout() {
    if (!this.isOpen) return
    this._container?.destroy()
    const before = this._bg
    this._render(this._node)
    if (this._bg !== before) this._loadArt(this._node)
  }

  // Something happened that may have changed what this place looks like
  refreshLook() {
    if (this.isOpen && backgroundOf(this._node) !== this._bg) this.relayout()
  }

  // Usually here already (Map fetches it in the background). If not, draw it in when it lands.
  _loadArt(node) {
    const { load, textures } = this.scene
    const key = this._bg
    const missing = frameKeys(this.scene, key).filter(k => !textures.exists(k))
    if (textures.exists(key) && !missing.length) return
    if (!textures.exists(key)) load.once('filecomplete-image-' + key, () => { if (this._node === node && this._bg === key) this.relayout() })
    for (const k of missing) load.once('filecomplete-image-' + k, () => { if (this._node === node) this._playArt() })
    queueImage(this.scene, key)
    queueFrames(this.scene, key)
    load.start()
  }

  // Fade between the location's pictures so the place looks alive. Does nothing until all of
  // them are here; the still picture shows until then.
  _playArt() {
    const { scene, _art: art, _area: area } = this
    const keys = frameKeys(scene, this._bg)
    if (!art?.active || art.playing || !keys.length || !keys.every(k => scene.textures.exists(k))) return
    art.playing = true

    const frames = keys.map(k => scene.add.image(area.x + area.w / 2, area.y + area.h / 2, k)
      .setDisplaySize(area.w, area.h).setAlpha(0))
    art.add(frames)

    let now = 0
    frames[0].setAlpha(1)
    const timer = scene.time.addEvent({ delay: FRAME_MS, loop: true, callback: () => {
      now = (now + 1) % frames.length
      // The old picture stays put underneath, so the page never dims
      art.bringToTop(frames[now].setAlpha(0))
      scene.tweens.add({ targets: frames[now], alpha: 1, duration: FADE_MS })
    } })
    art.once('destroy', () => timer.remove())
  }

  // Where the location art goes, in UI coordinates
  _artArea() {
    if (!isTouch()) return { x: 0, y: 0, w: IMG_W, h: IMG_H }
    const v = viewRect(this.scene)
    if (v.h > v.w) {
      const head = HEAD_H + this.scene.partyStrip.headroom()
      const room = v.h - head - FOOT_H
      const h    = Math.min(v.w * 1.5, room)   // art is 2:3
      const w    = h / 1.5
      return { x: v.x + (v.w - w) / 2, y: v.y + head + (room - h) / 2, w, h }
    }
    const w = Math.min(v.h * IMG_W / IMG_H, v.w * 0.55)
    const x = Math.min((v.w - w) / 2, v.w - this.scene.partyStrip.sideroom() - w)   // clear of the party strip
    return { x: v.x + Math.max(0, x), y: v.y, w, h: v.h }
  }

  // ── Render ──────────────────────────────────────────────────────────────────

  _render(node) {
    const { scene } = this
    this._container = scene.add.container(0, 0).setDepth(10)
    const objs  = []
    const touch = isTouch()
    const view  = viewRect(scene)
    const area  = this._area = this._artArea()
    const midX  = area.x + area.w / 2
    const midY  = area.y + area.h / 2
    const top   = view.y + scene.partyStrip.headroom()

    // Backdrop — click outside image area to close.
    // On touch the location is a full page: only the button leaves, so a stray thumb can't.
    const backdrop = scene.add.rectangle(480, 270, COVER, COVER, touch ? 0x0d0716 : 0x000000, touch ? 1 : 0.55)
      .setInteractive()
    if (!touch) backdrop.on('pointerdown', () => this.close())
    objs.push(backdrop)

    // Background image or dark fill, with the moving pictures on top once they're loaded
    const art = this._art = scene.add.container(0, 0)
    objs.push(art)
    this._bg = backgroundOf(node)
    // A changed background may still be loading. Show the usual one until it's here.
    const bgKey = [this._bg, usualBackground(node)].find(k => scene.textures.exists(k))
    if (bgKey) {
      const img = scene.add.image(midX, midY, bgKey)
        .setDisplaySize(area.w, area.h)
      art.add(img)
    } else {
      art.add(scene.add.rectangle(midX, midY, area.w, area.h, 0x0d0716))
    }
    this._playArt()

    // Panel absorber — blocks backdrop from firing on clicks within the panel area
    const absorber = scene.add.zone(midX, midY, area.w, area.h).setInteractive()
    absorber.on('pointerdown', (p) => p.event.stopPropagation())
    objs.push(absorber)

    // Location name
    objs.push(scene.add.text(view.x + 16, top + 14, node.name, {
      fontFamily: 'monospace', fontSize: touch ? 22 : 16, color: '#ffc93b', fontStyle: 'bold'
    }).setShadow(1, 1, '#000', 3))

    // State badge
    const state = GS.getLocationState(node.id)
    const { text: badgeTxt, color: badgeColor } = _stateBadge(node, state)
    objs.push(scene.add.text(view.x + 16, top + (touch ? 42 : 36), badgeTxt, {
      fontFamily: 'monospace', fontSize: touch ? 14 : 10, color: badgeColor
    }).setShadow(1, 1, '#000', 2))

    // Hotspots
    const hotspots = this._visibleHotspots(node)
    for (const hs of hotspots) {
      objs.push(...this._buildHotspot(hs, node))
    }

    // Secret hotspot zones — always invisible, never become visible dots.
    // Tap fires the event immediately. No dot is ever shown.
    // Players share the location in chat. The secret is the spot, not just the content.
    for (const hs of node.hotspots?.filter(h => h.hidden && _isOpened(h)) ?? []) {
      const hx = area.x + hs.hx * area.w
      const hy = area.y + hs.hy * area.h
      const zone = scene.add.zone(hx, hy, 56, 56).setInteractive()
      zone.on('pointerdown', (p) => {
        p.event.stopPropagation()
        this._doDiscover(hs, node)
      })
      objs.push(zone)
    }

    // Hit the Road — always at bottom (beside the art on a sideways phone)
    const leaveX = touch && view.w > view.h ? (area.x + area.w + view.x + view.w) / 2 : midX
    const leaveBtn = scene.add.text(leaveX, view.y + view.h - 20, 'Hit the Road', touch ? {
      fontFamily: 'monospace', fontSize: 16, color: '#c8b8e8',
      backgroundColor: '#2a1a4a', padding: { x: 16, y: 16 }
    } : {
      fontFamily: 'monospace', fontSize: 13, color: '#8a7aaa'
    }).setOrigin(0.5, 1).setInteractive({ useHandCursor: true })
      .setShadow(1, 1, '#000', 2)
    leaveBtn.on('pointerover', () => leaveBtn.setColor('#ffc93b'))
    leaveBtn.on('pointerout',  () => leaveBtn.setColor('#8a7aaa'))
    leaveBtn.on('pointerdown', (p) => { p.event.stopPropagation(); this.close() })
    objs.push(leaveBtn)

    this._container.add(objs)
    this._container.setAlpha(0)
    scene.tweens.add({ targets: this._container, alpha: 1, duration: 180 })
  }

  // ── Hotspot filtering ────────────────────────────────────────────────────────

  _visibleHotspots(node) {
    const hotspots    = node.hotspots ?? []
    const state       = GS.getLocationState(node.id)
    const install     = GS.getInstallations()[node.id]
    const isCleared   = state === 'cleared' || state === 'controlled'
    const hasInstall  = !!install

    return hotspots.filter(hs => {
      if (hs.hidden) return false  // hidden hotspots never become visible dots
      if (!_isOpened(hs)) return false
      if (hs.condition === 'hasInstallation'  && !hasInstall)  return false
      if (hs.condition === 'locationCleared'  && !isCleared)   return false
      if (hs.action === 'install' && hasInstall) return false
      return true
    })
  }

  // ── Hotspot rendering ────────────────────────────────────────────────────────

  _buildHotspot(hs, node) {
    const { scene, _area: area } = this
    const touch = isTouch()
    const objs = []
    const hx = area.x + hs.hx * area.w
    const hy = area.y + hs.hy * area.h

    // Pulsing dot (visual only)
    const dot = scene.add.circle(hx, hy, 7, 0xffc93b).setStrokeStyle(2, 0xffffff)
    const ring = scene.add.circle(hx, hy, 7, 0xffc93b, 0).setStrokeStyle(1.5, 0xffc93b)
    scene.tweens.add({
      targets: ring, scaleX: 2.2, scaleY: 2.2, alpha: 0,
      duration: 1000, repeat: -1,
      onRepeat: () => ring.setScale(1).setAlpha(1)
    })

    // Label — above dot
    const label = hs.action === 'explore' && isWaiting(node.id) ? `${hs.label} (!)` : hs.label
    const lbl = scene.add.text(hx, hy - 14, label, {
      fontFamily: 'monospace', fontSize: touch ? 15 : 10, color: '#ffc93b'
    }).setOrigin(0.5, 1).setShadow(1, 1, '#000', 3)
    if (touch) {
      lbl.setStroke('#0d0716', 4)
      const half = lbl.width / 2 + 4
      lbl.x = Math.min(Math.max(hx, area.x + half), area.x + area.w - half)
    }

    // Large invisible hit zone — comfortable touch, and the label counts too
    const hitZone = (touch ? scene.add.zone(hx, hy - 10, 84, 76) : scene.add.zone(hx, hy, 48, 48)).setInteractive({ useHandCursor: true })
    hitZone.on('pointerover', () => { dot.setFillStyle(0xffffff); lbl.setColor('#ffffff') })
    hitZone.on('pointerout',  () => { dot.setFillStyle(0xffc93b); lbl.setColor('#ffc93b') })
    hitZone.on('pointerdown', (p) => { p.event.stopPropagation(); this._onHotspotClick(hs, node) })

    objs.push(ring, dot, lbl, hitZone)
    return objs
  }

  // ── Hotspot click ────────────────────────────────────────────────────────────

  _onHotspotClick(hs, node) {
    if (hs.action === 'shop')       { this._shopOverlay.open(node); return }
    if (hs.action === 'atmosphere') {
      const screens = { paddy: paddysScreen, wildwood: wildwoodScreen, alley: alleyScreen, mall: mallScreen, suburbs: suburbsScreen, dairy: dairyScreen, bridge: bridgeScreen, apartment: apartmentScreen }
      screens[node.id]?.open(frameFiles(this.scene, backgroundOf(node)))
      return
    }
    if (hs.action === 'collect')  { this._doCollect(node); return }
    if (hs.action === 'explore')  { this._doExplore(node); return }
    if (hs.action === 'discover') { this._doDiscover(hs, node); return }
    if (hs.action === 'rest' || hs.action === 'install') { this._showConfirm(hs, node); return }
    // Any other action: fully config-driven via onAction event in events.json
    this._doEventAction(hs, node)
  }

  _doExplore(node) {
    // Close location panel, open scheme panel — scheme tags color the encounter
    this.close()
    this.scene.schemePanel.open(node, (picked) => {
      this._resolveExplore(node, picked)
    })
  }

  async _resolveExplore(node, schemePicked) {
    GS.setActiveScheme({ tags: [schemePicked], resolveAt: node.id })
    const context     = { nodeId: node.id, schemeTag: schemePicked, heroId: this.scene.registry.get('heroId'), forGang: [] }
    const before      = GS.lootNow()
    const sceneEvents = await evalEvents('onExplore', context)
    this.play(node, sceneEvents, context, saveSince(before))
  }

  // Something happened here, from stirring things up, an item or a hotspot: let the player
  // choose if there's a choice, then show it.
  // context.forGang: effects friends here get too. saved: done when what it won or lost is saved.
  play(node, sceneEvents, context, saved) {
    const socialEvent = sceneEvents.find(e => e.type === 'social_encounter')
    if (socialEvent) {
      const news = sceneEvents.filter(e => e.type !== 'social_encounter')
      this._socialEncounter.open(socialEvent, choiceEffects => {
        const before  = GS.lootNow()   // a friend may have gone shopping while you were deciding
        const outcome = applyChoiceEffects(choiceEffects, context)
        // The choice led to another one (next_event)
        if (outcome.some(e => e.type === 'social_encounter'))
          return this.play(node, [...news, ...outcome], context, Promise.all([saved, saveSince(before)]))
        this._finish(node, [...news, ...outcome], Promise.all([saved, saveSince(before)]))
        shareEffects(node.id, context.forGang)
      })
      return
    }
    this._finish(node, sceneEvents, saved)
    shareEffects(node.id, context.forGang)
  }

  // Say what happened, then start the fight if it came to that
  _finish(node, sceneEvents, saved) {
    this._tellGang(sceneEvents)

    // Fights fetch the party's things, so they have to wait until those are saved
    const boss  = sceneEvents.find(e => e.type === 'trigger_boss')
    const brawl = sceneEvents.find(e => e.type === 'encounter')
    const next  = boss  ? () => saved.then(() => this.scene.startBoss(boss.bossId))
                : brawl ? () => saved.then(() => this.scene.startBrawl(brawl))
                : null

    this.open(node)
    if (sceneEvents.some(e => e.type === 'dialog' || e.type === 'notify')) {
      this._showEventResult(sceneEvents, node.name, null, next && { label: "it's on", go: next })
    } else next?.()
  }

  // What happened when the gang got here
  showArrival(sceneEvents) {
    const news = sceneEvents.map(e => e.type !== 'return_event' ? e
      : { type: 'notify', text: `${e.title}. ${e.amount > 0 ? `+$${e.amount}` : 'no earnings.'}` })
    if (news.some(e => e.type === 'dialog' || e.type === 'notify')) this._showEventResult(news, this._node.name)
  }

  // You won the fight you started. Here's what you got out of it.
  showSpoils(effects) {
    const before      = GS.lootNow()
    const context     = { nodeId: this._node.id, forGang: [] }
    const sceneEvents = applyChoiceEffects(effects, context)
    saveSince(before)
    shareEffects(context.nodeId, context.forGang)
    this._tellGang(sceneEvents)
    this._showEventResult(sceneEvents, this._node.name)
  }

  // Friends only see their own screen, so the story goes in the chat
  _tellGang(sceneEvents) {
    if (!this.scene.registry.get('roomCode')) return
    const heroes = this.scene.cache.json.get('heroes')
    for (const { speaker, text } of sceneEvents.filter(e => e.type === 'dialog')) {
      const hero = heroes.find(h => h.id === speaker)
      const { id, name } = calledNow(this.scene.registry, hero?.id, hero?.name ?? speaker)
      chat.narrate(name, text, id)
    }
  }

  // ── Confirm modal ────────────────────────────────────────────────────────────

  _showConfirm(hs, node) {
    this._confirmModal?.destroy()
    const { scene } = this

    if (isTouch()) {
      this._confirmModal = openPhoneDialog(scene, {
        title: hs.confirm?.title ?? hs.label,
        body:  [make('div', 'pd-line', hs.confirm?.body)],
        actions: [
          { label: 'Do it.', kind: 'go', onTap: () => this._executeAction(hs, node) },
          { label: 'Never mind.' }
        ]
      })
      return
    }

    const modal     = scene.add.container(0, 0).setDepth(12)
    const cx = 480, cy = 270, mw = 400, mh = 180

    const dim = scene.add.rectangle(480, 270, COVER, COVER, 0x000000, 0.5).setInteractive()
    const bg  = scene.add.rectangle(cx, cy, mw, mh, 0x150c28).setStrokeStyle(1, 0xffc93b)

    const title = scene.add.text(cx, cy - mh / 2 + 18, hs.confirm?.title ?? hs.label, {
      fontFamily: 'monospace', fontSize: 14, color: '#ffc93b', fontStyle: 'bold'
    }).setOrigin(0.5, 0)

    const body = scene.add.text(cx, cy - mh / 2 + 42, hs.confirm?.body ?? '', {
      fontFamily: 'monospace', fontSize: 11, color: '#7a6a9a',
      wordWrap: { width: 360 }, align: 'center'
    }).setOrigin(0.5, 0)

    // Confirm button
    const confirmBtn = scene.add.text(cx - 60, cy + mh / 2 - 10, 'Do it.', {
      fontFamily: 'monospace', fontSize: 14, color: '#b6ff3b',
      padding: { x: 16, y: 12 }
    }).setOrigin(0.5, 1).setInteractive({ useHandCursor: true })
    confirmBtn.on('pointerover', () => confirmBtn.setColor('#ffc93b'))
    confirmBtn.on('pointerout',  () => confirmBtn.setColor('#b6ff3b'))
    confirmBtn.on('pointerdown', (p) => {
      p.event.stopPropagation()
      modal.destroy()
      this._confirmModal = null
      this._executeAction(hs, node)
    })

    // Cancel button
    const cancelBtn = scene.add.text(cx + 60, cy + mh / 2 - 10, 'Never mind.', {
      fontFamily: 'monospace', fontSize: 14, color: '#8a7aaa',
      padding: { x: 16, y: 12 }
    }).setOrigin(0.5, 1).setInteractive({ useHandCursor: true })
    cancelBtn.on('pointerover', () => cancelBtn.setColor('#ffc93b'))
    cancelBtn.on('pointerout',  () => cancelBtn.setColor('#8a7aaa'))
    cancelBtn.on('pointerdown', (p) => { p.event.stopPropagation(); modal.destroy(); this._confirmModal = null })
    dim.on('pointerdown', () => { modal.destroy(); this._confirmModal = null })

    modal.add([dim, bg, title, body, confirmBtn, cancelBtn])
    modal.setAlpha(0)
    scene.tweens.add({ targets: modal, alpha: 1, duration: 150 })
    this._confirmModal = modal
  }

  // ── Action execution ──────────────────────────────────────────────────────────

  async _executeAction(hs, node) {
    const before = GS.lootNow()
    switch (hs.action) {
      case 'rest': {
        const cost = hs.cost ?? 20
        if (!GS.spendGold(cost)) { this.refresh(); return }
        saveSince(before)
        GS.healParty(hs.healAmount ?? 60)
        shareEffects(node.id, [{ type: 'heal_party', amount: hs.healAmount ?? 60 }])
        GS.endBuffs('next_rest')
        this.refresh()
        break
      }
      case 'install': {
        if (await setupInstallation(node.id, hs.installType)) {
          checkTransition(node.id, 'gang_controls')
          shareInstallation(node.id)
          saveSince(before)
        }
        this.refresh()
        break
      }
    }
  }

  async _doEventAction(hs, node) {
    const context     = { nodeId: node.id, hotspotId: hs.id, action: hs.action, visit: this.scene._tripId, heroId: this.scene.registry.get('heroId') }
    const sceneEvents = await evalEvents('onAction', context)
    if (sceneEvents.length) this.play(node, sceneEvents, { ...context, forGang: [] }, Promise.resolve())   // evaluate saved it
    else this.refresh()
  }

  async _doDiscover(hs, node) {
    if (this._discovering) return
    this._discovering = true

    const area = this._area
    // Ghost dot flash — 500ms fade to hint something is here
    const hx = area.x + hs.hx * area.w
    const hy = area.y + hs.hy * area.h
    const ghost = this.scene.add.circle(hx, hy, 7, 0xffffff, 0.6).setDepth(12)
    this.scene.tweens.add({ targets: ghost, alpha: 0, duration: 500, onComplete: () => ghost.destroy() })

    const context     = { nodeId: node.id, hotspotId: hs.id, visit: this.scene._tripId }
    const baseEvents  = await evalEvents('onDiscover', context)

    // Drain any payload loaded by other events (load_hidden_spot effect)
    const payload = GS.getHiddenSpotPayload(hs.id)
    let payloadEvents = []
    if (payload) {
      const before = GS.lootNow()
      const found  = payload.source && 'found:' + payload.source
      GS.clearHiddenSpotPayload(hs.id)
      hiddenSpotActions.clear(hs.id)
      payloadEvents = applyChoiceEffects(payload.effects, context)
      saveOutcome({ id: found, once: !!found }, before)
      if (found) {
        GS.spotFound(found)
        spots.share(found)
      }
      if (payload.notify) payloadEvents.unshift({ type: 'notify', text: payload.notify })
    }

    const all = [...payloadEvents, ...baseEvents]
    if (all.some(e => e.type === 'social_encounter')) {
      this._discovering = false
      this.play(node, all, { ...context, heroId: this.scene.registry.get('heroId'), forGang: [] }, Promise.resolve())   // evaluate saved it
      return
    }
    this._showEventResult(all, hs.label ?? node.name, () => { this._discovering = false })
  }

  // next: { label, go }, what closing this leads to, if not back to the location
  _showEventResult(sceneEvents, title, onClose, next) {
    const { scene } = this
    const finish   = () => { onClose?.(); if (next) next.go(); else this.refresh() }
    const itemDefs = scene.cache.json.get('items') ?? {}
    const say      = n => n.itemId ? n.text.replace(n.itemId, itemDefs[n.itemId]?.name ?? n.itemId) : n.text
    const dialogs  = sceneEvents.filter(e => e.type === 'dialog')
    const notifies = sceneEvents.filter(e => e.type === 'notify' || e.type === 'return_event')
    const hasContent = dialogs.length > 0 || notifies.length > 0

    if (isTouch()) {
      const body = dialogs.flatMap(d => [
        make('div', 'pd-speaker', calledNow(scene.registry, d.speaker).name),
        make('div', 'pd-line', `"${d.text}"`)
      ])
      body.push(...notifies.map(n => make('div', 'pd-gain', say(n))))
      this._resultModal = openPhoneDialog(scene, {
        title:   title ?? this._node?.name,
        body:    hasContent ? body : [make('div', 'pd-line', 'nothing. absolutely nothing.')],
        actions: [{ label: next?.label ?? 'done', kind: next ? 'danger' : 'go', onTap: finish }]
      })
      return
    }

    const close = () => { modal.destroy(); finish() }

    const modal  = scene.add.container(0, 0).setDepth(13)
    const titleH = title ? 28 : 0
    const contentH = hasContent ? dialogs.length * 54 + notifies.length * 24 : 30
    const cx = 480, cy = 270, mw = 460, mh = 80 + titleH + contentH

    const dim = scene.add.rectangle(480, 270, COVER, COVER, 0x000000, 0.6).setInteractive()
    // dim does NOT close — must use X or Done
    const bg  = scene.add.rectangle(cx, cy, mw, mh, 0x0d0714).setStrokeStyle(1, 0xffc93b)
    const objs = [dim, bg]

    // X button top-right
    const xBtn = scene.add.text(cx + mw / 2 - 8, cy - mh / 2 + 8, '✕', {
      fontFamily: 'monospace', fontSize: 16, color: '#5a4a7a', padding: { x: 10, y: 8 }
    }).setOrigin(1, 0).setInteractive({ useHandCursor: true })
    xBtn.on('pointerover', () => xBtn.setColor('#ffc93b'))
    xBtn.on('pointerout',  () => xBtn.setColor('#5a4a7a'))
    xBtn.on('pointerdown', close)
    objs.push(xBtn)

    let y = cy - mh / 2 + 18
    if (title) {
      objs.push(scene.add.text(cx, y, title.toUpperCase(), {
        fontFamily: 'monospace', fontSize: 10, color: '#ffc93b',
        fontStyle: 'bold', letterSpacing: 3
      }).setOrigin(0.5, 0))
      y += titleH
    }

    if (hasContent) {
      for (const d of dialogs) {
        objs.push(scene.add.text(cx, y, `${calledNow(scene.registry, d.speaker).name}:`, {
          fontFamily: 'monospace', fontSize: 11, color: '#ffc93b', fontStyle: 'bold'
        }).setOrigin(0.5, 0))
        y += 16
        objs.push(scene.add.text(cx, y, `"${d.text}"`, {
          fontFamily: 'monospace', fontSize: 11, color: '#c8b8e8',
          wordWrap: { width: mw - 48 }, align: 'center'
        }).setOrigin(0.5, 0))
        y += 38
      }
      for (const n of notifies) {
        objs.push(scene.add.text(cx, y, say(n), {
          fontFamily: 'monospace', fontSize: 11, color: '#b6ff3b'
        }).setOrigin(0.5, 0))
        y += 22
      }
    }

    const doneBtn = scene.add.text(cx, cy + mh / 2 - 10, `[ ${next?.label ?? 'done'} ]`, {
      fontFamily: 'monospace', fontSize: 13, color: '#7a6a9a', padding: { x: 16, y: 10 }
    }).setOrigin(0.5, 1).setInteractive({ useHandCursor: true })
    doneBtn.on('pointerover', () => doneBtn.setColor('#ffc93b'))
    doneBtn.on('pointerout',  () => doneBtn.setColor('#7a6a9a'))
    doneBtn.on('pointerdown', close)
    objs.push(doneBtn)

    modal.add(objs)
    modal.setAlpha(0)
    scene.tweens.add({ targets: modal, alpha: 1, duration: 150 })
    this._resultModal = modal
  }

  async _doCollect(node) {
    const before = GS.lootNow()
    const { amount, items, event } = await collectInstallation(node.id)
    saveSince(before)
    if (event) this._showReturnEvent(event, amount, items)
    else this.refresh()
  }

  // ── Return event modal ────────────────────────────────────────────────────────

  _showReturnEvent({ title, text }, amount, items = []) {
    const { scene }  = this
    const itemDefs   = scene.cache.json.get('items') ?? {}
    const itemNames  = items.map(id => itemDefs[id]?.name ?? id)
    const hasItems   = itemNames.length > 0

    if (isTouch()) {
      const body = [
        make('div', 'pd-line', text),
        make('div', amount > 0 ? 'pd-gain' : 'pd-loss', amount > 0 ? `+$${amount}` : 'no earnings')
      ]
      if (hasItems) body.push(make('div', 'pd-gain', `found: ${itemNames.join(', ')}`))
      this._resultModal = openPhoneDialog(scene, {
        title, body,
        actions: [{ label: 'ok', kind: 'go', onTap: () => this.refresh() }]
      })
      return
    }

    const mh         = 190 + (hasItems ? 24 : 0)
    const modal      = scene.add.container(0, 0).setDepth(12)
    const cx = 480, cy = 270

    const dim = scene.add.rectangle(480, 270, COVER, COVER, 0x000000, 0.65).setInteractive()
    const bg  = scene.add.rectangle(cx, cy, 420, mh, 0x150c28).setStrokeStyle(1, 0xffc93b)
    const top = cy - mh / 2

    const objs = [dim, bg,
      scene.add.text(cx, top + 18, title, {
        fontFamily: 'monospace', fontSize: 14, color: '#ffc93b', fontStyle: 'bold'
      }).setOrigin(0.5, 0),
      scene.add.text(cx, top + 44, text, {
        fontFamily: 'monospace', fontSize: 11, color: '#7a6a9a',
        wordWrap: { width: 380 }, align: 'center'
      }).setOrigin(0.5, 0),
      scene.add.text(cx, top + mh - 54,
        amount > 0 ? `+$${amount}` : 'no earnings',
        { fontFamily: 'monospace', fontSize: 13, color: amount > 0 ? '#b6ff3b' : '#ff4f6a' }
      ).setOrigin(0.5),
    ]

    if (hasItems) {
      objs.push(scene.add.text(cx, top + mh - 34,
        `found: ${itemNames.join(', ')}`,
        { fontFamily: 'monospace', fontSize: 11, color: '#b6ff3b' }
      ).setOrigin(0.5))
    }

    const okBtn = scene.add.text(cx, top + mh - 14, '[ ok ]', {
      fontFamily: 'monospace', fontSize: 13, color: '#8a7aaa'
    }).setOrigin(0.5, 1).setInteractive({ useHandCursor: true })
    okBtn.on('pointerover', () => okBtn.setColor('#ffc93b'))
    okBtn.on('pointerout',  () => okBtn.setColor('#8a7aaa'))
    okBtn.on('pointerdown', () => { modal.destroy(); this.refresh() })
    dim.on('pointerdown',   () => { modal.destroy(); this.refresh() })
    objs.push(okBtn)

    modal.add(objs)
    modal.setAlpha(0)
    scene.tweens.add({ targets: modal, alpha: 1, duration: 150 })
  }

  // ── Shop ──────────────────────────────────────────────────────────────────────

  _openShop(node) {
    this._shopPanel?.destroy()
    const { scene }   = this
    const state       = GS.getLocationState(node.id)
    const itemDefs    = scene.cache.json.get('items') ?? {}
    const shopIds     = _getShopIds(node, state)
    const returned    = GS.getLocationItems(node.id)
      .map(e => ({ ...e, ...(itemDefs[e.id] ?? { name: e.id }), isReturn: true }))
    const allRows     = [...shopIds.map(id => ({ id, ...(itemDefs[id] ?? { name: id, cost: 99 }) })), ...returned]

    const SW = 300, SX = IMG_W + 8, SY = 56
    const SH = 48 + (returned.length ? 24 : 0) + allRows.length * 70

    this._shopPanel = scene.add.container(0, 0).setDepth(11)
    const objs = []

    objs.push(
      scene.add.rectangle(SX + SW / 2, SY + SH / 2, SW, SH, 0x0f0820).setStrokeStyle(1, 0x2a1a4a),
      scene.add.text(SX + 14, SY + 14, 'Shop', { fontFamily: 'monospace', fontSize: 14, color: '#ffc93b', fontStyle: 'bold' })
    )
    const closeBtn = scene.add.text(SX + SW - 8, SY + 8, '✕', {
      fontFamily: 'monospace', fontSize: 18, color: '#8a7aaa',
      padding: { x: 10, y: 8 }
    }).setOrigin(1, 0).setInteractive({ useHandCursor: true })
    closeBtn.on('pointerover', () => closeBtn.setColor('#ffc93b'))
    closeBtn.on('pointerout',  () => closeBtn.setColor('#8a7aaa'))
    closeBtn.on('pointerdown', () => { this._shopPanel?.destroy(); this._shopPanel = null })
    objs.push(closeBtn)

    let rowOffset = 46
    if (returned.length) {
      objs.push(scene.add.text(SX + 14, SY + rowOffset, 'found here:', {
        fontFamily: 'monospace', fontSize: 10, color: '#8a7aaa', fontStyle: 'italic'
      }))
      rowOffset += 20
    }

    for (const item of allRows) {
      const rowY   = SY + rowOffset
      const price  = item.isReturn
        ? (item.sellPrices?.[node.id] ?? Math.floor((item.cost ?? 20) * 0.6))
        : (item.cost ?? 0)
      const canBuy = GS.getGold() >= price
      const iconKey = item.icon ?? ('icon_' + item.id)
      const iconX  = SX + 18 + 20
      const textX  = SX + 18 + 48

      objs.push(scene.add.rectangle(SX + SW / 2, rowY + 32, SW - 16, 62, 0x150c28)
        .setStrokeStyle(1, item.isReturn ? 0x2a3a1a : 0x1a1035))
      if (scene.textures.exists(iconKey)) {
        objs.push(scene.add.image(iconX, rowY + 31, iconKey).setDisplaySize(40, 40))
      }
      objs.push(
        scene.add.text(textX, rowY + 8, item.name ?? item.id, {
          fontFamily: 'monospace', fontSize: 12, color: item.isReturn ? '#b6ff3b' : '#ffc93b'
        }),
        scene.add.text(textX, rowY + 26, item.description ?? '', {
          fontFamily: 'monospace', fontSize: 10, color: '#8a7aaa', wordWrap: { width: SW - 80 - 48 }
        }),
        scene.add.text(SX + SW - 14, rowY + 10, `$${price}`, {
          fontFamily: 'monospace', fontSize: 11, color: canBuy ? '#b6ff3b' : '#5a3a3a'
        }).setOrigin(1, 0)
      )
      if (canBuy) {
        const lbl = item.isReturn ? 'TAKE' : 'BUY'
        const btn = scene.add.text(SX + SW - 14, rowY + 58, lbl, {
          fontFamily: 'monospace', fontSize: 11, color: '#b6ff3b',
          padding: { x: 8, y: 4 }
        }).setOrigin(1, 1).setInteractive({ useHandCursor: true })
        btn.on('pointerover', () => btn.setColor('#ffc93b'))
        btn.on('pointerout',  () => btn.setColor('#b6ff3b'))
        btn.on('pointerdown', () => {
          if (item.isReturn) inventoryActions.buyback(item.id, price, node.id)
          else               inventoryActions.buy(item.id, price, node.id)
          this._openShop(node)
        })
        objs.push(btn)
      }
      rowOffset += 70
    }

    this._shopPanel.add(objs)
  }

  // ── Cleanup ───────────────────────────────────────────────────────────────────

  _destroy() {
    this._container?.destroy()
    this._shopPanel?.destroy()
    this._confirmModal?.destroy()
    this._resultModal?.destroy()
    this._shopOverlay?.close()
    this._container    = null
    this._shopPanel    = null
    this._confirmModal = null
    this._resultModal  = null
    this.isOpen        = false
    this._node         = null
  }
}

// ── Helpers ───────────────────────────────────────────────────────────────────

// Some hotspots are only there once the party has opened them up
function _isOpened(hs) { return !hs.opened || GS.isOpen(hs.opened) }

function _stateBadge(node, state) {
  if (state === 'controlled') return { text: '★  Controlled', color: '#ffc93b' }
  if (state === 'cleared')    return { text: '✓  Cleared',    color: '#b6ff3b' }
  if (node.type === 'boss')   return { text: '⚠  Boss Lair',  color: '#ff4f6a' }
  if (node.type === 'town')   return { text: 'Town',          color: '#7a6a9a' }
  return { text: 'Field', color: '#7a6a9a' }
}

function _getShopIds(node, state) {
  const ids = [...(node.shop ?? [])]
  if (node.id === 'dairy' && (state === 'cleared' || state === 'controlled')) {
    for (const id of ['milk_jar', 'cream_brick', 'lactose_potion']) {
      if (!ids.includes(id)) ids.push(id)
    }
  }
  return ids
}
