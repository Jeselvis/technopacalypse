import * as GS from './gameState.js'
import * as InstallationSystem from '../systems/InstallationSystem.js'
import { collect as collectInstallation } from '../systems/InstallationSystem.js'
import { inventoryActions } from './socket.js'

// Panel sits on the left ~330px, leaving map + chat on the right.
const PX = 16    // panel left margin
const PY = 56    // panel top margin
const PW = 300   // panel width
const BTN_H = 38
const BTN_GAP = 8

// ── Static installation config ─────────────────────────────────────────────
// Maps nodeId → { type, setupLabel } for nodes that support installations.
const NODE_INSTALLATIONS = {
  paddy:  { type: 'paddys_bar_shift', setupLabel: 'Start Bar Shift (free)' },
  dairy:  { type: 'frank_dairy',      setupLabel: "Frank's Dairy (free)"   },
}

// ── Badge display per state ────────────────────────────────────────────────
function stateBadge(node, state) {
  if (state === 'controlled') return { text: '★  Controlled', color: '#ffc93b' }
  if (state === 'cleared')    return { text: '✓  Cleared',    color: '#b6ff3b' }
  if (node.type === 'boss')   return { text: '⚠  Boss Lair',  color: '#ff4f6a' }
  if (node.type === 'town')   return { text: 'Town',          color: '#7a6a9a' }
  return { text: 'Field', color: '#7a6a9a' }
}

// ── Action builder ─────────────────────────────────────────────────────────
function buildActions(node, panel) {
  const state    = GS.getLocationState(node.id)
  const installs = GS.getInstallations()
  const install  = installs[node.id]
  const gold     = GS.getGold()
  const actions  = []

  // Rest — towns only
  if (node.type === 'town') {
    const cost    = 20
    const canRest = gold >= cost
    actions.push({
      id: 'rest', label: 'Rest (heal party)', sublabel: `$${cost}`,
      disabled: !canRest,
      execute: () => {
        if (!GS.spendGold(cost)) return
        GS.healParty(60)
        panel.refresh()
      }
    })
  }

  // Shop — node has listed items
  const shopIds = getShopIds(node, state)
  if (shopIds.length > 0) {
    actions.push({
      id: 'shop', label: 'Shop', sublabel: `${shopIds.length} items`,
      execute: () => panel.openShop(node, shopIds)
    })
  }

  // Installation: collect if running and has earnings
  if (install && install.pendingGold >= 1) {
    const amount = Math.floor(install.pendingGold)
    actions.push({
      id: 'collect',
      label: 'Collect Earnings',
      sublabel: `~$${amount}`,
      execute: async (_, panel) => {
        const { amount, items, event } = await collectInstallation(node.id)
        if (event) panel._showReturnEvent(event, amount, items)
        else panel.refresh()
      }
    })
  }

  // Installation: set up if none running and location supports it
  const installCfg = NODE_INSTALLATIONS[node.id]
  if (installCfg && !install) {
    const requiredState = node.id === 'dairy' ? ['cleared', 'controlled'] : ['controlled']
    if (requiredState.includes(state)) {
      actions.push({
        id: 'install', label: installCfg.setupLabel,
        execute: async () => {
          await InstallationSystem.setup(node.id, installCfg.type)
          panel.refresh()
        }
      })
    }
  }

  // Always last: leave
  actions.push({
    id: 'leave', label: 'Hit the Road',
    execute: () => panel.close()
  })

  return actions
}

function getShopIds(node, state) {
  const ids = [...(node.shop ?? [])]
  // Post-cleared dairy unlocks special items
  if (node.id === 'dairy' && (state === 'cleared' || state === 'controlled')) {
    for (const id of ['milk_jar', 'cream_brick', 'lactose_potion']) {
      if (!ids.includes(id)) ids.push(id)
    }
  }
  return ids
}

// ── LocationPanel class ────────────────────────────────────────────────────

export default class LocationPanel {
  constructor(scene) {
    this.scene       = scene
    this._container  = null
    this._shopPanel  = null
    this._node       = null
    this.isOpen      = false
  }

  open(node) {
    this._destroy()
    this._node  = node
    this.isOpen = true
    this._render(node)
  }

  close() {
    this._destroy()
    this.scene.events.emit('panel:closed')
  }

  refresh() {
    if (this._node) this.open(this._node)
  }

  // ── Rendering ──────────────────────────────────────────────────────────────

  _render(node) {
    const { scene } = this
    const state   = GS.getLocationState(node.id)
    const actions = buildActions(node, this)
    const badge   = stateBadge(node, state)
    const install = GS.getInstallations()[node.id]

    const panelH = 86 + actions.length * (BTN_H + BTN_GAP) + (install?.complications?.length ? 28 : 0)

    this._container = scene.add.container(0, 0).setDepth(10)

    // Full-screen backdrop — click anywhere outside panel to close
    const backdrop = scene.add.rectangle(480, 270, 960, 540, 0x000000, 0)
      .setInteractive()
    backdrop.on('pointerdown', () => this.close())

    // Left-side strip — location background image if available, else dark fill
    const stripW = PX + PW + 20
    let strip
    const bgKey = 'bg_' + node.id
    if (scene.textures.exists(bgKey)) {
      strip = scene.add.image(stripW / 2, 270, bgKey)
        .setDisplaySize(stripW, 540)
        .setAlpha(0.45)
    } else {
      strip = scene.add.rectangle(0, 0, stripW, 540, 0x0d0716, 0.82).setOrigin(0, 0)
    }

    // Panel bg
    const bg = scene.add.rectangle(PX + PW / 2, PY + panelH / 2, PW, panelH, 0x150c28)
      .setStrokeStyle(1, 0x2a1a4a)

    // Node name
    const title = scene.add.text(PX + 14, PY + 14, node.name, {
      fontFamily: 'monospace', fontSize: 15, color: '#ffc93b', fontStyle: 'bold'
    })

    // State badge
    const badgeTxt = scene.add.text(PX + 14, PY + 36, badge.text, {
      fontFamily: 'monospace', fontSize: 10, color: badge.color
    })

    // Complication warning
    const objs = [backdrop, strip, bg, title, badgeTxt]
    let warningH = 0
    if (install?.complications?.length) {
      const compTxt = scene.add.text(PX + 14, PY + 54, `⚠  ${install.complications[0].replace(/_/g, ' ')}`, {
        fontFamily: 'monospace', fontSize: 10, color: '#ff4f6a'
      })
      objs.push(compTxt)
      warningH = 24
    }

    // Divider
    const divY = PY + 54 + warningH
    const div  = scene.add.graphics()
    div.lineStyle(1, 0x2a1a4a, 1)
    div.lineBetween(PX + 10, divY, PX + PW - 10, divY)
    objs.push(div)

    // Action buttons
    const btnY0 = divY + 10
    for (let i = 0; i < actions.length; i++) {
      this._addButton(actions[i], btnY0 + i * (BTN_H + BTN_GAP), objs)
    }

    this._container.add(objs)

    // Fade in
    this._container.setAlpha(0)
    scene.tweens.add({ targets: this._container, alpha: 1, duration: 180 })
  }

  _addButton(action, y, objs) {
    const { scene } = this
    const isLeave   = action.id === 'leave'
    const disabled  = !!action.disabled

    const normalColor = isLeave ? 0x2a1040 : disabled ? 0x0e0a1a : 0x1a1035
    const hoverColor  = isLeave ? 0x3a1858 : 0x252048
    const textColor   = isLeave ? '#ffc93b' : disabled ? '#3a2a5a' : '#b6ff3b'

    const btnX = PX + 14
    const btnW = PW - 28

    const bg = scene.add.rectangle(btnX + btnW / 2, y + BTN_H / 2, btnW, BTN_H, normalColor)
    const lbl = scene.add.text(btnX + 10, y + 11, action.label, {
      fontFamily: 'monospace', fontSize: 12, color: textColor
    })
    objs.push(bg, lbl)

    if (action.sublabel) {
      const sub = scene.add.text(btnX + btnW - 10, y + 11, action.sublabel, {
        fontFamily: 'monospace', fontSize: 10, color: '#5a4a7a'
      }).setOrigin(1, 0)
      objs.push(sub)
    }

    if (!disabled) {
      bg.setInteractive({ useHandCursor: true })
      bg.on('pointerover', () => bg.setFillStyle(hoverColor))
      bg.on('pointerout',  () => bg.setFillStyle(normalColor))
      bg.on('pointerdown', () => action.execute(action, this))
    }
  }

  // ── Shop sub-panel ─────────────────────────────────────────────────────────

  openShop(node, itemIds) {
    this._shopPanel?.destroy()
    const { scene }  = this
    const itemDefs   = scene.cache.json.get('items') ?? {}
    const shopItems  = itemIds.map(id => ({ id, ...(itemDefs[id] ?? { name: id, cost: 99 }) }))

    // Check server for items left at this location (dropped/sold before)
    inventoryActions.check(node.id)
    const returned = GS.getLocationItems(node.id)
      .map(e => ({ ...e, ...(itemDefs[e.id] ?? { name: e.id }), isReturn: true }))

    const allRows  = [...shopItems, ...returned]
    const SW = 300
    const SX = PX + PW + 8
    const SY = PY
    const SH = 48 + (returned.length ? 24 : 0) + allRows.length * 70

    this._shopPanel = scene.add.container(0, 0).setDepth(11)
    const objs = []

    objs.push(
      scene.add.rectangle(SX + SW / 2, SY + SH / 2, SW, SH, 0x0f0820).setStrokeStyle(1, 0x2a1a4a),
      scene.add.text(SX + 14, SY + 14, 'Shop', { fontFamily: 'monospace', fontSize: 14, color: '#ffc93b', fontStyle: 'bold' })
    )

    const closeBtn = scene.add.text(SX + SW - 14, SY + 14, '✕', {
      fontFamily: 'monospace', fontSize: 13, color: '#5a4a7a'
    }).setOrigin(1, 0).setInteractive({ useHandCursor: true })
    closeBtn.on('pointerover', () => closeBtn.setColor('#ffc93b'))
    closeBtn.on('pointerout',  () => closeBtn.setColor('#5a4a7a'))
    closeBtn.on('pointerdown', () => { this._shopPanel?.destroy(); this._shopPanel = null })
    objs.push(closeBtn)

    let rowOffset = 46

    if (returned.length) {
      objs.push(scene.add.text(SX + 14, SY + rowOffset, 'found here:', {
        fontFamily: 'monospace', fontSize: 10, color: '#5a4a7a', fontStyle: 'italic'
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
      const iconX   = SX + 18 + 20
      const textX   = SX + 18 + 48

      objs.push(
        scene.add.rectangle(SX + SW / 2, rowY + 32, SW - 16, 62, 0x150c28)
          .setStrokeStyle(1, item.isReturn ? 0x2a3a1a : 0x1a1035)
      )
      if (scene.textures.exists(iconKey)) {
        objs.push(scene.add.image(iconX, rowY + 31, iconKey).setDisplaySize(40, 40))
      }
      objs.push(
        scene.add.text(textX, rowY + 8, item.name ?? item.id, {
          fontFamily: 'monospace', fontSize: 12, color: item.isReturn ? '#b6ff3b' : '#ffc93b'
        }),
        scene.add.text(textX, rowY + 26, item.description ?? '', {
          fontFamily: 'monospace', fontSize: 10, color: '#5a4a7a', wordWrap: { width: SW - 80 - 48 }
        }),
        scene.add.text(SX + SW - 20, rowY + 8, `$${price}`, {
          fontFamily: 'monospace', fontSize: 11, color: canBuy ? '#b6ff3b' : '#5a3a3a'
        }).setOrigin(1, 0)
      )

      if (canBuy) {
        const lbl    = item.isReturn ? 'TAKE' : 'BUY'
        const buyBtn = scene.add.text(SX + SW - 20, rowY + 42, lbl, {
          fontFamily: 'monospace', fontSize: 11, color: '#b6ff3b'
        }).setOrigin(1, 0).setInteractive({ useHandCursor: true })
        buyBtn.on('pointerover', () => buyBtn.setColor('#ffc93b'))
        buyBtn.on('pointerout',  () => buyBtn.setColor('#b6ff3b'))
        buyBtn.on('pointerdown', () => {
          if (item.isReturn) inventoryActions.buyback(item.id, price, node.id)
          else               inventoryActions.buy(item.id, price, node.id)
          this.openShop(node, itemIds)
        })
        objs.push(buyBtn)
      }

      rowOffset += 70
    }

    this._shopPanel.add(objs)
  }

  // ── Return event modal ────────────────────────────────────────────────────

  _showReturnEvent({ title, text }, amount, items = []) {
    const { scene }   = this
    const itemDefs    = scene.cache.json.get('items') ?? {}
    const itemNames   = items.map(id => itemDefs[id]?.name ?? id)
    const hasItems    = itemNames.length > 0
    const modalH      = 200 + (hasItems ? 28 : 0)
    const modal       = scene.add.container(0, 0).setDepth(12)

    const dim = scene.add.rectangle(480, 270, 960, 540, 0x000000, 0.65).setInteractive()
    const bg  = scene.add.rectangle(480, 270, 420, modalH, 0x150c28).setStrokeStyle(1, 0xffc93b)
    const top = 270 - modalH / 2

    const titleTxt = scene.add.text(480, top + 18, title, {
      fontFamily: 'monospace', fontSize: 14, color: '#ffc93b', fontStyle: 'bold'
    }).setOrigin(0.5, 0)

    const bodyTxt = scene.add.text(480, top + 44, text, {
      fontFamily: 'monospace', fontSize: 11, color: '#7a6a9a',
      wordWrap: { width: 380 }, align: 'center'
    }).setOrigin(0.5, 0)

    const goldTxt = scene.add.text(480, top + modalH - 58,
      amount > 0 ? `+$${amount}` : 'no earnings',
      { fontFamily: 'monospace', fontSize: 13, color: amount > 0 ? '#b6ff3b' : '#ff4f6a' }
    ).setOrigin(0.5)

    const objs = [dim, bg, titleTxt, bodyTxt, goldTxt]

    if (hasItems) {
      objs.push(scene.add.text(480, top + modalH - 38,
        `found: ${itemNames.join(', ')}`,
        { fontFamily: 'monospace', fontSize: 11, color: '#b6ff3b' }
      ).setOrigin(0.5))
    }

    const okBtn = scene.add.text(480, top + modalH - 16, '[ ok ]', {
      fontFamily: 'monospace', fontSize: 13, color: '#5a4a7a'
    }).setOrigin(0.5, 1).setInteractive({ useHandCursor: true })
    okBtn.on('pointerover', () => okBtn.setColor('#ffc93b'))
    okBtn.on('pointerout',  () => okBtn.setColor('#5a4a7a'))
    okBtn.on('pointerdown', () => { modal.destroy(); this.refresh() })
    dim.on('pointerdown',   () => { modal.destroy(); this.refresh() })
    objs.push(okBtn)

    modal.add(objs)
    modal.setAlpha(0)
    scene.tweens.add({ targets: modal, alpha: 1, duration: 150 })
  }

  // ── Cleanup ────────────────────────────────────────────────────────────────

  _destroy() {
    this._container?.destroy()
    this._shopPanel?.destroy()
    this._container = null
    this._shopPanel = null
    this.isOpen     = false
    this._node      = null
  }
}
