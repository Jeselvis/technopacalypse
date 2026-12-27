import Phaser from 'phaser'
import { votes, presence } from '../lib/ably.js'
import { gameEvents } from '../lib/socket.js'
import { setChatRoomCode, setChatHero, kevinMessage } from '../lib/chatPanel.js'
import LocationMap from '../lib/locationMap.js'
import InventoryPanel from '../lib/inventoryPanel.js'
import SchemePanel from '../lib/schemePanel.js'
import { evaluate as evalEvents } from '../systems/EventSystem.js'
import { initReactiveEvents } from '../systems/EventBus.js'
import { hiddenSpotActions } from '../lib/socket.js'
import { tick as installTick } from '../systems/InstallationSystem.js'
import * as GS from '../lib/gameState.js'

const NODE_R   = 10
const COLORS   = { town: 0xffc93b, field: 0x7a6a9a, boss: 0x7a4a9a }
const STEP_MS  = 1100  // ms per waypoint step during travel

export default class Map extends Phaser.Scene {
  constructor() { super('Map') }

  create({ heroId } = {}) {
    initReactiveEvents()
    hiddenSpotActions.onLoad(({ spotId, effects, notify }) => GS.loadHiddenSpot(spotId, effects ?? [], notify ?? null))
    hiddenSpotActions.onClear(({ spotId }) => GS.clearHiddenSpotPayload(spotId))
    if (heroId) this.registry.set('heroId', heroId)
    const resolvedHero = heroId ?? this.registry.get('heroId')
    setChatHero(resolvedHero)
    presence.setHero(resolvedHero)

    if (this.textures.exists('bg_map')) this.add.image(480, 270, 'bg_map').setDisplaySize(960, 540)
    this.mapData     = this.cache.json.get('map')
    this.currentNode = this.registry.get('currentNode') ?? this.mapData.start
    this.traveling   = false
    this.pendingVotes = {}   // userId → nodeId (local mirror of server votes)

    const roomCode = this.registry.get('roomCode')
    if (roomCode) setChatRoomCode(roomCode)

    this.locationPanel  = new LocationMap(this)
    this.inventoryPanel = new InventoryPanel(this)
    this.schemePanel    = new SchemePanel(this)
    this._reachableSet  = new Set()
    this._playerCount   = 1
    this._myVote        = null
    this._myVoteText    = null

    // Track real player count for solo vs multiplayer travel
    presence.on(members => {
      this._playerCount = new Set(members.map(m => m.clientId).filter(id => id !== 'kevin-bot')).size
    })
    this.events.on('panel:closed', () => { this.panelOpen = false; this.updateNodeStates() })
    this.panelOpen = false

    this.drawMap()
    this.drawParty()
    this.drawUI()
    this.subscribeVotes()
    this.subscribeGameEvents()
    this.updateNodeStates()

    // HUD runs on top permanently — launch once, never stop
    if (!this.scene.isActive('HUD')) this.scene.launch('HUD')
  }

  // ── Visibility helpers ────────────────────────────────────────────────────

  _isNodeVisible(node) {
    if (!node.revealedAfter) return true
    if (this._allCleared()) return true
    const s = GS.getLocationState(node.revealedAfter)
    return s === 'cleared' || s === 'controlled'
  }

  _allCleared() {
    return this.mapData.nodes
      .filter(n => n.id !== 'paddy')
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
      const g    = this.add.graphics()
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

      const zone = this.add.zone(node.x, node.y, 36, 36)
      if (visible) zone.setInteractive({ useHandCursor: true })
      zone.on('pointerover', () => this.onNodeHover(node))
      zone.on('pointerout',  () => this.onNodeOut())
      zone.on('pointerdown', () => this.onNodeClick(node))

      const voteContainer = this.add.container(node.x - 20, node.y - NODE_R - 20)
      this.nodeSprites[node.id] = { dot, dotBg, zone, voteContainer, label, pulseRing, glowCircle, _wasVisible: visible }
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
    sprites.zone.setInteractive({ useHandCursor: true })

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
    this.ring = this.add.circle(node.x, node.y, 10, 0xb6ff3b, 0)
      .setStrokeStyle(1.5, 0xb6ff3b).setDepth(4)
    this.tweens.add({ targets: this.ring, scaleX: 2.5, scaleY: 2.5, alpha: 0, duration: 1200, repeat: -1 })

    // Container holds the tiny character sprites
    this.partyDot = this.add.container(node.x, node.y).setDepth(5)
    this._buildPartySprites()
  }

  _buildPartySprites() {
    const heroId = this.registry.get('heroId') ?? 'paladin'
    const tex    = `${heroId}_static`
    const SCALE  = 0.1

    // Hero only — Kevin arrives separately after a delay
    if (this.textures.exists(tex)) {
      this.partyDot.add(this.add.image(-5, 0, tex).setScale(SCALE).setOrigin(0.5, 1))
    } else {
      this.partyDot.add(this.add.circle(-5, -4, 4, 0xb6ff3b))
    }

    // Kevin always arrives — just not instantly
    const delay = Phaser.Math.Between(8000, 22000)
    this.time.delayedCall(delay, () => this._kevinArrives())
  }

  _kevinArrives() {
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

    // Add Kevin's sprite to the party container
    const tex   = 'kevin_static'
    const SCALE = 0.16
    if (this.textures.exists(tex)) {
      this.partyDot?.add(this.add.image(5, 0, tex).setScale(SCALE).setOrigin(0.5, 1))
    } else {
      this.partyDot?.add(this.add.circle(5, -4, 4, 0x7a6a9a))
    }
  }

  drawUI() {
    // Vote / travel hint
    this.hintText = this.add.text(16, 500, '', {
      fontFamily: 'monospace', fontSize: 12, color: '#8a7aaa'
    })

    // Location pin — sits above current node, moves on travel
    this.locationPin = this.add.graphics().setDepth(3)
    this._drawPin()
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
    const type = { town: 'Town', field: 'Encounter area', boss: '⚠ Boss' }[node.type] ?? ''
    this.hintText.setText(`${node.name}  —  ${type}  · click to vote`)
  }

  onNodeOut() { this.hintText.setText('') }

  onNodeClick(node) {
    if (this.traveling) return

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

  // ── Vote subscription ──────────────────────────────────────────────────────

  subscribeGameEvents() {
    gameEvents.onField(() => {
      if (this.traveling || this.scene.isActive('Field')) return
      const heroId = this.registry.get('heroId')
      this.hintText.setText('the gang is stirring things up...')
      this.time.delayedCall(600, () => {
        this.scene.launch('Field', { heroId, returnTo: 'Map', resumePath: null, nodeId: this.currentNode })
        this.scene.sleep('Map')
      })
    })

    gameEvents.onChaos(({ nodeId, level }) => {
      GS.setChaosLevel(nodeId, level)
    })
  }

  subscribeVotes() {
    votes.on(({ votes: voteMap }) => {
      this.pendingVotes = voteMap
      this.renderVotePips()
    })

    votes.onResolved(({ nodeId }) => {
      this.travelTo(nodeId)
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
        const pip = this.add.circle(i * 10, 0, 3.5, 0xb6ff3b)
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

    // Position dialog near the node but keep it on screen
    const DW = 220, DH = 110
    const dx = Phaser.Math.Clamp(node.x + 16, 10, 960 - DW - 10)
    const dy = Phaser.Math.Clamp(node.y - DH - 10, 10, 540 - DH - 10)

    this._voteDialog = this.add.container(dx, dy).setDepth(8)

    const bg = this.add.rectangle(DW / 2, DH / 2, DW, DH, 0x150c28)
      .setStrokeStyle(1, 0x3a2060)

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
      this._myVote = node.id
      this._renderMyVote()
      this.hintText.setText(`voted for ${node.name} — waiting for the gang...`)
      votes.cast(node.id).catch(() => {
        this._myVote = null
        this._renderMyVote()
        this.hintText.setText("your vote didn't go through. try again")
      })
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

    this._myVoteText = this.add.text(node.x + NODE_R + 4, node.y - NODE_R - 4, '✓', {
      fontFamily: 'monospace', fontSize: 13, color: '#ffc93b', fontStyle: 'bold'
    }).setOrigin(0, 1).setDepth(4)

    // Gentle pulse
    this.tweens.add({
      targets: this._myVoteText,
      alpha: { from: 0.6, to: 1 },
      duration: 700, yoyo: true, repeat: -1
    })
  }

  // ── Travel ─────────────────────────────────────────────────────────────────

  travelTo(targetId) {
    if (this.traveling) return
    this.traveling = true
    this.panelOpen = false
    this._myVote   = null
    this._renderMyVote()
    this._closeVoteDialog()
    presence.updateLocation(null)   // clear location while on the road
    this.locationPanel._destroy()   // close panel, no 'panel:closed' event (travel owns the state now)
    this.pendingVotes = {}
    this.renderVotePips()
    this.hintText.setText('the gang is on the move...')

    const path = this.buildPath(this.currentNode, targetId)
    if (!path) { this.traveling = false; return }

    this.stepAlongPath(path, 0, targetId)
  }

  buildPath(fromId, toId) {
    // Breadth-first over edges: players can be at different spots (rejoining restarts
    // at Paddy's), and everyone still has to reach the place the gang voted for.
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
      this.arriveAt(targetId)
      return
    }
    const { x, y } = path.waypoints[idx]
    this.tweens.add({
      targets: [this.partyDot, this.ring],
      x, y,
      duration: STEP_MS,
      ease: 'Linear',
      onComplete: () => {
        // Random encounter check mid-path (not on first or last waypoint)
        if (idx > 0 && idx < path.waypoints.length - 1 && Math.random() < path.edge.encounterRate) {
          this.triggerEncounter(path, idx, targetId)
        } else {
          this.stepAlongPath(path, idx + 1, targetId)
        }
      }
    })
  }

  triggerEncounter(path, idx, targetId) {
    const heroId = this.registry.get('heroId')
    this.hintText.setText('random encounter!')
    // Launch Field on top — Map sleeps, Field will wake us on completion
    this.scene.launch('Field', { heroId, returnTo: 'Map', resumePath: { path, idx, targetId }, nodeId: this.currentNode })
    this.scene.sleep('Map')
  }

  // Called by Field scene when combat ends
  resumeTravel({ path, idx, targetId, survived }) {
    if (!survived) {
      this.traveling = false
      this.hintText.setText('the gang regroups...')
      return
    }
    this.stepAlongPath(path, idx + 1, targetId)
  }

  async arriveAt(nodeId) {
    this.currentNode = nodeId
    this.registry.set('currentNode', nodeId)
    this.traveling   = false
    this._drawPin()
    this.hintText.setText('')
    this.updateNodeStates()

    // Tick installations (income + complication rolls)
    await installTick()

    // Fire arrival events (scheme resolution, complication notices, etc.)
    const sceneEvents = await evalEvents('onArrive', { nodeId, heroId: this.registry.get('heroId') })
    this._handleSceneEvents(sceneEvents)

    const node   = this.mapData.nodes.find(n => n.id === nodeId)
    const heroId = this.registry.get('heroId')
    presence.updateLocation(node.name)

    if (node.type === 'boss') {
      // Brief pause before launching battle
      this.time.delayedCall(800, () => {
        this.scene.start('Battle', { heroId, bossId: node.bossId })
      })
    } else {
      this._openPanel(node)
    }
  }

  _handleSceneEvents(events) {
    const lines = events
      .filter(e => e.type === 'dialog' || e.type === 'notify')
      .map(e => e.type === 'dialog' ? `${e.speaker}: "${e.text}"` : e.text)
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
        this.scene.start('Battle', { heroId, bossId: bossTrigger.bossId })
      })
    }
  }
}
