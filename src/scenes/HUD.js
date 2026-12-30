import Phaser from 'phaser'
import InventoryPanel from '../lib/inventoryPanel.js'
import * as GS from '../lib/gameState.js'
import { presence } from '../lib/ably.js'
import { wearing, GREEN_MAN } from '../lib/outfit.js'
import { viewRect, centerUiCamera } from '../lib/viewport.js'

// Always-on-top scene. Never paused. Never stopped.
// Renders over Field, Map, Battle — anything.
// BAG button opens inventory without pausing anything underneath.

export default class HUD extends Phaser.Scene {
  constructor() { super({ key: 'HUD' }) }

  create() {
    this.inventoryPanel = new InventoryPanel(this)
    this._shareHp()

    // Dumpster icon — bottom-left, 54px, well clear of chat panel
    const SIZE = 54
    const PAD  = 12
    const corner = () => {
      const v = viewRect(this)
      return { cx: v.x + PAD + SIZE / 2, cy: v.y + v.h - PAD - SIZE / 2 }
    }
    const { cx, cy } = corner()

    // Visible backing so icon reads against any background
    const backing = this.add.rectangle(cx, cy, SIZE + 8, SIZE + 8, 0x2a1a4a)
      .setStrokeStyle(2, 0x5a4a7a).setDepth(99).setAlpha(0.9)

    const bagBtn = this.textures.exists('icon_bag')
      ? this.add.image(cx, cy, 'icon_bag')
          .setDisplaySize(SIZE, SIZE).setDepth(100).setInteractive({ useHandCursor: true })
          .setAlpha(0.9)
      : this.add.text(cx, cy, '[ BAG ]', {
          fontFamily: 'monospace', fontSize: 13, color: '#7a6a9a',
          backgroundColor: '#2a1a4a', padding: { x: 6, y: 4 }
        }).setOrigin(0.5).setDepth(100).setInteractive({ useHandCursor: true })

    bagBtn.on('pointerover', () => { bagBtn.setAlpha(1); backing.setStrokeStyle(2, 0xffc93b) })
    bagBtn.on('pointerout',  () => { bagBtn.setAlpha(0.9); backing.setStrokeStyle(2, 0x5a4a7a) })
    bagBtn.on('pointerdown', () => {
      if (this.inventoryPanel.isOpen) { this.inventoryPanel.close(); return }

      const inBattle = this.scene.isActive('Battle')
      this.inventoryPanel.open({
        mode:   inBattle ? 'battle' : 'map',
        nodeId: GS.getCurrentNode(),
        atPlace: () => this.scene.get('Map').atPlace(),
        onReact: what => this.scene.get('Map').itemReacted(what),
        // Nobody changes in the middle of a fight
        canChange: () => !inBattle && !this.scene.isActive('Field'),
        // A fight keeps its own list until it's over
        poisoned: () => (inBattle ? this.scene.get('Battle').party : GS.getActiveParty()).some(h => h.poisoned && h.hp > 0),
        onUse:  (itemId, itemDef) => {
          if (inBattle) {
            // Route to Battle scene — it applies the effect without pausing
            this.scene.get('Battle')?.events.emit('item:used', itemId, itemDef)
          }
        }
      })
    })

    // Gold display — right of dumpster, updates each frame
    this._gold = GS.getGold()
    this._goldTxt = this.add.text(cx + (SIZE + 8) / 2 + 8, cy, `$${this._gold}`, {
      fontFamily: 'monospace', fontSize: 11, color: '#b6ff3b',
      backgroundColor: '#0d0716', padding: { x: 4, y: 3 }
    }).setOrigin(0, 0.5).setDepth(100).setAlpha(0.9)

    // The map uses a screen-shaped canvas on phones — stay in the corner
    const layout = () => {
      const { cx, cy } = corner()
      centerUiCamera(this, this.cameras.main)
      backing.setPosition(cx, cy)
      bagBtn.setPosition(cx, cy)
      this._goldTxt.setPosition(cx + (SIZE + 8) / 2 + 8, cy)
      this.inventoryPanel.relayout()
    }
    this.scale.on('resize', layout)
    this.events.once('shutdown', () => this.scale.off('resize', layout))
    layout()
  }

  // Your HP and what you're wearing live in this browser, so tell the room whenever it changes. Here
  // because the HUD is the one scene that's always running, fights included.
  _shareHp() {
    const now = () => {
      const heroId = this.registry.get('heroId')
      return { hp: GS.getHp(heroId), poisoned: GS.isPoisoned(heroId), outfit: wearing(this.registry) ? GREEN_MAN : null }
    }
    let last = {}
    const onChange = () => {
      const mine = now()
      if (mine.hp !== last.hp || mine.poisoned !== last.poisoned || mine.outfit !== last.outfit) presence.share(mine)
      last = mine
    }
    onChange()
    GS.onChange(onChange)
    this.registry.events.on('outfit', onChange)
    this.events.once('shutdown', () => { GS.offChange(onChange); this.registry.events.off('outfit', onChange) })
  }

  update() {
    const g = GS.getGold()
    if (g !== this._gold) {
      this._gold = g
      this._goldTxt.setText(`$${g}`)
    }
  }
}
