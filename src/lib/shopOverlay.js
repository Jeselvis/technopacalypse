import * as GS from './gameState.js'
import { inventory as ablyInventory } from './ably.js'
import { inventoryAction } from './api.js'
import { keepTouches } from './phoneDialog.js'
import { catchText } from '../systems/ItemSystem.js'

// Frame paths — Artemis idle animation
const FRAMES = [
  'assets/shop_artemis_1.webp',
  'assets/shop_artemis_2.webp',
  'assets/shop_artemis_3.webp',
]

export default class ShopOverlay {
  constructor(scene) {
    this.scene    = scene
    this._el      = null
    this._frameIdx = 0
    this._frameTimer = null
  }

  open(node) {
    if (this._el) { this._destroy(); return }  // already open — close on second tap
    this._node = node
    this._syncThenRender()
  }

  close() {
    this._destroy()
  }

  // ── Sync before display ───────────────────────────────────────────────────

  _syncThenRender() {
    this._render()
  }

  // ── Render ────────────────────────────────────────────────────────────────

  _render() {
    this._destroy()
    const node     = this._node
    const itemDefs = this.scene.cache.json.get('items') ?? {}
    const shopIds  = this._getShopIds(node)
    const returned = GS.getLocationItems(node.id)
      .map(e => ({ ...e, ...(itemDefs[e.id] ?? { name: e.id }), isReturn: true }))
    const partyInv = GS.getInventory()
      .filter(i => i.qty > 0)
      .map(i => ({ ...i, ...(itemDefs[i.id] ?? { name: i.id }) }))

    this._el = document.createElement('div')
    this._el.className = 'shop-overlay'
    this._el.innerHTML = `
      <div class="shop-artemis">
        <img class="shop-frame shop-frame-a" id="shop-frame-a" src="${FRAMES[0]}" alt="Artemis" />
        <img class="shop-frame shop-frame-b" id="shop-frame-b" src="${FRAMES[1]}" alt="" aria-hidden="true" />
      </div>
      <div class="shop-panel">
        <div class="shop-panel-header">
          <span class="shop-title">What do you want.</span>
          <button class="shop-close-btn" id="shop-close">✕</button>
        </div>
        <div class="shop-scroll">

          ${shopIds.length || returned.length ? `
            <div class="shop-section-label">FOR SALE</div>
            ${[...shopIds.map(id => ({ id, ...(itemDefs[id] ?? { name: id, cost: 99 }), isReturn: false })), ...returned]
              .map(item => this._buyRow(item, node)).join('')}
          ` : '<div class="shop-empty">Nothing for sale here.</div>'}

          <div class="shop-section-label" style="margin-top:18px">YOUR BAG</div>
          ${partyInv.length
            ? partyInv.map(item => this._sellRow(item, node)).join('')
            : '<div class="shop-empty">broke as a joke.</div>'
          }

        </div>
      </div>
    `

    keepTouches(this._el)
    document.body.appendChild(this._el)

    this._el.querySelector('#shop-close').addEventListener('click', () => this.close())
    this._escHandler = e => { if (e.key === 'Escape') this.close() }
    window.addEventListener('keydown', this._escHandler)

    // Buy buttons
    this._el.querySelectorAll('[data-buy]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const id    = btn.dataset.buy
        const price = parseInt(btn.dataset.price)
        const isRet = btn.dataset.ret === '1'
        if (GS.getGold() < price) return
        btn.disabled = true
        try {
          const roomCode = this.scene.registry.get('roomCode')
          const action   = isRet ? 'buyback' : 'buy'
          await inventoryAction(roomCode, action, { itemId: id, price, nodeId: node.id })
          await _waitForSync()
        } catch (e) {
          this._showToast(e.message?.includes('stock') ? 'sold out — somebody got there first' : 'buy failed, try again')
        }
        this._render()
      })
    })

    // Sell buttons — race-condition safe
    this._el.querySelectorAll('[data-sell]').forEach(btn => {
      btn.addEventListener('click', () => {
        const id    = btn.dataset.sell
        const item  = partyInv.find(i => i.id === id)
        if (!item) return
        this._confirmSell(item, node)
      })
    })

    // Start Artemis frame cycling
    this._startFrameCycle()

    // Fade in
    requestAnimationFrame(() => this._el?.classList.add('shop-visible'))
  }

  _buyRow(item, node) {
    const price    = item.isReturn
      ? (item.sellPrices?.[node.id] ?? Math.floor((item.cost ?? 20) * 0.6))
      : (item.cost ?? 0)
    const canAfford = GS.getGold() >= price
    const stock     = item.isReturn ? Infinity : GS.getShopStock(item.id)
    const inStock   = stock > 0
    const canBuy    = canAfford && inStock
    const icon      = item.icon ?? ('icon_' + item.id)
    const stockTag  = (!item.isReturn && stock !== Infinity && inStock)
      ? `<span class="shop-stock-tag">${stock} left</span>` : ''
    return `
      <div class="shop-row ${item.isReturn ? 'shop-row-return' : ''}">
        <img class="shop-item-icon" src="assets/${icon}.webp" onerror="this.style.display='none'" />
        <div class="shop-item-info">
          <div class="shop-item-name">${item.name ?? item.id}${stockTag}</div>
          <div class="shop-item-desc">${item.description ?? ''}</div>
          ${catchText(item) ? `<div class="shop-item-catch">${catchText(item)}</div>` : ''}
        </div>
        <div class="shop-item-price ${canAfford && inStock ? 'can-afford' : 'cant-afford'}">$${price}</div>
        ${!inStock
          ? '<div class="shop-btn-gap shop-sold-out">SOLD OUT</div>'
          : canBuy
            ? `<button class="shop-btn shop-btn-buy" data-buy="${item.id}" data-price="${price}" data-ret="${item.isReturn ? 1 : 0}">${item.isReturn ? 'TAKE' : 'BUY'}</button>`
            : '<div class="shop-btn-gap"></div>'
        }
      </div>`
  }

  _sellRow(item, node) {
    const sellPrice = item.sellPrices?.[node.id] ?? Math.floor((item.cost ?? 20) * 0.5)
    const icon      = item.icon ?? ('icon_' + item.id)
    return `
      <div class="shop-row">
        <img class="shop-item-icon" src="assets/${icon}.webp" onerror="this.style.display='none'" />
        <div class="shop-item-info">
          <div class="shop-item-name">${item.name ?? item.id} ${item.qty > 1 ? `<span class="shop-qty">×${item.qty}</span>` : ''}</div>
          <div class="shop-item-desc">${item.description ?? ''}</div>
          ${catchText(item) ? `<div class="shop-item-catch">${catchText(item)}</div>` : ''}
        </div>
        <div class="shop-item-price can-afford">$${sellPrice}</div>
        <button class="shop-btn shop-btn-sell" data-sell="${item.id}" data-price="${sellPrice}">SELL</button>
      </div>`
  }

  // ── Sell confirmation — race-condition safe ────────────────────────────────

  async _confirmSell(item, node) {
    const price = item.sellPrices?.[node.id] ?? Math.floor((item.cost ?? 20) * 0.5)
    const isPoppins = item.id === 'poppins'

    const modal = document.createElement('div')
    modal.className = 'shop-modal'
    modal.innerHTML = `
      <div class="shop-modal-box">
        <div class="shop-modal-title">${isPoppins ? "Sell the stray?" : `Sell ${item.name ?? item.id}?`}</div>
        <div class="shop-modal-body">${isPoppins
          ? `Get $${price} for him.<br><span style="color:var(--muted);font-size:11px">he will escape. baron will be thrilled. deacon will find out.</span>`
          : `Get $${price} for it.<br><span style="color:var(--muted);font-size:11px">somebody might've grabbed it already. checking first.</span>`
        }</div>
        <div class="shop-modal-btns">
          <button class="shop-btn shop-btn-sell" id="sell-confirm">${isPoppins ? 'Baron will buy him.' : 'Yeah, sell it.'}</button>
          <button class="shop-btn shop-btn-cancel" id="sell-cancel">Never mind.</button>
        </div>
      </div>
    `
    this._el.appendChild(modal)

    modal.querySelector('#sell-cancel').addEventListener('click', () => modal.remove())
    modal.querySelector('#sell-confirm').addEventListener('click', async () => {
      const stillHave = GS.getInventory().find(i => i.id === item.id && i.qty > 0)
      if (!stillHave) {
        modal.remove()
        this._showToast("already gone — somebody got there first")
        this._render()
        return
      }
      modal.querySelector('#sell-confirm').disabled = true
      modal.querySelector('#sell-confirm').textContent = '...'
      try {
        const roomCode = this.scene.registry.get('roomCode')
        await inventoryAction(roomCode, 'sell', {
          itemId: item.id, price, nodeId: node.id, returnChance: item.returnChance ?? 0
        })
        await _waitForSync()
      } catch {
        this._showToast('sell failed, try again')
      }
      modal.remove()
      this._render()
    })
  }

  _showToast(msg) {
    const t = document.createElement('div')
    t.className = 'shop-toast'
    t.textContent = msg
    this._el?.appendChild(t)
    setTimeout(() => t.remove(), 2800)
  }

  // ── Artemis animation ─────────────────────────────────────────────────────

  _startFrameCycle() {
    FRAMES.forEach(src => { const img = new Image(); img.src = src })

    this._frameIdx = 0

    this._frameTimer = setInterval(() => {
      const fa = document.getElementById('shop-frame-a')
      const fb = document.getElementById('shop-frame-b')
      if (!fa || !fb) { clearInterval(this._frameTimer); return }

      this._frameIdx = (this._frameIdx + 1) % FRAMES.length

      // Incoming frame: load on hidden layer, bring to top, fade in
      // Outgoing frame: stays at full opacity underneath — no darkening
      const incoming = this._front === 'a' ? fb : fa
      const outgoing = this._front === 'a' ? fa : fb
      this._front    = this._front === 'a' ? 'b' : 'a'

      incoming.src = FRAMES[this._frameIdx]
      incoming.style.zIndex   = '3'
      incoming.style.opacity  = '0'
      incoming.style.transition = 'none'
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          incoming.style.transition = 'opacity 0.5s ease'
          incoming.style.opacity    = '1'
        })
      })

      // After incoming is fully visible, snap outgoing away (no transition)
      const snapTimer = setTimeout(() => {
        outgoing.style.transition = 'none'
        outgoing.style.opacity    = '0'
        outgoing.style.zIndex     = '1'
        incoming.style.zIndex     = '2'
      }, 550)

      this._snapTimer = snapTimer
    }, 2600)
  }

  // ── Helpers ───────────────────────────────────────────────────────────────

  _getShopIds(node) {
    const ids   = [...(node.shop ?? [])]
    const state = GS.getLocationState(node.id)
    if (node.id === 'dairy' && (state === 'cleared' || state === 'controlled')) {
      for (const id of ['milk_jar', 'cream_brick', 'lactose_potion'])
        if (!ids.includes(id)) ids.push(id)
    }
    return ids
  }

  _destroy() {
    clearInterval(this._frameTimer)
    clearTimeout(this._snapTimer)
    this._frameTimer = null
    this._snapTimer  = null
    if (this._escHandler) {
      window.removeEventListener('keydown', this._escHandler)
      this._escHandler = null
    }
    if (this._el) {
      this._el.remove()
      this._el = null
    }
  }
}

// ── Wait for Ably inventory:sync (or timeout) ─────────────────────────────────

function _waitForSync(timeout = 3000) {
  return new Promise(resolve => {
    const off   = ablyInventory.once(() => { clearTimeout(timer); resolve() })
    const timer = setTimeout(() => { off(); resolve() }, timeout)
  })
}

