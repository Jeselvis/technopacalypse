import Phaser from 'phaser'
import { chat, votes, presence, inventory as ablyInventory, battle as ablyBattle, places, gang } from '../lib/ably.js'
import { restoreProgress, spots, saveEvent, tellRoom } from '../lib/progress.js'
import { fetchInventory } from '../lib/api.js'
import { newFight, announce, watchFights } from '../lib/fieldNet.js'
import { setChatRoomCode, setChatHero, kevinMessage, KEVIN_ID } from '../lib/chatPanel.js'
import LocationMap from '../lib/locationMap.js'
import InventoryPanel from '../lib/inventoryPanel.js'
import PartyStrip from '../lib/partyStrip.js'
import SchemePanel from '../lib/schemePanel.js'
import { evaluate as evalEvents, applyEffectsRaw } from '../systems/EventSystem.js'
import { initReactiveEvents, refillHiddenSpots } from '../systems/EventBus.js'
import { hiddenSpotActions } from '../lib/socket.js'
import { checkTransition } from '../systems/LocationSystem.js'
import { tick as installTick } from '../systems/InstallationSystem.js'
import { queueImage, queueStatic, queueFrames, queueField } from '../lib/assets.js'
import { backgroundOf } from '../lib/backgrounds.js'
import { showLoading } from '../lib/loadingScreen.js'
import { openPhoneDialog, make } from '../lib/phoneDialog.js'
import * as GS from '../lib/gameState.js'
import { isTouch, useScreenCanvas, useBaseCanvas, viewRect, centerUiCamera, pxPerCss, BASE_W, BASE_H } from '../lib/viewport.js'
import { getLeg, standAt, restoreSpot } from '../lib/whereabouts.js'
import { showIn, isOver } from '../lib/fieldNet.js'
import { fetchBattle } from '../lib/api.js'
import { onBack } from '../lib/ably.js'
import { GREEN_MAN, myLook, lookOf, calledNow } from '../lib/outfit.js'

const NODE_R   = 10
const COLORS   = { town: 0xffc93b, field: 0x7a6a9a, boss: 0x7a4a9a }
const STEP_MS  = 1100  // ms per waypoint step during travel
const TAP_R    = 30    // tap radius around a location, in real screen px
const TAP_SLOP = 12    // finger can drift this far (screen px) and still count as a tap
const MAX_ZOOM = 4
const PARTY_SCALE = 0.1   // everyone on the map, Kevin included (all sheets are 320×320)
const PARTY_GAP   = 9     // how far each side of center the hero and Kevin stand
const PARTY_H     = 320 * PARTY_SCALE
const STRAY_MS    = 2500  // phones are never exactly in step, so wait this long before calling somebody lost

const LEFT_BEHIND = "the gang's on the road. you'll catch up when they get there."

export default class Map extends Phaser.Scene {
  constructor() { super('Map') }

  init() { restoreSpot(this.registry, this.cache.json.get('map').nodes) }

  preload() {
    const here = this.registry.get('currentNode') ?? this.cache.json.get('map').start
    queueImage(this, 'bg_map')
    queueImage(this, backgroundOf(this.cache.json.get('map').nodes.find(n => n.id === here)))
    queueStatic(this, GS.COW)
    queueStatic(this, GREEN_MAN)
    for (const id of Object.keys(this.cache.json.get('sprites')))
      if (id.startsWith('icon_')) queueImage(this, id)
    showLoading(this)
  }

  create({ heroId } = {}) {
    initReactiveEvents()
    hiddenSpotActions.onLoad(({ spotId, effects, notify }) => GS.loadHiddenSpot(spotId, effects ?? [], notify ?? null))
    hiddenSpotActions.onClear(({ spotId }) => GS.clearHiddenSpotPayload(spotId))
    if (heroId) this.registry.set('heroId', heroId)
    const resolvedHero = heroId ?? this.registry.get('heroId')
    setChatHero(resolvedHero)

    this._setupCameras()
    if (this.textures.exists('bg_map')) this._world(this.add.image(480, 270, 'bg_map').setDisplaySize(960, 540))
    this.mapData     = this.cache.json.get('map')
    this.currentNode = this.registry.get('currentNode') ?? this.mapData.start
    this.traveling   = false
    // Just got here: don't claim to know where the gang is until we've looked for them
    this._settled = !this.registry.get('roomCode') || !!this.registry.get('settled')
    presence.share({
      heroId: resolvedHero, location: this._nodeName(), trip: null, hp: GS.getHp(resolvedHero), fight: null,
      node: this.currentNode, leg: this._settled ? getLeg(this.registry) : -1
    })
    this.pendingVotes = {}   // userId → nodeId (local mirror of server votes)

    const roomCode = this.registry.get('roomCode')
    if (roomCode) {
      setChatRoomCode(roomCode)
      // Fetch shared inventory state and keep it live via Ably sync
      fetchInventory(roomCode).then(s => GS.applyInventorySync(s)).catch(() => {})
      this._invUnsub = ablyInventory.on(s => GS.applyInventorySync(s))
    }

    this.locationPanel  = new LocationMap(this)
    this.inventoryPanel = new InventoryPanel(this)
    this.schemePanel    = new SchemePanel(this)
    this._reachableSet  = new Set()
    this._playerCount   = 1
    this._members       = []
    this._trip          = null   // where on the road we are: { path, idx, targetId }
    this._fight         = null   // the street fight we're heading into
    this._spoils        = null   // what we get for winning it
    this._bossAhead     = null   // a boss fight friends started where we're going
    this._battling      = false
    this._strayTimer    = null
    this._myVote        = null
    this._myVoteText    = null

    // Track real player count for solo vs multiplayer travel
    const offPresence = presence.on(members => {
      this._members     = members
      this._playerCount = new Set(members.map(m => m.clientId).filter(id => id !== 'kevin-bot')).size
      if (this._settled) this._regroup()
      else this._settle()
    })
    this.events.once('shutdown', offPresence)
    this.events.on('panel:closed', () => { this.panelOpen = false; this.updateNodeStates() })
    this.panelOpen = false

    this.partyStrip = new PartyStrip(this)
    this.drawMap()
    this.drawParty()
    this.drawUI()
    this.subscribeVotes()
    this.subscribeGameEvents()
    this.updateNodeStates()
    this._setupInput()
    this._frameMap()
    this._keepTogether()

    // HUD runs on top permanently — launch once, never stop
    if (!this.scene.isActive('HUD')) this.scene.launch('HUD')

    this._prefetch()
    this._catchUp()
  }

  // Where the gang had got to: before a reload, before you joined, or while you were in a fight
  async _catchUp() {
    const news = await restoreProgress()
    refillHiddenSpots()
    if (!news || this.sys.getStatus() >= Phaser.Scenes.SHUTDOWN) return
    this.updateNodeStates()
    this.locationPanel.relayout()
    if (!this.traveling) this._frameMap()   // there may be more places to go
  }

  // While you look at the map, fetch what's probably next: this location's moving
  // background, a fight here, then the other locations' art.
  _prefetch() {
    const party = GS.getActiveParty().map(p => p.id)
    queueFrames(this, backgroundOf(this.mapData.nodes.find(n => n.id === this.currentNode)))
    queueField(this, party, this.currentNode, GS.getChaosLevel(this.currentNode))
    for (const node of this.mapData.nodes) queueImage(this, backgroundOf(node))
    this.load.start()
  }

  // Let the prefetch finish before leaving, so the next scene doesn't download
  // the same files a second time
  _whenLoaded(fn) {
    if (!this.load.isLoading()) return fn()
    showLoading(this)
    this.load.once('complete', fn)
  }

  // ── Cameras ────────────────────────────────────────────────────────────────
  // main camera = the map itself (pans and zooms)
  // ui camera   = hint text, dialogs, panels (never moves)
  // New objects land on the ui camera unless wrapped in _world().

  _setupCameras() {
    this.uiCam = this.cameras.add(0, 0, this.scale.width, this.scale.height, false, 'ui')
    const main  = this.cameras.main
    const toUi  = obj => { obj.cameraFilter = main.id }
    const { ADDED_TO_SCENE, WAKE, SHUTDOWN } = Phaser.Scenes.Events

    const onResize = () => {
      if (!this.sys.isActive()) return
      if (useScreenCanvas(this)) return   // fires resize again with the right size
      this._layoutView()
    }
    const onWake = () => { useScreenCanvas(this); this._layoutView() }

    this.events.on(ADDED_TO_SCENE, toUi)
    this.events.on(WAKE, onWake)
    this.scale.on('resize', onResize)
    this.events.once(SHUTDOWN, () => {
      this.events.off(ADDED_TO_SCENE, toUi)
      this.events.off(WAKE, onWake)
      this.scale.off('resize', onResize)
      useBaseCanvas(this)
      this._invUnsub?.()
    })

    useScreenCanvas(this)
    centerUiCamera(this, this.uiCam)
  }

  _world(obj) {
    obj.cameraFilter = this.uiCam.id
    return obj
  }

  // Screen changed shape (phone rotated, browser bars moved)
  _layoutView() {
    centerUiCamera(this, this.uiCam)
    this._placeZoomButtons()
    // Rotating reframes the map; a browser bar sliding away shouldn't lose your place
    const portrait = this.scale.height > this.scale.width
    if (this.view && portrait === this._portrait) this._setView(this.view.x, this.view.y, this.view.zoom)
    else this._frameMap()
    this._portrait = portrait
    this.locationPanel?.relayout()
  }

  // Someone joined or left, so the party strip covers more or less than before
  stripResized() {
    this.locationPanel.relayout()
    if (!this.traveling) this._setView(this.view.x, this.view.y, this.view.zoom)
  }

  _zoomLimits() {
    const { width, height } = this.scale.gameSize
    const fit = Math.min(width / BASE_W, height / BASE_H)
    return { fit, fill: Math.max(width / BASE_W, height / BASE_H) }
  }

  // Desktop: whole map. Touch: where you are plus everywhere you can go next.
  _frameMap() {
    if (!this.nodeSprites) return
    const { fit, fill } = this._zoomLimits()
    if (!isTouch()) return this._setView(BASE_W / 2, BASE_H / 2, fit)

    const { nodes, edges } = this.mapData
    const near = nodes.filter(n => n.id === this.currentNode || (this._isNodeVisible(n) && edges.some(e =>
      (e.from === this.currentNode && e.to === n.id) || (e.to === this.currentNode && e.from === n.id))))
    const xs = near.map(n => n.x), ys = near.map(n => n.y)
    const x1 = Math.min(...xs), x2 = Math.max(...xs), y1 = Math.min(...ys), y2 = Math.max(...ys) + 50   // room for the name under it
    const { width, height } = this.scale.gameSize
    const zoom = Math.min(width / (x2 - x1 + 140), height / (y2 - y1 + 160))
    this._setView((x1 + x2) / 2, (y1 + y2) / 2, Phaser.Math.Clamp(zoom, fit, fill))

    // Slide the map down if somewhere you can go sits under the party strip
    const strip = this.partyStrip.area()
    const reach = TAP_R * pxPerCss(this)
    const hidden = near.map(n => {
      const at = this.view.zoom * (n.x - this.view.x) + width / 2
      if (at < strip.left - reach || at > strip.right + reach) return 0
      return strip.bottom + reach - (this.view.zoom * (n.y - this.view.y) + height / 2)
    })
    const slide = Math.max(0, ...hidden)
    if (slide) this._setView(this.view.x, this.view.y - slide / this.view.zoom, this.view.zoom)
  }

  _setView(x, y, zoom) {
    const { width, height } = this.scale.gameSize
    const halfW = width / zoom / 2, halfH = height / zoom / 2
    // On touch the map can lift clear of the bag and chat buttons along the bottom,
    // and drop clear of the party strip along the top
    const lift = isTouch() ? 70 * pxPerCss(this) / zoom : 0
    const drop = isTouch() ? (this.partyStrip.area().bottom + TAP_R * pxPerCss(this)) / zoom : 0
    // Keep the map edge at the screen edge; center it on an axis it doesn't fill
    const cx = halfW * 2 >= BASE_W ? BASE_W / 2 : Phaser.Math.Clamp(x, halfW, BASE_W - halfW)
    const top = halfH - drop, bottom = BASE_H - halfH + lift
    const cy = top > bottom ? BASE_H / 2 : Phaser.Math.Clamp(y, top, bottom)
    this.view = { x: cx, y: cy, zoom }
    this.cameras.main.setZoom(zoom).centerOn(cx, cy)

    // Location names stay readable however far out the map is
    const labelScale = isTouch() ? Math.max(1, 12 * pxPerCss(this) / (11 * zoom)) : 1
    for (const { label } of Object.values(this.nodeSprites)) label.setScale(labelScale)
  }

  // Zoom keeping whatever is under (px, py) in place. Defaults to mid-screen.
  _zoomTo(zoom, px = this.scale.width / 2, py = this.scale.height / 2) {
    const { fit } = this._zoomLimits()
    const next = Phaser.Math.Clamp(zoom, fit, fit * MAX_ZOOM)
    const dx = px - this.scale.width / 2, dy = py - this.scale.height / 2
    const { x, y, zoom: old } = this.view
    if (!isTouch()) this._closeVoteDialog()   // it sits next to its location, which just moved
    this._setView(x + dx / old - dx / next, y + dy / old - dy / next, next)
  }

  _buildZoomButtons() {
    this._zoomBtns = [['+', 1.5], ['−', 1 / 1.5]].map(([sign, factor]) => {
      const bg = this.add.rectangle(0, 0, 10, 10, 0x2a1a4a, 0.9)
        .setStrokeStyle(2, 0x5a4a7a).setDepth(6).setInteractive({ useHandCursor: true })
      const txt = this.add.text(0, 0, sign, {
        fontFamily: 'monospace', fontSize: isTouch() ? 28 : 20, color: '#ffc93b', fontStyle: 'bold'
      }).setOrigin(0.5).setDepth(6)
      bg.on('pointerdown', () => {
        if (!this._uiOpen()) this._zoomTo(this.view.zoom * factor)
      })
      return { bg, txt }
    })
    this._placeZoomButtons()
  }

  // Touch: bottom right, above the chat button. Desktop: top left, since chat covers the right.
  _placeZoomButtons() {
    if (!this._zoomBtns) return
    const v    = viewRect(this)
    const css  = pxPerCss(this)
    const size = isTouch() ? 46 * css : 32
    const gap  = 8
    const clearChat = v.h > v.w ? 68 * css : 12
    this._zoomBtns.forEach(({ bg, txt }, i) => {
      const x = isTouch() ? v.x + v.w - 12 - size / 2 : v.x + 12 + size / 2
      const y = isTouch()
        ? v.y + v.h - clearChat - size / 2 - (1 - i) * (size + gap)
        : v.y + 12 + size / 2 + i * (size + gap)
      bg.setPosition(x, y).setSize(size, size)
      bg.input.hitArea.setSize(size, size)
      txt.setPosition(x, y)
    })
  }

  // Browsers on iPhone can't be forced sideways, so just suggest it. Once.
  _mobileTip() {
    if (!isTouch() || !this._portrait || sessionStorage.getItem('tp_map_tip')) return
    sessionStorage.setItem('tp_map_tip', '1')
    const tip = 'drag to look around, pinch to zoom.\nturn your phone sideways to see more. or don\'t.'
    this.hintText.setText(tip)
    this.time.delayedCall(7000, () => { if (this.hintText.text === tip) this.hintText.setText('') })
  }

  // Stay with the party on the road unless the whole map is already in view
  update() {
    this._followParty()
    this._placeHint()
  }

  _followParty() {
    if (!this.traveling || !this.view) return
    if (this.view.zoom <= this._zoomLimits().fit * 1.01) return
    const { x, y, zoom } = this.view
    this._setView(
      Phaser.Math.Linear(x, this.partyDot.x, 0.08),
      Phaser.Math.Linear(y, this.partyDot.y, 0.08), zoom)
  }

  // ── Map input ──────────────────────────────────────────────────────────────
  // Taps pick the nearest location instead of hitting a tiny zone, and the party
  // standing on a location counts as part of it. Dragging pans, two fingers or
  // the mouse wheel zoom.

  _setupInput() {
    this._press = null
    this._pinch = null
    this._hoverNode = null
    const { pointer1, pointer2 } = this.input
    const span = () => ({
      dist: Math.max(1, Math.hypot(pointer1.x - pointer2.x, pointer1.y - pointer2.y)),
      x: (pointer1.x + pointer2.x) / 2,
      y: (pointer1.y + pointer2.y) / 2
    })

    this.input.on('pointerdown', (p, over) => {
      if (pointer1.isDown && pointer2.isDown) {
        this._pinch = this._press ? span() : null   // both fingers have to start on the map
        this._press = null
        return
      }
      this._pinch = null
      this._press = (over.length || this._uiOpen()) ? null : { id: p.id, x: p.x, y: p.y, lastX: p.x, lastY: p.y }
    })
    this.input.on('pointerup', p => {
      const press = this._press
      this._press = null
      this._pinch = null
      if (!press || press.dragging || press.id !== p.id || this._uiOpen()) return
      const node = this._nodeAt(p)
      if (node) this.onNodeClick(node)
      else this._closeVoteDialog()
    })
    this.input.on('wheel', (p, over, dx, dy) => {
      if (!this._uiOpen()) this._zoomTo(this.view.zoom * Math.exp(-dy * 0.0015), p.x, p.y)
    })
    this.input.on('pointermove', (p, over) => {
      if (this._uiOpen()) this._press = this._pinch = null

      if (this._pinch) {
        const now = span(), was = this._pinch
        this._panBy(now.x - was.x, now.y - was.y)
        this._zoomTo(this.view.zoom * now.dist / was.dist, now.x, now.y)
        this._pinch = now
        return
      }

      const press = this._press
      if (press && press.id === p.id && p.isDown) {
        if (!press.dragging && Math.hypot(p.x - press.x, p.y - press.y) > TAP_SLOP * pxPerCss(this)) {
          press.dragging = true
          if (!isTouch()) this._closeVoteDialog()
        }
        if (press.dragging) this._panBy(p.x - press.lastX, p.y - press.lastY)
        press.lastX = p.x
        press.lastY = p.y
        return
      }

      if (p.wasTouch) return
      this._setHover(over.length || this._uiOpen() ? null : this._nodeAt(p))
    })
  }

  _uiOpen() {
    return this.panelOpen || this.locationPanel.isOpen || this.schemePanel.isOpen
  }

  _panBy(dx, dy) {
    if (this.traveling) return   // camera is following the party
    const { x, y, zoom } = this.view
    this._setView(x - dx / zoom, y - dy / zoom, zoom)
  }

  _setHover(node) {
    if (node === this._hoverNode) return
    this._hoverNode = node
    this.input.setDefaultCursor(node ? 'pointer' : 'default')
    if (node) this.onNodeHover(node)
    else if (!this.traveling) this.onNodeOut()
  }

  _nodeAt(pointer) {
    const pt = this.cameras.main.getWorldPoint(pointer.x, pointer.y)
    let best = null
    let bestDist = Math.max(18, isTouch() ? TAP_R * pxPerCss(this) / this.view.zoom : 0)
    for (const node of this.mapData.nodes) {
      if (!this._isNodeVisible(node)) continue
      const top  = node.y - (node.id === this.currentNode ? PARTY_H : 0)
      const dist = Math.hypot(pt.x - node.x, pt.y - Phaser.Math.Clamp(pt.y, top, node.y))
      if (dist <= bestDist) { best = node; bestDist = dist }
    }
    return best
  }

  // Map position → ui camera position
  _toUi(x, y) {
    const { width, height } = this.scale.gameSize
    const v = viewRect(this)
    return {
      x: v.x + width  / 2 + (x - this.view.x) * this.view.zoom,
      y: v.y + height / 2 + (y - this.view.y) * this.view.zoom
    }
  }

  _nodeName() { return this.mapData.nodes.find(n => n.id === this.currentNode)?.name }

  // ── Visibility helpers ────────────────────────────────────────────────────

  _isNodeVisible(node) {
    if (node.secret) return GS.getLocationState(node.id) !== 'undiscovered'
    if (!node.revealedAfter) return true
    if (this._allCleared()) return true
    const s = GS.getLocationState(node.revealedAfter)
    return s === 'cleared' || s === 'controlled' || node.id === this.currentNode
  }

  _allCleared() {
    return this.mapData.nodes
      .filter(n => n.id !== 'paddy' && !n.secret)
      .every(n => { const s = GS.getLocationState(n.id); return s === 'cleared' || s === 'controlled' })
  }

  _isEdgeVisible(edge) {
    const fromNode = this.mapData.nodes.find(n => n.id === edge.from)
    const toNode   = this.mapData.nodes.find(n => n.id === edge.to)
    return this._isNodeVisible(fromNode) && this._isNodeVisible(toNode)
  }

  // ── Map rendering ──────────────────────────────────────────────────────────

  drawMap() {
    const { nodes, edges } = this.mapData

    // Per-edge graphics so each path can be shown/hidden independently
    this.edgeGraphics = {}
    for (const edge of edges) {
      const g    = this._world(this.add.graphics())
      const from = nodes.find(n => n.id === edge.from)
      const to   = nodes.find(n => n.id === edge.to)
      const pts  = [{ x: from.x, y: from.y }, ...edge.waypoints.map(([x,y]) => ({ x,y })), { x: to.x, y: to.y }]
      g.lineStyle(2, 0x3a2060, 1)
      for (let i = 0; i < pts.length - 1; i++)
        g.lineBetween(pts[i].x, pts[i].y, pts[i+1].x, pts[i+1].y)
      g.setVisible(this._isEdgeVisible(edge))
      this.edgeGraphics[`${edge.from}:${edge.to}`] = g
    }

    // Per-node sprites (all created, visibility set below)
    this.nodeSprites = {}
    for (const node of nodes) {
      const color   = COLORS[node.type] ?? 0x7a6a9a
      const visible = this._isNodeVisible(node)

      const dotBg = this.add.circle(node.x, node.y, NODE_R + 2, 0x0d0716).setVisible(visible)
      const dot   = this.add.circle(node.x, node.y, NODE_R, color).setVisible(visible)

      const label = this.add.text(node.x, node.y + NODE_R + 8, node.name, {
        fontFamily: 'monospace', fontSize: 11, color: '#7a6a9a'
      }).setOrigin(0.5, 0).setVisible(visible)

      const pulseRing = this.add.circle(node.x, node.y, NODE_R + 4, color, 0)
        .setStrokeStyle(1.5, color).setAlpha(0).setVisible(visible)

      const glowCircle = this.add.circle(node.x, node.y, NODE_R + 6, color, 0)
        .setStrokeStyle(2, 0xffc93b).setAlpha(0).setVisible(visible)

      const voteContainer = this.add.container(node.x - 20, node.y - NODE_R - 20)
      for (const o of [dotBg, dot, label, pulseRing, glowCircle, voteContainer]) this._world(o)
      if (isTouch()) label.setResolution(3)
      this.nodeSprites[node.id] = { dot, dotBg, voteContainer, label, pulseRing, glowCircle, _wasVisible: visible }
    }
  }

  // ── Reveal a newly unlocked node with a flash animation ───────────────────

  _revealNode(node) {
    const sprites = this.nodeSprites[node.id]
    if (!sprites) return
    const color = COLORS[node.type] ?? 0x7a6a9a

    sprites.dotBg.setVisible(true)
    sprites.dot.setVisible(true).setScale(0).setAlpha(0)
    sprites.label.setVisible(true).setAlpha(0)
    sprites.pulseRing.setVisible(true)
    sprites.glowCircle.setVisible(true)

    // Flash gold then settle to normal color
    this.tweens.add({
      targets: sprites.dot, scaleX: 1.4, scaleY: 1.4, alpha: 1,
      duration: 300, ease: 'Back.Out',
      onComplete: () => {
        sprites.dot.setFillStyle(0xffc93b)
        this.tweens.add({
          targets: sprites.dot, scaleX: 1, scaleY: 1,
          duration: 500, ease: 'Quad.Out',
          onComplete: () => sprites.dot.setFillStyle(color)
        })
      }
    })
    this.tweens.add({ targets: sprites.label, alpha: 1, duration: 600, delay: 200 })
    sprites._wasVisible = true
  }

  // ── Call after currentNode changes or panel state changes ──────────────────

  async updateNodeStates() {
    const { nodes, edges } = this.mapData
    const { getReachable } = await import('../systems/LocationSystem.js')
    const allReachable = await getReachable(this.currentNode)
    if (this.sys.getStatus() >= Phaser.Scenes.SHUTDOWN) return   // a boss fight started meanwhile

    // Filter reachable to only visible nodes
    this._reachableSet = new Set(allReachable.filter(id => {
      const n = nodes.find(x => x.id === id)
      return n && this._isNodeVisible(n)
    }))
    const reachable = this._reachableSet

    for (const node of nodes) {
      const sprites  = this.nodeSprites[node.id]
      if (!sprites) continue
      const isVisible   = this._isNodeVisible(node)
      const isCurrent   = node.id === this.currentNode
      const isReachable = reachable.has(node.id)

      // Reveal newly unlocked nodes
      if (isVisible && !sprites._wasVisible) {
        this._revealNode(node)
      }

      if (!isVisible) continue

      // Label brightness
      sprites.label.setColor(isCurrent ? '#ffc93b' : isReachable ? '#c8b8e8' : '#5a4a7a')

      // Current node — gold glow, no pulse
      sprites.glowCircle.setAlpha(isCurrent ? 1 : 0)
      if (isCurrent) {
        this.tweens.killTweensOf(sprites.glowCircle)
        this.tweens.add({
          targets: sprites.glowCircle, alpha: { from: 0.4, to: 1 },
          duration: 900, yoyo: true, repeat: -1
        })
      }

      // Reachable nodes — pulse ring, only when panel closed
      const showPulse = isReachable && !isCurrent && !this.panelOpen && !this.traveling
      sprites.pulseRing.setAlpha(showPulse ? 1 : 0)
      this.tweens.killTweensOf(sprites.pulseRing)
      if (showPulse) {
        this.tweens.add({
          targets: sprites.pulseRing,
          scaleX: 1.6, scaleY: 1.6, alpha: 0,
          duration: 1100, repeat: -1,
          onRepeat: () => { sprites.pulseRing.setScale(1).setAlpha(1) }
        })
      }
    }

    // Show/hide edges
    for (const edge of edges) {
      const g = this.edgeGraphics[`${edge.from}:${edge.to}`]
      if (g) g.setVisible(this._isEdgeVisible(edge))
    }
  }

  drawParty() {
    const node = this.mapData.nodes.find(n => n.id === this.currentNode)

    // Pulsing ground ring (scene-level, tweened with container during travel)
    this.ring = this._world(this.add.circle(node.x, node.y, 10, 0xb6ff3b, 0)
      .setStrokeStyle(1.5, 0xb6ff3b).setDepth(4))
    this.tweens.add({ targets: this.ring, scaleX: 2.5, scaleY: 2.5, alpha: 0, duration: 1200, repeat: -1 })

    // Container holds the tiny character sprites
    this.partyDot = this._world(this.add.container(node.x, node.y).setDepth(5))
    this._buildPartySprites()
  }

  _buildPartySprites() {
    this._me = this._kevin = this._cow = null
    const sync = () => { this._syncKevin(); this._syncLook() }
    GS.onChange(sync)
    this.registry.events.on('outfit', sync)
    this.events.once('shutdown', () => { GS.offChange(sync); this.registry.events.off('outfit', sync) })

    const heroId = this.registry.get('heroId') ?? 'paladin'
    const tex    = `${myLook(this.registry, heroId)}_static`

    // Hero only — Kevin arrives separately
    if (this.textures.exists(tex)) {
      this._me = this._world(this.add.image(-PARTY_GAP, 0, tex).setScale(PARTY_SCALE).setOrigin(0.5, 1))
      this.partyDot.add(this._me)
    } else {
      this.partyDot.add(this._world(this.add.circle(-PARTY_GAP, -4, 4, 0xb6ff3b)))
    }

    if (this.registry.get('kevinHere')) return this._addKevin()   // back from a boss fight, he never left

    // Kevin always arrives — just not instantly. If he talks in chat first, that's him arriving.
    const delay = Phaser.Math.Between(8000, 22000)
    this.time.delayedCall(delay, () => this._kevinArrives())
    const offChat = chat.on(({ userId }) => { if (userId === KEVIN_ID) this._kevinArrives(false) })
    this.events.once('shutdown', offChat)
  }

  // Once per visit to the game. Until then nothing on screen may give away that he's in the party.
  _kevinArrives(greet = true) {
    if (this.registry.get('kevinHere')) return
    this.registry.set('kevinHere', true)
    if (greet) this._kevinGreets()
    this._addKevin()
    this.partyStrip.draw()
  }

  _kevinGreets() {
    const lines = [
      "oh hey. i didn't know we were doing this today",
      "sorry i'm late. i couldn't find my keys and then i found them and then i lost them again",
      "hey. i'm here. what did i miss",
      "ok i'm here. should i have brought something",
      "i thought this was tomorrow. is this today",
      "hey guys. oh wait is it just us. ok cool cool",
      "i ran into some stuff on the way here. i'm fine though. everything's fine",
      "did we start. it looks like we started. i'm here now",
    ]
    kevinMessage(Phaser.Utils.Array.GetRandom(lines))
  }

  // His sprite, next to yours, and his cow behind him
  _addKevin() {
    const stand = (id, x) => {
      const tex = id + '_static'
      const s = this._world(this.textures.exists(tex)
        ? this.add.image(x, 0, tex).setScale(PARTY_SCALE).setOrigin(0.5, 1)
        : this.add.circle(x, -4, 4, 0x7a6a9a))
      this.partyDot.add(s)
      return s
    }
    this._kevin ??= stand('kevin', PARTY_GAP)
    this._cow   ??= stand(GS.COW, PARTY_GAP * 3)
    this._syncKevin()
  }

  // In or out of the Green Man suit
  _syncLook() {
    const tex = `${myLook(this.registry, this.registry.get('heroId') ?? 'paladin')}_static`
    if (this._me && this._me.texture.key !== tex && this.textures.exists(tex)) this._me.setTexture(tex)
  }

  // He goes home for a while if his cow dies
  _syncKevin() {
    this._kevin?.setVisible(!GS.kevinLeft())
    this._cow?.setVisible(GS.hasCow() && !GS.kevinLeft())
  }

  _kevinReturns() {
    kevinMessage(Phaser.Utils.Array.GetRandom([
      'had to deal with something. the cow is fine.',
      "sorry. had to deal with something. she's fine. she's at a farm.",
      "i'm back. the cow is fine. i don't want to talk about the cow.",
    ]))
  }

  drawUI() {
    // Vote / travel hint
    this.hintText = this.add.text(0, 0, '', {
      fontFamily: 'monospace', fontSize: isTouch() ? 15 : 14, color: '#b6ff3b', align: 'center',
      backgroundColor: 'rgba(13,7,22,0.85)', padding: { x: 10, y: 6 }
    })

    this._portrait = this.scale.height > this.scale.width
    this._buildZoomButtons()
    this._mobileTip()

    // Location pin — sits above current node, moves on travel
    this.locationPin = this._world(this.add.graphics().setDepth(3))
    this._drawPin()
  }

  // Keeps the hint off locations, their names, the party and every button. Runs each
  // frame, because the map moves under it. It stays put until something gets in its way,
  // then takes the first free spot from the top (touch) or bottom (desktop).
  _placeHint() {
    const hint = this.hintText
    if (!hint?.text || !this.view) return
    hint.setVisible(!this.locationPanel.isOpen)   // or it sticks out from behind the location
    const v = viewRect(this)
    if (this._hintWrap !== v.w) hint.setWordWrapWidth((this._hintWrap = v.w) - 52)

    const { width: w, height: h } = hint
    const taken = this._hintObstacles()
    const free = (x, y) => x >= v.x && y >= v.y && x + w <= v.x + v.w && y + h <= v.y + v.h &&
      !taken.some(o => x < o.right && x + w > o.left && y < o.bottom && y + h > o.top)
    if (free(hint.x, hint.y)) return

    const xs = [v.x + (v.w - w) / 2, v.x + 12, v.x + v.w - w - 12]
    const last = v.h - h - 10
    for (let d = 10; d <= last; d += 6) {
      const y = v.y + (isTouch() ? d : last + 10 - d)
      const x = xs.find(x => free(x, y))
      if (x !== undefined) return hint.setPosition(Math.round(x), y)
    }
    hint.setPosition(Math.round(xs[0]), v.y + 10 + this.partyStrip.headroom())   // no room anywhere
  }

  // Everything the hint has to stay clear of, in ui coordinates
  _hintObstacles() {
    const v = viewRect(this), GAP = 6
    const box = (left, top, right, bottom) => ({ left: left - GAP, top: top - GAP, right: right + GAP, bottom: bottom + GAP })
    const taken = []

    const onMap = (x1, y1, x2, y2) => {
      const a = this._toUi(x1, y1), b = this._toUi(x2, y2)
      taken.push(box(a.x, a.y, b.x, b.y))
    }
    const RING = 26   // the pulsing rings at their widest
    for (const node of this.mapData.nodes) {
      if (!this._isNodeVisible(node)) continue
      const { label } = this.nodeSprites[node.id]
      const half = Math.max(RING, label.displayWidth / 2)
      onMap(node.x - half, node.y - PARTY_H - 4, node.x + half, Math.max(node.y + RING, label.y + label.displayHeight))
    }
    const { x, y } = this.partyDot
    onMap(x - RING, y - PARTY_H - 4, x + RING, y + RING)

    for (const { bg } of this._zoomBtns)
      taken.push(box(bg.x - bg.width / 2, bg.y - bg.height / 2, bg.x + bg.width / 2, bg.y + bg.height / 2))
    taken.push(box(v.x, v.y + v.h - 78, v.x + 150, v.y + v.h))   // bag and gold, drawn by HUD.js
    if (this._voteDialog) taken.push(box(this._voteDialog.x, this._voteDialog.y, this._voteDialog.x + 220, this._voteDialog.y + 110))

    // Party strip and chat are HTML, on top of the canvas
    const canvas = this.game.canvas.getBoundingClientRect()
    const k = v.w / canvas.width
    for (const el of document.querySelectorAll('.party-strip, #chat-toggle, #chat-panel')) {
      const r = el.getBoundingClientRect()
      taken.push(box(v.x + (r.left - canvas.left) * k, v.y + (r.top - canvas.top) * k,
        v.x + (r.right - canvas.left) * k, v.y + (r.bottom - canvas.top) * k))
    }
    return taken
  }

  _drawPin() {
    const node = this.mapData.nodes.find(n => n.id === this.currentNode)
    if (!node) return
    const g = this.locationPin
    g.clear()
    g.fillStyle(0xffc93b, 1)
    // Stem: downward triangle above the node circle
    g.fillTriangle(
      node.x,     node.y - NODE_R - 2,   // tip points down toward node
      node.x - 5, node.y - NODE_R - 14,
      node.x + 5, node.y - NODE_R - 14
    )
    // Head: filled circle
    g.fillCircle(node.x, node.y - NODE_R - 16, 5)
    // Outline
    g.lineStyle(1, 0x0d0716, 1)
    g.strokeCircle(node.x, node.y - NODE_R - 16, 5)
  }

  // ── Hover / click ──────────────────────────────────────────────────────────

  onNodeHover(node) {
    if (this.traveling) return
    if (node.id === this.currentNode) {
      this.hintText.setText(`${node.name}  —  click to open`)
      return
    }
    if (this.panelOpen) return
    const type = node.type === 'boss' && !this._bossWaiting(node) ? "Baron says it's his"
      : { town: 'Town', field: 'Encounter area', boss: '⚠ Boss' }[node.type] ?? ''
    this.hintText.setText(`${node.name}  —  ${type}  · click to vote`)
  }

  onNodeOut() { this.hintText.setText('') }

  onNodeClick(node) {
    if (this.traveling) return
    if (!this._settled) return this.hintText.setText('looking for the gang...')
    if (this._gangOnRoad()) return this.hintText.setText(LEFT_BEHIND)

    // Click current node → open/reopen location panel
    if (node.id === this.currentNode) {
      this._openPanel(node)
      return
    }

    // Only reachable nodes respond
    if (!this._reachableSet.has(node.id)) return

    // Panel must be closed first (player committed to leaving)
    if (this.panelOpen) return

    // Solo: travel immediately — scheme fires at the destination on explore
    if (this._playerCount <= 1) {
      this.hintText.setText(`heading to ${node.name}...`)
      this.travelTo(node.id)
      return
    }

    // Multiplayer: show confirmation before voting
    this._showVoteDialog(node)
  }

  _openPanel(node) {
    this.panelOpen = true
    this._closeVoteDialog()
    this.locationPanel.open(node)
    this.hintText.setText('')
    this.updateNodeStates()
  }

  // At a location with nothing else going on, so using an item here can set something off
  atPlace() {
    return this.sys.isActive() && !this.traveling && !this._fight && !this._battling &&
      !this.schemePanel.isOpen && !this.locationPanel.isBusy()
  }

  // Using an item here set something off. news: what the item itself did.
  itemReacted({ reactions, news, context, saved }) {
    const node = this.mapData.nodes.find(n => n.id === this.currentNode)
    this._openPanel(node)
    this.locationPanel.play(node, news ? [{ type: 'notify', text: news }, ...reactions] : reactions, context, saved)
  }

  // ── Vote subscription ──────────────────────────────────────────────────────

  subscribeGameEvents() {
    if (this.registry.get('roomCode')) {
      const offs = [watchFights(m => this._joinFight(m)), ablyBattle.onStart(m => this._joinBattle(m)), places.on(m => this._placeChanged(m)), spots.on(m => this._spotFound(m)),
        gang.on(m => this._gangEffects(m))]
      this.events.once('shutdown', () => offs.forEach(off => off()))
    }
  }

  // A friend stirred something up, beat a location's boss, or found a secret one
  _placeChanged({ nodeId, chaos, cleared, revealed, install, controlled }) {
    if (revealed) return this._reveal(nodeId)
    GS.setChaosLevel(nodeId, chaos)
    if (cleared && checkTransition(nodeId, 'boss_cleared') === 'cleared') this.updateNodeStates()
    if (install) GS.takeInstallation(nodeId, install)
    if (controlled) checkTransition(nodeId, 'gang_controls')
    if (install && nodeId === this.currentNode) this.locationPanel.relayout()
    else this.locationPanel.refreshLook()
  }

  _reveal(nodeId) {
    if (GS.revealLocation(nodeId)) this.updateNodeStates()
  }

  subscribeVotes() {
    votes.on(({ votes: voteMap }) => {
      // You may have joined after the gang found it, and everyone has to be able to vote for it
      for (const nodeId of Object.values(voteMap)) this._reveal(nodeId)
      this.pendingVotes = voteMap
      this.renderVotePips()
    })

    votes.onResolved(({ nodeId, trip }) => {
      this.travelTo(nodeId, trip)
    })
  }

  renderVotePips() {
    // Clear all pips
    for (const { voteContainer } of Object.values(this.nodeSprites)) {
      voteContainer.removeAll(true)
    }
    // Draw a pip per vote on each node
    const tally = {}
    for (const nodeId of Object.values(this.pendingVotes)) {
      tally[nodeId] = (tally[nodeId] ?? 0) + 1
    }
    for (const [nodeId, count] of Object.entries(tally)) {
      const sprite = this.nodeSprites[nodeId]
      if (!sprite) continue
      for (let i = 0; i < count; i++) {
        const pip = this._world(this.add.circle(i * 10, 0, 3.5, 0xb6ff3b))
        sprite.voteContainer.add(pip)
      }
    }
  }

  _showVoteDialog(node) {
    this._closeVoteDialog()

    const edge = this.mapData.edges.find(
      e => (e.from === this.currentNode && e.to === node.id) ||
           (e.to === this.currentNode && e.from === node.id)
    )
    const encounterPct = edge ? Math.round(edge.encounterRate * 100) : 0
    const typeLabel    = { town: 'Town', field: 'Field', boss: 'Unknown' }[node.type] ?? ''

    if (isTouch()) {
      this._voteDialog = openPhoneDialog(this, {
        title:    node.name,
        subtitle: typeLabel,
        body:     [make('div', 'pd-line', `${encounterPct}% chance of an encounter on the way`)],
        actions:  [
          { label: 'Vote for it', kind: 'go', onTap: () => this._castVote(node) },
          { label: 'Nah' }
        ]
      })
      return
    }

    // Near the node, kept on screen
    const DW = 220, DH = 110
    const v  = viewRect(this)
    const at = this._toUi(node.x, node.y)
    const dx = Phaser.Math.Clamp(at.x + 16, v.x + 10, v.x + v.w - DW - 10)
    const dy = Phaser.Math.Clamp(at.y - DH - 10, v.y + 10, v.y + v.h - DH - 10)

    this._voteDialog = this.add.container(dx, dy).setDepth(8)

    const bg = this.add.rectangle(DW / 2, DH / 2, DW, DH, 0x150c28)
      .setStrokeStyle(1, 0x3a2060).setInteractive()

    const title = this.add.text(12, 10, node.name, {
      fontFamily: 'monospace', fontSize: 13, color: '#ffc93b', fontStyle: 'bold'
    })

    const sub = this.add.text(12, 28, `${typeLabel}  ·  ${encounterPct}% encounter chance`, {
      fontFamily: 'monospace', fontSize: 10, color: '#8a7aaa'
    })

    const voteBtn = this.add.text(12, DH - 16, `Vote for it`, {
      fontFamily: 'monospace', fontSize: 13, color: '#b6ff3b',
      padding: { x: 10, y: 8 }
    }).setOrigin(0, 1).setInteractive({ useHandCursor: true })
    voteBtn.on('pointerover', () => voteBtn.setColor('#ffc93b'))
    voteBtn.on('pointerout',  () => voteBtn.setColor('#b6ff3b'))
    voteBtn.on('pointerdown', () => {
      this._closeVoteDialog()
      this._castVote(node)
    })

    const cancelBtn = this.add.text(DW - 12, DH - 16, `Nah`, {
      fontFamily: 'monospace', fontSize: 13, color: '#8a7aaa',
      padding: { x: 10, y: 8 }
    }).setOrigin(1, 1).setInteractive({ useHandCursor: true })
    cancelBtn.on('pointerover', () => cancelBtn.setColor('#ffc93b'))
    cancelBtn.on('pointerout',  () => cancelBtn.setColor('#8a7aaa'))
    cancelBtn.on('pointerdown', () => this._closeVoteDialog())

    this._voteDialog.add([bg, title, sub, voteBtn, cancelBtn])
    this._voteDialog.setAlpha(0)
    this.tweens.add({ targets: this._voteDialog, alpha: 1, duration: 120 })
  }

  _castVote(node) {
    this._myVote = node.id
    this._renderMyVote()
    this.hintText.setText(`voted for ${node.name} — waiting for the gang...`)
    votes.cast(node.id).catch(() => {
      this._myVote = null
      this._renderMyVote()
      this.hintText.setText("your vote didn't go through. try again")
    })
  }

  _closeVoteDialog() {
    this._voteDialog?.destroy()
    this._voteDialog = null
  }

  _renderMyVote() {
    this._myVoteText?.destroy()
    this._myVoteText = null
    if (!this._myVote) return

    const node = this.mapData.nodes.find(n => n.id === this._myVote)
    if (!node) return

    this._myVoteText = this._world(this.add.text(node.x + NODE_R + 4, node.y - NODE_R - 4, '✓', {
      fontFamily: 'monospace', fontSize: 13, color: '#ffc93b', fontStyle: 'bold'
    }).setOrigin(0, 1).setDepth(4))

    // Gentle pulse
    this.tweens.add({
      targets: this._myVoteText,
      alpha: { from: 0.6, to: 1 },
      duration: 700, yoyo: true, repeat: -1
    })
  }

  // ── Sticking together ──────────────────────────────────────────────────────
  // The gang moves as one. Everybody shares where they are (see whereabouts.js), and anyone
  // who reloads, joins late or drops out for a while is put back with the others: at their
  // location, in their street fight, or in their boss fight.

  _keepTogether() {
    const missed = this.registry.get('missedFight')   // we just came from it
    this.registry.remove('missedFight')
    if (this._settled) { if (!missed) this._findFight() }
    else this.time.delayedCall(5000, () => this._settle())   // no word on who's here

    const offBack = onBack(() => {
      this._regroup()
      this._findFight()
      setTimeout(() => this._leaveDeadFight(), 3000)   // time to hear from the others. Our own clock stops while we sleep.
    })
    this.events.once('shutdown', offBack)
  }

  // First look at who's here. Whoever is already playing knows best where the gang is.
  _settle() {
    if (this._settled) return
    this._settled = true
    this.registry.set('settled', true)
    if (this._gang()) return this._joinGang()
    presence.share({ leg: getLeg(this.registry) })
    this._findFight()
  }

  // Everyone else who's out playing: [{ id, node, leg, trip, fight, ... }]. Right after a
  // rejoin presence lists somebody twice, and only the newest one is true.
  _others() {
    const myId   = this.registry.get('userId')
    const newest = {}
    for (const m of [...this._members].sort((a, b) => (a.timestamp ?? 0) - (b.timestamp ?? 0))) newest[m.clientId] = m.data
    return Object.entries(newest).filter(([id, d]) => id !== myId && d?.leg >= 0).map(([id, d]) => ({ id, ...d }))
  }

  // The one to follow: whoever has moved the most
  _gang() {
    return this._others().sort((a, b) => b.leg - a.leg || (a.id < b.id ? -1 : 1))[0]
  }

  _with(gang, what) { return this._others().find(o => o[what] && o.leg === gang?.leg)?.[what] }

  // They left without us, because we missed the vote or came back halfway
  _gangOnRoad() {
    const gang = this._gang()
    return !this.traveling && gang?.leg >= getLeg(this.registry) && !!this._with(gang, 'trip')
  }

  _isStray() {
    if (this.traveling || this._fight || this._battling || !this.sys.isActive()) return false
    const gang = this._gang(), leg = getLeg(this.registry)
    if (!gang || gang.leg < leg) return false
    const fight = this._with(gang, 'fight')
    return gang.leg > leg || (fight && !isOver(fight.fight)) || this._gangOnRoad() ||
      (gang.node !== this.currentNode && gang.id < this.registry.get('userId'))
  }

  _regroup() {
    if (this._strayTimer || !this._settled || !this._isStray()) return
    this._strayTimer = this.time.delayedCall(STRAY_MS, () => {
      this._strayTimer = null
      if (this._isStray()) this._joinGang()
    })
  }

  _joinGang() {
    const gang = this._gang(), fight = this._with(gang, 'fight')
    if (gang.node !== this.currentNode) this._standWith(gang.node, gang.leg)
    else {
      standAt(this.registry, gang.node, gang.leg)
      presence.share({ location: this._nodeName(), trip: null, node: gang.node, leg: gang.leg })
    }
    if (fight && !isOver(fight.fight)) return this._joinLate(fight)
    if (this._gangOnRoad()) this.hintText.setText(LEFT_BEHIND)
    this._findFight()
  }

  // No arrival events: the gang already had those
  _standWith(nodeId, leg) {
    const node = this.mapData.nodes.find(n => n.id === nodeId)
    if (!node) return
    this._closePanels()
    this._step?.stop()
    this.currentNode = nodeId
    standAt(this.registry, nodeId, leg)
    if (GS.getLocationState(nodeId) === 'undiscovered') GS.setLocationState(nodeId, 'active')   // the gang found it, so we know it now
    this.partyDot.setPosition(node.x, node.y)
    this.ring.setPosition(node.x, node.y)
    this._drawPin()
    this._frameMap()
    this.updateNodeStates()
    this._prefetch()
    presence.share({ location: node.name, trip: null, node: nodeId, leg })
    if (GS.kevinLeft()) this._catchUp()   // he's probably back with the others
    this.hintText.setText(`the gang's at ${node.name}. now you are too.`)
  }

  // A street fight that's already going. If it's on the road, we walk on with them after.
  _joinLate(fight) {
    if (!fight.trip.startsWith('here:')) {
      const path = this.buildPath(this.currentNode, fight.trip)
      const at   = path?.waypoints[fight.idx]
      if (!at) return
      path.late = true
      this._closePanels()
      this.traveling = true
      this._trip     = { path, idx: fight.idx, targetId: fight.trip }
      this.partyDot.setPosition(at.x, at.y)
      this.ring.setPosition(at.x, at.y)
      presence.share({ location: null, trip: fight.trip })
    }
    this._joinFight(fight)
  }

  // Came in halfway, so what happens on arrival is for the others
  _arriveLate(nodeId) {
    this.traveling = false
    const gang = this._gang()
    this._standWith(nodeId, gang?.node === nodeId ? gang.leg : getLeg(this.registry) + 1)
    this._findFight()
  }

  // Is there a boss fight we should be in? True if we're off to it, null if nobody can say.
  async _findFight() {
    const roomCode = this.registry.get('roomCode')
    if (!roomCode) return null
    let fight
    try { fight = await fetchBattle(roomCode) } catch { return null }
    if (!fight?.live || !this._settled || !this.sys.isActive() || this.traveling || this._fight || this._battling) return false

    const here = new Set([this.registry.get('userId'), ...this._others().map(o => o.id)])
    if (!fight.roster.some(h => here.has(h.userId))) return false   // left over from people who quit
    if (fight.nodeId && fight.nodeId !== this.currentNode) this._standWith(fight.nodeId, getLeg(this.registry))
    this._startBattle(this.registry.get('heroId'), fight.bossId, true)
    return true
  }

  // We were gone long enough to miss how a street fight ended
  _leaveDeadFight() {
    const field = this.scene.get('Field')
    if (!this.sys.isSleeping() || !field.net?.shared || field.done || Object.keys(field.net.peers).length) return
    const gang = this._gang()
    if (!gang || this._others().some(o => o.fight?.fight === field.net.id)) return
    field.fightOver(gang.leg > getLeg(this.registry) || !!gang.trip || field.net.trip.startsWith('here:'))
  }

  // ── Travel ─────────────────────────────────────────────────────────────────

  // trip: the same on every phone that leaves on this vote. None if you're alone.
  travelTo(targetId, trip) {
    if (this.traveling) return
    this.traveling = true
    this._tripId   = trip
    this.panelOpen = false
    this._myVote   = null
    this._renderMyVote()
    this._closeVoteDialog()
    presence.share({ location: null, trip: targetId })   // on the road, and where to
    this._closePanels()
    this.pendingVotes = {}
    this.renderVotePips()
    this.hintText.setText('the gang is on the move...')

    const path = this.buildPath(this.currentNode, targetId)
    if (!path) { this.traveling = false; return }

    this.stepAlongPath(path, 0, targetId)
  }

  buildPath(fromId, toId) {
    // Breadth-first over edges: a phone that was cut off can be a trip
    // behind, and everyone still has to reach the place the gang voted for.
    const queue = [[fromId, []]]
    const seen  = new Set([fromId])
    while (queue.length) {
      const [id, legs] = queue.shift()
      if (id === toId) return this._joinLegs(fromId, legs)
      for (const edge of this.mapData.edges) {
        const next = edge.from === id ? edge.to : edge.to === id ? edge.from : null
        if (!next || seen.has(next)) continue
        seen.add(next)
        queue.push([next, [...legs, { edge, next }]])
      }
    }
    return null
  }

  _joinLegs(fromId, legs) {
    const point     = id => this.mapData.nodes.find(n => n.id === id)
    const waypoints = [point(fromId)]
    for (const { edge, next } of legs) {
      const wps = edge.to === next ? edge.waypoints : [...edge.waypoints].reverse()
      waypoints.push(...wps.map(([x, y]) => ({ x, y })), point(next))
    }
    return { waypoints, edge: legs.at(-1)?.edge }
  }

  stepAlongPath(path, idx, targetId) {
    if (idx >= path.waypoints.length) {
      if (path.late) this._arriveLate(targetId)
      else this.arriveAt(targetId)
      return
    }
    const { x, y } = path.waypoints[idx]
    this._trip  = { path, idx, targetId }
    this._fight = null
    this._step  = this.tweens.add({
      targets: [this.partyDot, this.ring],
      x, y,
      duration: STEP_MS,
      ease: 'Linear',
      onComplete: () => {
        if (idx > 0 && GS.poisonStep()) this.hintText.setText('the snake is still in there. you need cat food and a beer.')
        // Random encounter check mid-path (not on first or last waypoint)
        if (idx > 0 && idx < path.waypoints.length - 1 && this._leadsTrip() && Math.random() < path.edge.encounterRate && !this._slipBy()) {
          this.triggerEncounter(path, idx, targetId)
        } else {
          this.stepAlongPath(path, idx + 1, targetId)
        }
      }
    })
  }

  // Everyone else heading to the same place, or standing around in this one.
  // Presence can list a player twice.
  _mates() {
    const myId  = this.registry.get('userId')
    const here  = this._nodeName()
    const mates = this._members.filter(m => m.clientId !== myId &&
      (this.traveling ? m.data?.trip === this._trip?.targetId : m.data?.location === here))
    return Object.entries(Object.fromEntries(mates.map(m => [m.clientId, m.data])))
  }

  // One phone rolls encounters for the group, so a trip has one set of fights
  _leadsTrip() {
    const myId = this.registry.get('userId')
    if (this._gang()?.leg > getLeg(this.registry)) return false   // they're already there
    return this._mates().every(([id]) => id > myId)
  }

  _slipBy() {
    if (!GS.skipEncounter()) return false
    gang.share({ skipped: this._trip.targetId })   // everyone had it, so everyone's is used up
    this.hintText.setText('trouble up ahead. the gang knows a way around.')
    return true
  }

  // Something a friend did helped or hurt everyone with them
  _gangEffects({ nodeId, effects, arriving, skipped }) {
    const going = this.traveling && this._trip?.targetId
    if (skipped) { if (going === skipped) GS.skipEncounter(); return }
    if (going ? arriving && going === nodeId : this.currentNode === nodeId) applyEffectsRaw(effects)
  }

  _spotFound({ id, nodeId }) {
    if (!nodeId) {
      GS.spotFound(id)
      this.locationPanel.relayout()   // it may have opened or used up something here
    }
    else if (!this.traveling && nodeId === this.currentNode) GS.markSearched(id)
  }

  triggerEncounter(path, idx, targetId) {
    this.hintText.setText('random encounter!')
    const nodeId = this.currentNode, chaos = GS.getChaosLevel(nodeId)
    if (this.registry.get('roomCode')) {
      this._fight = newFight(targetId, undefined, idx)
      announce(this._fight, nodeId, chaos)
    }
    this._launchField({ path, idx, targetId }, nodeId, chaos)
  }

  // Stirring things up went badly: a street fight right here.
  // mobs: who shows up (see mobPool). win: effects to apply if you're still standing after.
  startBrawl({ mobs, win } = {}) {
    if (this.traveling || this._fight || this._battling || !this.sys.isActive()) return
    this._closePanels()
    const nodeId = this.currentNode, chaos = GS.getChaosLevel(nodeId)
    this._fight  = newFight('here:' + nodeId, mobs)
    this._spoils = win ? { fight: this._fight.id, win } : null
    if (this.registry.get('roomCode')) announce(this._fight, nodeId, chaos)
    this._launchField(null, nodeId, chaos)
  }

  startBoss(bossId) {
    if (this.traveling || !this.sys.isActive()) return
    this._startBattle(this.registry.get('heroId'), bossId)
  }

  // Someone on the same trip, or standing next to you, ran into trouble
  _joinFight({ fight, from, trip, nodeId, chaos, mobs, idx }) {
    if (this._battling || this.sys.isSleeping()) return
    if (trip !== (this.traveling ? this._trip?.targetId : 'here:' + this.currentNode)) return
    const theirs = { id: fight, host: from, trip, mobs, idx }
    if (this._fight) {
      // Already heading into one that started at the same moment. The lower id wins,
      // and once the fight is on screen it settles that itself.
      if (from < this._fight.host) this._fight = theirs
      return
    }
    this._fight = theirs
    this._step?.stop()
    if (!this.traveling) this._closePanels()
    this.hintText.setText('random encounter!')
    this._launchField(this.traveling ? this._trip : null, nodeId, chaos)
  }

  // Whatever was open, a fight or a trip interrupts it. No 'panel:closed' event.
  _closePanels() {
    this.panelOpen = false
    this.locationPanel.interrupt()
    this.schemePanel._destroy()
    this._closeVoteDialog()
  }

  // Field runs on top — Map sleeps, Field wakes us on completion
  _launchField(resumePath, nodeId = this.currentNode, chaos) {
    this._whenLoaded(() => {
      this._kevinArrives()   // he's in the fight, so he has to have shown up
      const mates = this._mates(), myId = this.registry.get('userId')
      if (this._fight && this.registry.get('roomCode')) showIn(this._fight, nodeId, chaos)
      this.scene.launch('Field', {
        heroId: this.registry.get('heroId'), returnTo: 'Map', resumePath, nodeId, chaos,
        fight: this.registry.get('roomCode') ? this._fight : null, mobs: this._fight?.mobs, friends: mates.map(([, d]) => lookOf(d)).filter(Boolean),
        slot: mates.filter(([id]) => id < myId).length
      })
      this.scene.sleep('Map')
    })
  }

  // join: a friend's fight, so only if it's still going
  _startBattle(heroId, bossId, join = false) {
    if (this._battling) return
    this._battling = true
    this._closePanels()
    // Nobody fights a boss without Kevin
    if (GS.kevinLeft()) {
      tellRoom(GS.closingName(GS.KEVIN_HOME))
      this._kevinReturns()
    }
    const taken = this._members.filter(m => m.clientId !== this.registry.get('userId')).map(m => m.data?.heroId)
    this._whenLoaded(() => {
      this._kevinArrives()   // he's in the fight, so he has to have shown up
      this.scene.start('Battle', { heroId, bossId, taken, join })
    })
  }

  // A friend ran into a boss. You're in it, or if you're on the road, on arrival.
  _joinBattle({ bossId, nodeId, userId }) {
    if (userId === this.registry.get('userId') || !this._settled) return
    if (this.traveling) this._bossAhead = { bossId, nodeId, at: Date.now() }
    else if (this.sys.isActive() && !this._fight) {
      if (nodeId && nodeId !== this.currentNode) this._standWith(nodeId, getLeg(this.registry))
      this._startBattle(this.registry.get('heroId'), bossId, true)
    }
  }

  // Called by Field scene when combat ends
  resumeTravel({ path, idx, targetId, survived, fight }) {
    // If a friend started one at the same moment and we ended up in theirs, they get paid
    if (GS.kevinLeft()) this.hintText.setText('kevin took the cow and went home. he said he was fine.')
    const spoils = (!fight || fight === this._spoils?.fight) && this._spoils?.win
    this._fight = this._spoils = null
    // Sat looking at the painting while everyone else walked on
    if (path && this._gang()?.leg > getLeg(this.registry)) {
      this.traveling = false
      return this._joinGang()
    }
    if (!survived) {
      this._wakeUpBack()
      this._regroup()
      return
    }
    // Fight came from stirring things up at a location, not from the road — nowhere to resume to
    if (!path) {
      if (this.traveling) return   // the gang voted to leave meanwhile
      this._openPanel(this.mapData.nodes.find(n => n.id === this.currentNode))
      if (spoils) this.locationPanel.showSpoils(spoils)
      this._regroup()
      this._findFight()
      return
    }
    this.stepAlongPath(path, idx + 1, targetId)
  }

  // Lost a street fight: back to the last place you were, a little worse for wear
  _wakeUpBack() {
    const node = this.mapData.nodes.find(n => n.id === this.currentNode)
    this.traveling = false
    this._step?.stop()
    this.partyDot.setPosition(node.x, node.y)
    this.ring.setPosition(node.x, node.y)
    this._frameMap()
    this.cameras.main.flash(900, 255, 255, 255)
    presence.share({ location: node.name, trip: null })
    this.updateNodeStates()
    this.hintText.setText(`you wake up at ${node.name}. nobody wants to talk about it.`)
  }

  async arriveAt(nodeId) {
    GS.revealLocation(nodeId)
    this.currentNode = nodeId
    this.registry.set('currentNode', nodeId)
    GS.startVisit()
    this.traveling   = false
    this._drawPin()
    const gang = this._gang(), leg = getLeg(this.registry)
    const late = gang?.node === nodeId && gang.leg > leg   // the others got here first
    standAt(this.registry, nodeId, late ? gang.leg : leg + 1)
    this._frameMap()
    this.hintText.setText('')
    this.updateNodeStates()
    this._prefetch()

    // Tick installations (income + complication rolls)
    await installTick()

    if (GS.kevinLeft()) {
      // Friends arriving with you close it on their own phones, so everyone gets the note
      const back = GS.closingName(GS.KEVIN_HOME)
      GS.markEventTriggered(back)
      saveEvent(back)
      this._kevinReturns()
    }

    // Fire arrival events (scheme resolution, complication notices, etc.)
    const sceneEvents = await evalEvents('onArrive', { nodeId, heroId: this.registry.get('heroId'), trip: this._tripId })
    this._handleSceneEvents(sceneEvents)

    const node   = this.mapData.nodes.find(n => n.id === nodeId)
    const heroId = this.registry.get('heroId')
    presence.share({ location: node.name, trip: null, node: nodeId, leg: getLeg(this.registry) })

    const ahead = this._bossAhead
    this._bossAhead = null
    if (ahead?.nodeId === nodeId && Date.now() - ahead.at < 60_000) {
      this._startBattle(heroId, ahead.bossId, true)
    } else if (this._bossWaiting(node)) {
      // Brief pause before launching battle
      this.time.delayedCall(800, async () => {
        // Late: they may have started, or even finished. Only start it ourselves if we can't tell.
        if (!late || await this._findFight() === null) this._startBattle(heroId, node.bossId)
      })
    } else {
      this._openPanel(node)
      if (!sceneEvents.some(e => e.type === 'trigger_boss')) this.locationPanel.showArrival(sceneEvents)
    }
  }

  // Boss locations start the fight when you walk in, until it's won
  _bossWaiting(node) { return node.type === 'boss' && GS.getLocationState(node.id) === 'active' }

  _handleSceneEvents(events) {
    const lines = events
      .filter(e => ['dialog', 'notify', 'return_event'].includes(e.type))
      .map(e => e.type === 'dialog'       ? `${calledNow(this.registry, e.speaker).name}: "${e.text}"`
              : e.type === 'return_event' ? `${e.title}. ${e.amount > 0 ? `+$${e.amount}` : 'no earnings.'}`
              : e.text)
    if (lines.length) {
      this.hintText.setText(lines[0])
      for (let i = 1; i < lines.length; i++) {
        this.time.delayedCall(i * 2800, () => this.hintText?.setText(lines[i]))
      }
    }

    const bossTrigger = events.find(e => e.type === 'trigger_boss')
    if (bossTrigger) {
      const heroId  = this.registry.get('heroId')
      const delay   = lines.length * 2800 + 800
      this.time.delayedCall(delay, () => {
        this._startBattle(heroId, bossTrigger.bossId)
      })
    }
  }
}
