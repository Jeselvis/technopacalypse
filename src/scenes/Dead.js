import Phaser from 'phaser'
import { followScreen } from '../lib/viewport.js'
import { saveSince } from '../lib/progress.js'
import { lootNow, getGold, spendGold, reviveParty, getParty, getInventory, useItem, setCurrentNode, CRAWL_HP } from '../lib/gameState.js'
import { clearHeroPick } from '../lib/heroPick.js'
import { track } from '../lib/analytics.js'
import { isTouch } from '../lib/viewport.js'
import { getLeg, standAt } from '../lib/whereabouts.js'
import { openPhoneDialog, make } from '../lib/phoneDialog.js'

const REJOIN_COST = 50

const CURDLED = [
  "You've been curdled.",
  "You got Milk'd.",
  "The gang did not make it.",
  "Nobody's having a good time.",
  "This is a setback.",
  "The dairy wins this round.",
]

const KEVIN_LINES = [
  "tell my dog i said hey",
  "i thought we had more time",
  "this is fine. this is totally fine.",
  "i'm going to need a minute",
]

export default class Dead extends Phaser.Scene {
  constructor() { super('Dead') }

  create({ party = [], bossId } = {}) {
    this._bossId  = bossId ?? null
    this._nodeId  = this.registry.get('currentNode') ?? null
    track('party_wiped', { bossId: this._bossId, nodeId: this._nodeId })

    const st = { fontFamily: 'monospace', color: '#f6ecff' }

    // Death message
    const msg = CURDLED[Math.floor(Math.random() * CURDLED.length)]
    const title = this.add.text(480, 70, msg, { ...st, fontSize: 22, color: '#ff4f6a', fontStyle: 'bold' })
      .setOrigin(0.5)

    // Fallen heroes
    const fallenLbl = this.add.text(480, 118, 'the fallen:', { ...st, fontSize: 13, color: '#5a4a7a' }).setOrigin(0.5)
    const fallen = party.filter(h => h.hp <= 0)
    const names = fallen.map((h, i) =>
      this.add.text(480, 142 + i * 22, h.name, { ...st, fontSize: 14, color: '#7a6a9a' }).setOrigin(0.5)
    )

    const gold    = getGold()
    const inv     = getInventory().filter(i => i.qty > 0)
    const lastItem = inv[inv.length - 1] ?? null

    const goldTxt = this.add.text(480, 268, `gold: $${gold}`, { ...st, fontSize: 14, color: '#ffc93b' }).setOrigin(0.5)

    // ── Rejoin ($50) — full heal, stay in place ──────────────────────────────
    const canRejoin = gold >= REJOIN_COST
    const rejoinBtn = this.add.text(480, 316,
      canRejoin ? `Rejoin ($${REJOIN_COST}) — full heal, stay here` : `Rejoin needs $${REJOIN_COST} — not enough gold`,
      { ...st, fontSize: 15, color: canRejoin ? '#b6ff3b' : '#3a2a5a' }
    ).setOrigin(0.5)

    if (canRejoin) {
      rejoinBtn.setInteractive({ useHandCursor: true })
      rejoinBtn.on('pointerover', () => rejoinBtn.setColor('#ffc93b'))
      rejoinBtn.on('pointerout',  () => rejoinBtn.setColor('#b6ff3b'))
      rejoinBtn.on('pointerdown', () => {
        track('dead_choice', { choice: 'rejoin', gold: getGold(), bossId: this._bossId, nodeId: this._nodeId })
        const before = lootNow()
        spendGold(REJOIN_COST)
        saveSince(before)
        reviveParty(1)
        this._moveGang(this.registry.get('currentNode') ?? 'paddy', 2)
        this.scene.start('Map')
      })
    }

    // ── Crawl to Paddy's — cost tier based on resources ─────────────────────
    const { crawlLabel, crawlAction } = this._crawlOption(gold, lastItem)
    const crawlBtn = this.add.text(480, 364, crawlLabel, { ...st, fontSize: 15, color: '#c8b8e8' })
      .setOrigin(0.5).setInteractive({ useHandCursor: true })
    crawlBtn.on('pointerover', () => crawlBtn.setColor('#f6ecff'))
    crawlBtn.on('pointerout',  () => crawlBtn.setColor('#c8b8e8'))
    crawlBtn.on('pointerdown', () => {
      track('dead_choice', { choice: 'crawl', gold: getGold(), bossId: this._bossId, nodeId: this._nodeId })
      const before = lootNow()
      crawlAction()
      saveSince(before)
      reviveParty(CRAWL_HP)
      setCurrentNode('paddy')
      this._moveGang('paddy', 1)
      this.scene.start('Map')
    })

    // ── Bail — full reset ────────────────────────────────────────────────────
    const bailBtn = this.add.text(480, 418, 'Bail — leave the gang behind', {
      ...st, fontSize: 13, color: '#3a2a5a'
    }).setOrigin(0.5).setInteractive({ useHandCursor: true })
    bailBtn.on('pointerover', () => bailBtn.setColor('#7a6a9a'))
    bailBtn.on('pointerout',  () => bailBtn.setColor('#3a2a5a'))
    bailBtn.on('pointerdown', () => {
      // Confirm — this is a destructive action
      const bail = () => {
        track('dead_choice', { choice: 'bail', gold: getGold(), bossId: this._bossId, nodeId: this._nodeId })
        reviveParty(1)
        localStorage.removeItem('tp_last_room')
        clearHeroPick(this.registry.get('userId'), this.registry.get('roomCode'))
        this.registry.set('kevinHere', false)   // new character, he turns up again
        this.scene.start('Select')
      }
      if (isTouch()) {
        openPhoneDialog(this, {
          title: 'You sure?',
          body:  [make('div', 'pd-line', 'This ends your game and removes you from the room. The gang plays on without you. You lose access to this chat permanently.')],
          actions: [
            { label: 'Yeah, bail', kind: 'danger', onTap: bail },
            { label: 'Never mind' }
          ]
        })
        return
      }
      const overlay = this.add.rectangle(480, 270, 960, 540, 0x000000, 0.7).setDepth(20).setInteractive()
      const box     = this.add.rectangle(480, 270, 380, 160, 0x0d0714).setDepth(21).setStrokeStyle(1, 0xff4f6a)
      const warn    = this.add.text(480, 220, 'You sure?', { ...st, fontSize: 15, color: '#ff4f6a', fontStyle: 'bold' }).setOrigin(0.5).setDepth(21)
      const sub     = this.add.text(480, 248, 'This ends your game and removes you\nfrom the room. The gang plays on without you.\nYou lose access to this chat permanently.', {
        ...st, fontSize: 11, color: '#8a7aaa', align: 'center', wordWrap: { width: 340 }
      }).setOrigin(0.5, 0).setDepth(21)
      const yes = this.add.text(400, 316, 'Yeah, bail', { ...st, fontSize: 13, color: '#ff4f6a' })
        .setOrigin(0.5).setDepth(21).setInteractive({ useHandCursor: true })
      const no  = this.add.text(560, 316, 'Never mind', { ...st, fontSize: 13, color: '#8a7aaa' })
        .setOrigin(0.5).setDepth(21).setInteractive({ useHandCursor: true })
      yes.on('pointerover', () => yes.setColor('#ffffff'))
      yes.on('pointerout',  () => yes.setColor('#ff4f6a'))
      yes.on('pointerdown', bail)
      no.on('pointerdown', () => [overlay, box, warn, sub, yes, no].forEach(o => o.destroy()))
    })

    // Kevin line
    let kevin = null
    if (getParty().find(p => p.id === 'kevin')) {
      const line = KEVIN_LINES[Math.floor(Math.random() * KEVIN_LINES.length)]
      kevin = this.add.text(480, 490, `[Kevin] ${line}`, { ...st, fontSize: 11, color: '#3a2a5a' }).setOrigin(0.5)
    }

    // Desktop keeps the positions above. Phones get bigger text and real buttons:
    // one column upright, what happened | what now side by side when sideways.
    followScreen(this, v => {
      if (v.css <= 1) return
      const f    = v.portrait ? Phaser.Math.Clamp(v.w / 500, 1, 1.5) : 0.95
      const colW = v.portrait ? v.w : v.w / 2 - 20
      const left  = v.x + (v.portrait ? v.w / 2 : v.w * 0.27)
      const right = v.x + (v.portrait ? v.w / 2 : v.w * 0.71)
      const place = (obj, x, y, size, color) => {
        obj.setFontSize(size * f).setAlign('center').setWordWrapWidth(colW - 60).setPosition(x, v.y + y * v.h)
        if (color) obj.setColor(color)
      }
      place(title, left, v.portrait ? 0.1 : 0.2, 30)
      place(fallenLbl, left, v.portrait ? 0.2 : 0.38, 18, '#7a6a9a')
      names.forEach((n, i) => {
        place(n, left, 0, 19, '#a898c8')
        n.setY(fallenLbl.y + (i + 1) * 27 * f)
      })
      place(goldTxt, left, v.portrait ? 0.42 : 0.8, 20)

      const btnH = Math.max(60 * f, 46 * v.css)
      const y0   = v.portrait ? 0.52 : 0.22
      ;[rejoinBtn, crawlBtn, bailBtn].forEach((btn, i) => {
        btn.setPadding(0).setBackgroundColor('#1a1035').setFixedSize(0, 0)
        place(btn, right, y0, 18)
        const w = colW - 32, h = Math.max(btnH, btn.height + 16)
        btn.setPadding(0, (h - btn.height) / 2).setFixedSize(w, h)
        btn.y += i * (btnH + 14)
        btn.input?.hitArea.setSize(w, h)
      })
      bailBtn.off('pointerout').setColor('#8a7aaa')   // the desktop color is too dim for a phone
      if (!canRejoin) rejoinBtn.setColor('#7a6a9a')
      if (kevin) {
        place(kevin, right, 0.85, 15, '#7a6a9a')
        if (v.portrait) kevin.setY(v.y + v.h - Math.max(80, 66 * v.css) - 24)
      }
    })
  }

  // Everyone who lost picks for themselves, but the gang stays together. Somebody paying
  // to stay counts for more than somebody crawling home, whoever goes first.
  _moveGang(nodeId, legs) {
    standAt(this.registry, nodeId, getLeg(this.registry) + legs)
  }

  // Returns label + zero-arg action thunk for the crawl button
  _crawlOption(gold, lastItem) {
    if (gold >= REJOIN_COST) {
      return {
        crawlLabel:  'Crawl to Paddy\'s — 15% HP, free',
        crawlAction: () => {}
      }
    }
    if (gold > 0) {
      return {
        crawlLabel:  `Stumble to Paddy's — lose $${gold}, 15% HP`,
        crawlAction: () => spendGold(gold)
      }
    }
    if (lastItem) {
      return {
        crawlLabel:  `Drag yourselves home — lose ${lastItem.id}, 15% HP`,
        crawlAction: () => useItem(lastItem.id)
      }
    }
    return {
      crawlLabel:  'Crawl to Paddy\'s — 15% HP',
      crawlAction: () => {}
    }
  }
}
