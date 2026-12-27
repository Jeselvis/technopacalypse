import * as GS from './gameState.js'
import { inventoryActions } from './socket.js'
import { viewRect, COVER } from './viewport.js'

const PW       = 440
const PH_ROW   = 64
const PH_HEADER = 58

// open(scene, options)
// options.mode:   'map' | 'battle'
// options.nodeId: current location id (enables sell prices)
// options.onUse(itemId, itemDef): battle callback — caller applies effect
import { resolveItemUse, applyItemEffectsMap } from '../systems/ItemSystem.js'
// options.onClose(): optional

export default class InventoryPanel {
  constructor(scene) {
    this.scene      = scene
    this._container = null
    this._confirmId = null   // itemId currently in confirm state
    this.isOpen     = false
  }

  open(options = {}) {
    this._destroy()
    this._options = options
    this.isOpen   = true
    this._render()
  }

  close() {
    this._destroy()
    this._options?.onClose?.()
  }

  refresh() { if (this._options) this.open(this._options) }

  // ── Rendering ──────────────────────────────────────────────────────────────

  _render() {
    const { scene }        = this
    const { mode, nodeId } = this._options ?? {}
    const inventory        = GS.getInventory()
    const itemDefs         = scene.cache.json.get('items') ?? {}
    const items            = inventory
      .filter(i => i.qty > 0)
      .map(i => ({ ...i, ...(itemDefs[i.id] ?? {}) }))

    const panelH = PH_HEADER + Math.max(1, items.length) * PH_ROW + 16
    const cx = 480, cy = 270

    this._container = scene.add.container(0, 0).setDepth(20)
    const objs = []

    // Dim backdrop — click outside closes
    const dim = scene.add.rectangle(480, 270, COVER, COVER, 0x000000, 0.6).setInteractive()
    dim.on('pointerdown', () => this.close())

    // Panel
    const bg = scene.add.rectangle(cx, cy, PW, panelH, 0x150c28)
      .setStrokeStyle(1, 0x3a2060)

    const title = scene.add.text(cx - PW / 2 + 16, cy - panelH / 2 + 14, 'THE BAG', {
      fontFamily: 'monospace', fontSize: 14, color: '#ffc93b', fontStyle: 'bold'
    })
    const sharedLbl = scene.add.text(cx - PW / 2 + 16, cy - panelH / 2 + 32, 'shared with the gang', {
      fontFamily: 'monospace', fontSize: 9, color: '#5a4a7a'
    })
    const goldTxt = scene.add.text(cx + PW / 2 - 48, cy - panelH / 2 + 14,
      `$${GS.getGold()}`, { fontFamily: 'monospace', fontSize: 13, color: '#b6ff3b' }
    ).setOrigin(1, 0)
    const closeBtn = scene.add.text(cx + PW / 2 - 8, cy - panelH / 2 + 8, '✕', {
      fontFamily: 'monospace', fontSize: 18, color: '#8a7aaa',
      padding: { x: 10, y: 8 }
    }).setOrigin(1, 0).setInteractive({ useHandCursor: true })
    closeBtn.on('pointerover', () => closeBtn.setColor('#ffc93b'))
    closeBtn.on('pointerout',  () => closeBtn.setColor('#8a7aaa'))
    closeBtn.on('pointerdown', (p) => { p.event.stopPropagation(); this.close() })

    objs.push(dim, bg, title, sharedLbl, goldTxt, closeBtn)

    if (items.length === 0) {
      objs.push(scene.add.text(cx, cy, 'nothing in the bag.', {
        fontFamily: 'monospace', fontSize: 12, color: '#7a6a9a'
      }).setOrigin(0.5))
    }

    const rowY0 = cy - panelH / 2 + PH_HEADER
    for (let i = 0; i < items.length; i++) {
      const item = items[i]
      const ry   = rowY0 + i * PH_ROW
      const rx   = cx - PW / 2 + 12

      const rowBg = scene.add.rectangle(cx, ry + PH_ROW / 2, PW - 16, PH_ROW - 6, 0x1a1035)
      objs.push(rowBg)

      // Icon
      const iconKey = item.icon ?? ('icon_' + item.id)
      if (scene.textures.exists(iconKey)) {
        objs.push(scene.add.image(rx + 20, ry + PH_ROW / 2, iconKey).setDisplaySize(40, 40))
      }

      const textX = rx + 48
      objs.push(
        scene.add.text(textX, ry + 8, `${item.name ?? item.id}  ×${item.qty}`, {
          fontFamily: 'monospace', fontSize: 12, color: '#ffc93b'
        }),
        scene.add.text(textX, ry + 26, item.description ?? '', {
          fontFamily: 'monospace', fontSize: 10, color: '#8a7aaa',
          wordWrap: { width: 160 }
        })
      )

      if (this._confirmId === item.id + '_drop' || this._confirmId === item.id + '_sell') {
        objs.push(...this._buildConfirm(item, cx, ry, nodeId))
      } else {
        objs.push(...this._buildActions(item, mode, nodeId, cx, ry))
      }
    }

    this._container.add(objs)

    // A full bag can be taller than a sideways phone — shrink to fit, around the center
    const fit = Math.min(1, (viewRect(scene).h - 16) / panelH)
    this._container.setScale(fit).setPosition(cx * (1 - fit), cy * (1 - fit))
    this._container.setAlpha(0)
    scene.tweens.add({ targets: this._container, alpha: 1, duration: 150 })
  }

  _buildActions(item, mode, nodeId, cx, ry) {
    const { scene } = this
    const objs      = []
    const btnX      = cx + PW / 2 - 14
    const sellPrice = item.sellPrices?.[nodeId]
    let   offset    = 0

    // USE button — battle only or map (consumables)
    if (item.consumable) {
      const lbl   = mode === 'battle' ? 'USE' : 'USE'
      const color = '#b6ff3b'
      const btn   = scene.add.text(btnX - offset, ry + PH_ROW / 2, lbl, {
        fontFamily: 'monospace', fontSize: 12, color,
        padding: { x: 10, y: 10 }
      }).setOrigin(1, 0.5).setInteractive({ useHandCursor: true })
      btn.on('pointerover', () => btn.setColor('#ffc93b'))
      btn.on('pointerout',  () => btn.setColor(color))
      btn.on('pointerdown', (p) => {
        p.event.stopPropagation()
        if (mode === 'battle') {
          inventoryActions.use(item.id)
          this._options?.onUse?.(item.id, item)
          this.close()
        } else {
          inventoryActions.use(item.id)
          const { effects, notify } = resolveItemUse(item, 'map')
          const results = applyItemEffectsMap(effects)
          const msg = notify ?? results.join(', ')
          if (msg) {
            const toast = scene.add.text(480, 460, msg, {
              fontFamily: 'monospace', fontSize: 11, color: '#b6ff3b',
              backgroundColor: '#0d0716', padding: { x: 8, y: 6 }
            }).setOrigin(0.5).setDepth(99)
            scene.time.delayedCall(1800, () => toast?.destroy())
          }
          this.close()
        }
      })
      objs.push(btn)
      offset += 44
    }

    // SELL button — only if item has a sell price at this location
    if (sellPrice !== undefined && sellPrice > 0) {
      const btn = scene.add.text(btnX - offset, ry + PH_ROW / 2, `SELL $${sellPrice}`, {
        fontFamily: 'monospace', fontSize: 12, color: '#7a6a9a',
        padding: { x: 10, y: 10 }
      }).setOrigin(1, 0.5).setInteractive({ useHandCursor: true })
      btn.on('pointerover', () => btn.setColor('#ffc93b'))
      btn.on('pointerout',  () => btn.setColor('#7a6a9a'))
      btn.on('pointerdown', (p) => {
        p.event.stopPropagation()
        this._confirmId = item.id + '_sell'
        this.refresh()
      })
      objs.push(btn)
      offset += 70
    }

    // DROP button — always available, requires confirm
    const dropBtn = scene.add.text(btnX - offset, ry + PH_ROW / 2, 'DROP', {
      fontFamily: 'monospace', fontSize: 12, color: '#7a6a9a',
      padding: { x: 10, y: 10 }
    }).setOrigin(1, 0.5).setInteractive({ useHandCursor: true })
    dropBtn.on('pointerover', () => dropBtn.setColor('#ff4f6a'))
    dropBtn.on('pointerout',  () => dropBtn.setColor('#7a6a9a'))
    dropBtn.on('pointerdown', (p) => {
      p.event.stopPropagation()
      this._confirmId = item.id + '_drop'
      this.refresh()
    })
    objs.push(dropBtn)

    return objs
  }

  _buildConfirm(item, cx, ry, nodeId) {
    const { scene } = this
    const objs  = []
    const isSell = this._confirmId === item.id + '_sell'
    const sellPrice = item.sellPrices?.[nodeId] ?? Math.floor((item.cost ?? 20) * 0.5)

    const prompt = scene.add.text(cx - PW / 2 + 60, ry + 12,
      isSell ? `sell ${item.name} for $${sellPrice}?` : `drop ${item.name}? gone forever.`, {
      fontFamily: 'monospace', fontSize: 11, color: isSell ? '#ffc93b' : '#ff4f6a'
    }).setOrigin(0, 0)

    const yes = scene.add.text(cx + PW / 2 - 60, ry + PH_ROW / 2, 'YES', {
      fontFamily: 'monospace', fontSize: 12, color: isSell ? '#ffc93b' : '#ff4f6a',
      padding: { x: 12, y: 10 }
    }).setOrigin(1, 0.5).setInteractive({ useHandCursor: true })
    yes.on('pointerdown', (p) => {
      p.event.stopPropagation()
      if (isSell) inventoryActions.sell(item.id, sellPrice, nodeId, item.returnChance ?? 0.4)
      else        inventoryActions.drop(item.id, nodeId, item.returnChance ?? 0.5)
      this._confirmId = null
      this.close()
    })

    const no = scene.add.text(cx + PW / 2 - 14, ry + PH_ROW / 2, 'NO', {
      fontFamily: 'monospace', fontSize: 12, color: '#7a6a9a',
      padding: { x: 12, y: 10 }
    }).setOrigin(1, 0.5).setInteractive({ useHandCursor: true })
    no.on('pointerdown', (p) => {
      p.event.stopPropagation()
      this._confirmId = null
      this.refresh()
    })

    objs.push(prompt, yes, no)
    return objs
  }

  _destroy() {
    this._container?.destroy()
    this._container = null
    this.isOpen     = false
  }
}
