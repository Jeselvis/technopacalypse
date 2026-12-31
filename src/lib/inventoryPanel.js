import * as GS from './gameState.js'
import { inventoryAction } from './api.js'
import { saveSince } from './progress.js'
import { isTouch, viewRect, COVER } from './viewport.js'
import { SUIT, wearing, spareSuit, wear } from './outfit.js'
import { openPhoneDialog, make, makeButton } from './phoneDialog.js'

const PW       = 440
const PH_ROW   = 64
const PH_HEADER = 58

// open(scene, options)
// options.mode:   'map' | 'battle'
// options.nodeId: current location id (enables sell prices)
// options.atPlace(): are you at a location with nothing else going on, so using something there counts
// options.onReact({ reactions, news, context, saved }): using it set something off, show it
// options.canChange(): can you put the suit on or take it off right now
// options.poisoned(): is anybody in the party poisoned right now
// options.onUse(itemId, itemDef): battle callback — caller applies effect
import { resolveItemUse, applyItemEffectsMap, poisonCure, catchText } from '../systems/ItemSystem.js'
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

  // Screen changed shape. The phone version is HTML and adjusts by itself.
  relayout() { if (this.isOpen && !isTouch()) this.refresh() }

  // ── Rendering ──────────────────────────────────────────────────────────────

  _render() {
    const { scene }        = this
    const { mode, nodeId } = this._options ?? {}
    const inventory        = GS.getInventory()
    const itemDefs         = scene.cache.json.get('items') ?? {}
    const items            = inventory
      .filter(i => i.qty > 0)
      .map(i => ({ ...i, ...(itemDefs[i.id] ?? {}) }))

    if (isTouch()) return this._renderPhone(items)

    // What each item does and its catch, first, because they decide how tall the rows are
    const small = (msg, color, width) => scene.add.text(0, 0, msg, { fontFamily: 'monospace', fontSize: 10, color, wordWrap: { width } })
    const rows  = items.map(item => {
      const desc = small(item.description ?? '', '#8a7aaa', 195)
      const but  = catchText(item) && small(catchText(item), '#ff9b3b', PW - 80)
      return { desc, but, h: Math.max(PH_ROW, 26 + desc.height + (but ? but.height + 10 : 0)) }
    })

    const note   = this._poisonNote()
    const panelH = PH_HEADER + Math.max(PH_ROW, rows.reduce((sum, r) => sum + r.h, 0)) + 16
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
    const sharedLbl = scene.add.text(cx - PW / 2 + 16, cy - panelH / 2 + 32, note ?? 'shared with the gang', {
      fontFamily: 'monospace', fontSize: 9, color: note ? '#c77dff' : '#5a4a7a', wordWrap: { width: PW - 32 }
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

    let nextY = cy - panelH / 2 + PH_HEADER
    for (let i = 0; i < items.length; i++) {
      const item = items[i]
      const ry   = nextY
      const { desc, but, h } = rows[i]
      nextY += h
      const rx   = cx - PW / 2 + 12

      const rowBg = scene.add.rectangle(cx, ry + h / 2, PW - 16, h - 6, 0x1a1035)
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
        desc.setPosition(textX, ry + 26)
      )
      if (but) objs.push(but.setPosition(textX, ry + 28 + desc.height))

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

  // Phones: full screen, with the buttons under each item
  _renderPhone(items) {
    const { mode, nodeId } = this._options
    const list = make('div', 'pd-items')

    for (const item of items) {
      const row  = make('div', 'pd-item')
      const icon = make('img', '')
      icon.onerror = () => { icon.style.visibility = 'hidden' }
      icon.src = `assets/${item.icon ?? 'icon_' + item.id}.webp`

      const selling    = this._confirmId === item.id + '_sell'
      const confirming = selling || this._confirmId === item.id + '_drop'
      const info = make('div', 'pd-item-info')
      const btns = make('div', 'pd-item-btns')
      info.append(make('div', 'pd-item-name', `${item.name ?? item.id}  ×${item.qty}`))

      if (confirming) {
        info.append(make('div', 'pd-item-desc', this._confirmText(item, nodeId)))
        btns.append(
          makeButton({ label: selling ? 'YES, SELL' : 'YES, DROP', kind: selling ? 'go' : 'danger', onTap: () => this._confirmYes(item, nodeId) }),
          makeButton({ label: 'NO', onTap: () => this._ask(null) })
        )
      } else {
        info.append(make('div', 'pd-item-desc', item.description))
        if (catchText(item)) info.append(make('div', 'pd-item-desc pd-catch', catchText(item)))
        const sellPrice = item.sellPrices?.[nodeId]
        if (this._usable(item, mode)) btns.append(makeButton({ label: this._useLabel(item), kind: 'go', onTap: () => this._use(item, mode) }))
        if (sellPrice > 0)   btns.append(makeButton({ label: `SELL $${sellPrice}`, onTap: () => this._ask(item.id + '_sell') }))
        btns.append(makeButton({ label: 'DROP', onTap: () => this._ask(item.id + '_drop') }))
      }
      row.append(icon, info, btns)
      list.append(row)
    }

    const note = this._poisonNote()
    this._container = openPhoneDialog(this.scene, {
      title:    'THE BAG',
      subtitle: `$${GS.getGold()} · shared with the gang`,
      body:     [...(note ? [make('div', 'pd-line pd-poison', note)] : []), items.length ? list : make('div', 'pd-line', 'nothing in the bag.')],
      actions:  [{ label: 'close the bag', onTap: () => this.close() }]
    })
    this._container.scroller.scrollTop = this._scrollTop ?? 0
  }

  // Ask "you sure?" on an item (null = never mind), without losing your place in the list
  _ask(confirmId) {
    this._confirmId = confirmId
    this._scrollTop = this._container.scroller?.scrollTop
    this.refresh()
    this._scrollTop = 0
  }

  // What this item can do about the poison, if somebody has it
  _cure(item) {
    return this._options.poisoned?.() ? poisonCure(item.id, this.scene.cache.json.get('items')) : null
  }

  _useLabel(item) {
    if (item.id === SUIT) return wearing(this.scene.registry) ? 'TAKE OFF' : 'PUT ON'
    return this._cure(item)?.missing.length === 0 ? 'CURE' : 'USE'
  }

  // Somebody's poisoned: what it takes, and what's missing from the bag
  _poisonNote() {
    const defs = this.scene.cache.json.get('items')
    const id   = Object.keys(defs).find(id => defs[id].poisonCure)
    const cure = this._options.poisoned?.() && poisonCure(id, defs)
    if (!cure) return null
    const need = cure.missing.map(i => defs[i].name.toLowerCase()).join(' and ')
    return need ? `somebody's poisoned. cat food and a beer cure it. you still need: ${need}.`
                : "somebody's poisoned. you've got cat food and a beer. you'll be queasy after."
  }

  _use(item, mode) {
    const { scene } = this
    if (item.id === SUIT) return this._changeClothes(item)
    if (!item.consumable) return this._tryOut(item)
    const cure = this._cure(item)
    const used = cure && !cure.missing.length ? cure.ids : [item.id]
    if (used.length > 1) item = cure.def
    // Optimistic: remove locally immediately, sync to server in background
    const roomCode = scene.registry.get('roomCode')
    for (const itemId of used) {
      GS.useItem(itemId)
      if (roomCode) inventoryAction(roomCode, 'use', { itemId }).catch(() => {})
    }
    if (mode === 'battle') {
      this._options?.onUse?.(item.id, item)
    } else {
      const before  = GS.lootNow()
      const context = this._useContext()
      const { effects, notify, reactions } = resolveItemUse(item, context)
      const results = applyItemEffectsMap(effects)
      const saved   = saveSince(before)
      const news    = notify ?? results.join(', ')
      if (reactions.length) {
        this.close()
        this._options.onReact({ reactions, news, context, saved })
        return
      }
      this._toast(news || 'nothing. absolutely nothing.')
    }
    this.close()
  }

  // Putting it on somewhere can set something off. Taking it off never does.
  _changeClothes(item) {
    const { registry } = this.scene
    if (wearing(registry)) {
      wear(registry, false)
      this.close()
      return this._toast("you took off the suit. it's worse, somehow.")
    }
    if (!spareSuit(registry)) {
      this.close()
      return this._toast('somebody else is in the suit. buy your own suit.')
    }
    wear(registry, true)
    if (this._options.atPlace?.()) return this._tryOut(item, 'you are the Green Man. nobody knows it\'s you.')
    this.close()
    this._toast('you are the Green Man. nobody knows it\'s you.')
  }

  _usable(item, mode) {
    if (item.id === SUIT) return !!this._options.canChange?.()
    if (item.battleOnly) return mode === 'battle'
    return item.consumable || (mode !== 'battle' && !!this._options.atPlace?.())
  }

  _useContext() {
    return { context: this._options.atPlace?.() ? 'map' : 'road', heroId: this.scene.registry.get('heroId'), forGang: [] }
  }

  // Things you keep can be tried anywhere. They only do something if the place reacts to them.
  _tryOut(item, otherwise = 'nothing. absolutely nothing.') {
    const before  = GS.lootNow()
    const context = this._useContext()
    const { reactions } = resolveItemUse(item, context)
    this.close()
    if (reactions.length) this._options.onReact({ reactions, context, saved: saveSince(before) })
    else this._toast(otherwise)
  }

  _toast(msg) {
    if (!msg) return
    const { scene } = this
    const toast = scene.add.text(480, 460, msg, {
      fontFamily: 'monospace', fontSize: isTouch() ? 20 : 11, color: '#b6ff3b',
      backgroundColor: '#0d0716', padding: { x: 8, y: 6 },
      align: 'center', wordWrap: { width: viewRect(scene).w - 40 }
    }).setOrigin(0.5).setDepth(99)
    scene.time.delayedCall(3000, () => toast?.destroy())
  }

  _sellPrice(item, nodeId) {
    return item.sellPrices?.[nodeId] ?? Math.floor((item.cost ?? 20) * 0.5)
  }

  _confirmText(item, nodeId) {
    return this._confirmId === item.id + '_sell'
      ? `sell ${item.name} for $${this._sellPrice(item, nodeId)}?`
      : `drop ${item.name}? gone forever.`
  }

  _confirmYes(item, nodeId) {
    const roomCode = this.scene.registry.get('roomCode')
    if (this._confirmId === item.id + '_sell') {
      const price = this._sellPrice(item, nodeId)
      // Optimistic local update
      GS.useItem(item.id)
      GS.addGold(price)
      if (roomCode) inventoryAction(roomCode, 'sell', {
        itemId: item.id, price, nodeId, returnChance: item.returnChance ?? 0.4
      }).catch(() => {})
    } else {
      GS.useItem(item.id)
      if (roomCode) inventoryAction(roomCode, 'drop', {
        itemId: item.id, nodeId, returnChance: item.returnChance ?? 0.5
      }).catch(() => {})
    }
    this._confirmId = null
    this.close()
  }

  _buildActions(item, mode, nodeId, cx, ry) {
    const { scene } = this
    const objs      = []
    const btnX      = cx + PW / 2 - 14
    const sellPrice = item.sellPrices?.[nodeId]
    let   offset    = 0

    // USE button
    if (this._usable(item, mode)) {
      const lbl   = this._useLabel(item)
      const color = '#b6ff3b'
      const btn   = scene.add.text(btnX - offset, ry + PH_ROW / 2, lbl, {
        fontFamily: 'monospace', fontSize: 12, color,
        padding: { x: 10, y: 10 }
      }).setOrigin(1, 0.5).setInteractive({ useHandCursor: true })
      btn.on('pointerover', () => btn.setColor('#ffc93b'))
      btn.on('pointerout',  () => btn.setColor(color))
      btn.on('pointerdown', (p) => {
        p.event.stopPropagation()
        this._use(item, mode)
      })
      objs.push(btn)
      offset += btn.width + 3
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
        this._ask(item.id + '_sell')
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
      this._ask(item.id + '_drop')
    })
    objs.push(dropBtn)

    return objs
  }

  _buildConfirm(item, cx, ry, nodeId) {
    const { scene } = this
    const objs  = []
    const isSell = this._confirmId === item.id + '_sell'

    const prompt = scene.add.text(cx - PW / 2 + 60, ry + 12,
      this._confirmText(item, nodeId), {
      fontFamily: 'monospace', fontSize: 11, color: isSell ? '#ffc93b' : '#ff4f6a'
    }).setOrigin(0, 0)

    const yes = scene.add.text(cx + PW / 2 - 60, ry + PH_ROW / 2, 'YES', {
      fontFamily: 'monospace', fontSize: 12, color: isSell ? '#ffc93b' : '#ff4f6a',
      padding: { x: 12, y: 10 }
    }).setOrigin(1, 0.5).setInteractive({ useHandCursor: true })
    yes.on('pointerdown', (p) => {
      p.event.stopPropagation()
      this._confirmYes(item, nodeId)
    })

    const no = scene.add.text(cx + PW / 2 - 14, ry + PH_ROW / 2, 'NO', {
      fontFamily: 'monospace', fontSize: 12, color: '#7a6a9a',
      padding: { x: 12, y: 10 }
    }).setOrigin(1, 0.5).setInteractive({ useHandCursor: true })
    no.on('pointerdown', (p) => {
      p.event.stopPropagation()
      this._ask(null)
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
