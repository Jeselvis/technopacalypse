// Chaos brawl. Movement IS combat — sprint into things to damage them.
// Real physics: mobs chain into mobs into players. Everything bounces.
import Phaser from 'phaser'
import { makeActor, play } from '../actors.js'
import { getActiveParty, updateMember } from '../lib/gameState.js'

const PLAYER_ACCEL    = 1800
const PLAYER_DRAG     = 900
const PLAYER_MAX_SPD  = 320
const MOB_DRAG        = 500
const MOB_BOUNCE      = 0.55
const MOB_SEEK_FORCE  = 22
const MOB_MAX_SPD     = 130
const MOB_DAMAGE_PS   = 18     // damage per second while touching player
const KNOCKBACK_MULT  = 3.2    // how hard mobs fly when hit
const MIN_HIT_SPEED   = 60     // min player speed to damage a mob
const FRIENDLY_DMG    = 0.18   // fraction of speed converted to friendly damage
const ENCOUNTER_KILLS = 8
const STANDALONE_KILLS= 25

export default class Field extends Phaser.Scene {
  constructor() { super('Field') }

  create({ heroId, returnTo, resumePath } = {}) {
    this.heroId     = heroId
    this.returnTo   = returnTo ?? null
    this.resumePath = resumePath ?? null
    this.done       = false
    this.kills      = 0
    this.target     = returnTo ? ENCOUNTER_KILLS : STANDALONE_KILLS

    this.add.rectangle(480, 270, 960, 540, 0x0d0716)
    if (this.textures.exists('bg_field'))
      this.add.image(480, 270, 'bg_field').setDisplaySize(960, 540)

    this.buildPlayers(heroId)
    this.buildMobs()
    this.buildColliders()
    this.buildJoystick()
    this.buildUI()

    // Mob spawner
    this.time.addEvent({
      delay: 700, loop: true,
      callback: this.spawnMob, callbackScope: this
    })

    // Kevin wander timer
    this.kevinRetarget = 0
    this.kevinGoal     = { x: 480, y: 270 }
  }

  // ── Setup ──────────────────────────────────────────────────────────────────

  buildPlayers(heroId) {
    this.players = []
    const party  = getActiveParty()

    party.forEach((member, i) => {
      const angle = (i / Math.max(party.length, 1)) * Math.PI * 2
      const x = 480 + Math.cos(angle) * 110
      const y = 270 + Math.sin(angle) * 80
      const s = makeActor(this, member.id, x, y)

      this.physics.add.existing(s)
      s.body.setDrag(PLAYER_DRAG, PLAYER_DRAG)
      s.body.setMaxVelocity(PLAYER_MAX_SPD, PLAYER_MAX_SPD)
      s.body.setCollideWorldBounds(true)
      s.body.setBounce(0.25, 0.25)

      s.memberId  = member.id
      s.memberHp  = member.hp
      s.maxHp     = member.maxHp
      s.isLocal   = member.id === heroId
      s.isKevin   = member.id === 'kevin'

      this.players.push(s)
    })
  }

  buildMobs() {
    this.mobs = this.physics.add.group({
      bounceX: MOB_BOUNCE, bounceY: MOB_BOUNCE,
      collideWorldBounds: true,
      maxSize: 30
    })
  }

  buildColliders() {
    // Mobs hit mobs → chain reactions + mutual damage
    this.physics.add.collider(this.mobs, this.mobs, (a, b) => {
      const relSpd = Math.hypot(
        a.body.velocity.x - b.body.velocity.x,
        a.body.velocity.y - b.body.velocity.y
      )
      if (relSpd < 120) return  // gentle bumps don't hurt
      a.hp--
      b.hp--
      if (a.hp <= 0) { this.flashDestroy(a); this.kills++ }
      if (b.hp <= 0) { this.flashDestroy(b); this.kills++ }
    })

    // Player runs into mob → knockback + damage
    this.physics.add.collider(this.players, this.mobs, (player, mob) => {
      this.onPlayerMobCollide(player, mob)
    })

    // Players push each other → friendly chaos
    this.physics.add.collider(this.players, this.players, (a, b) => {
      this.onPlayerPlayerCollide(a, b)
    })

    // Mobs touching players → continuous damage tracked in update
  }

  buildJoystick() {
    this.stick = { active: false, ox: 0, oy: 0, dx: 0, dy: 0 }

    // Visual: base ring + thumb
    this.stickBase  = this.add.circle(0, 0, 44, 0xffffff, 0.08).setDepth(50).setVisible(false)
    this.stickThumb = this.add.circle(0, 0, 22, 0xb6ff3b, 0.5).setDepth(51).setVisible(false)

    this.input.on('pointerdown', ptr => {
      this.stick.active = true
      this.stick.ox = ptr.x
      this.stick.oy = ptr.y
      this.stickBase.setPosition(ptr.x, ptr.y).setVisible(true)
      this.stickThumb.setPosition(ptr.x, ptr.y).setVisible(true)
    })

    this.input.on('pointermove', ptr => {
      if (!this.stick.active) return
      const dx  = ptr.x - this.stick.ox
      const dy  = ptr.y - this.stick.oy
      const len = Math.hypot(dx, dy) || 1
      const r   = Math.min(len, 44)
      this.stick.dx = (dx / len) * (r / 44)
      this.stick.dy = (dy / len) * (r / 44)
      this.stickThumb.setPosition(this.stick.ox + (dx / len) * r, this.stick.oy + (dy / len) * r)
    })

    this.input.on('pointerup', () => {
      this.stick.active = false
      this.stick.dx = 0
      this.stick.dy = 0
      this.stickBase.setVisible(false)
      this.stickThumb.setVisible(false)
    })
  }

  buildUI() {
    this.killText = this.add.text(480, 14, '', {
      fontFamily: 'monospace', fontSize: 15, color: '#ffc93b'
    }).setOrigin(0.5, 0).setDepth(10)

    this.hpBars = this.players.map((p, i) => {
      const x = 20, y = 20 + i * 32
      const bg  = this.add.rectangle(x + 60, y, 120, 14, 0x3a2060).setOrigin(0, 0.5).setDepth(10)
      const bar = this.add.rectangle(x + 60, y, 120, 14, 0xb6ff3b).setOrigin(0, 0.5).setDepth(10)
      const lbl = this.add.text(x, y, p.memberId, {
        fontFamily: 'monospace', fontSize: 11, color: '#f6ecff'
      }).setOrigin(0, 0.5).setDepth(10)
      return { bar, bg, lbl, player: p }
    })

    if (this.returnTo) {
      this.add.text(480, 36, '— random encounter —', {
        fontFamily: 'monospace', fontSize: 11, color: '#ff4f6a'
      }).setOrigin(0.5, 0).setDepth(10)
    }
  }

  // ── Spawn ──────────────────────────────────────────────────────────────────

  spawnMob() {
    if (this.done || this.mobs.countActive(true) >= 25) return
    const a   = Math.random() * Math.PI * 2
    const mob = this.add.circle(
      480 + Math.cos(a) * 560,
      270 + Math.sin(a) * 380,
      11, 0x9aa0b5
    )
    this.physics.add.existing(mob)
    mob.body.setDrag(MOB_DRAG, MOB_DRAG)
    mob.body.setMaxVelocity(600, 600)
    mob.body.setCollideWorldBounds(true)
    mob.body.setBounce(MOB_BOUNCE, MOB_BOUNCE)
    mob.hp = 2
    this.mobs.add(mob, true)
  }

  // ── Collision handlers ─────────────────────────────────────────────────────

  onPlayerMobCollide(player, mob) {
    const spd = Math.hypot(player.body.velocity.x, player.body.velocity.y)
    if (spd < MIN_HIT_SPEED) return

    mob.hp--
    if (mob.hp <= 0) {
      this.flashDestroy(mob)
      this.kills++
      return
    }

    // Knockback mob in direction away from player
    const ang = Math.atan2(mob.y - player.y, mob.x - player.x)
    mob.body.setVelocity(
      Math.cos(ang) * spd * KNOCKBACK_MULT,
      Math.sin(ang) * spd * KNOCKBACK_MULT
    )

    // Visual flash
    this.tweens.add({ targets: mob, alpha: 0.2, duration: 60, yoyo: true })
  }

  onPlayerPlayerCollide(a, b) {
    const spdA = Math.hypot(a.body.velocity.x, a.body.velocity.y)
    const spdB = Math.hypot(b.body.velocity.x, b.body.velocity.y)
    // Faster mover damages slower one slightly
    if (spdA > 120) this.hurtPlayer(b, spdA * FRIENDLY_DMG * 0.016)
    if (spdB > 120) this.hurtPlayer(a, spdB * FRIENDLY_DMG * 0.016)
  }

  // ── Update ─────────────────────────────────────────────────────────────────

  update(_, delta) {
    if (this.done) return
    const dt = delta / 1000

    this.moveLocalPlayer()
    this.updateKevin(dt)
    this.updateMobs(dt)
    this.updateAnimations()
    this.updateUI()

    if (this.kills >= this.target) this.exit(true)
  }

  moveLocalPlayer() {
    const me = this.players.find(p => p.isLocal)
    if (!me) return
    me.body.setAcceleration(
      this.stick.dx * PLAYER_ACCEL,
      this.stick.dy * PLAYER_ACCEL
    )
    // Flip sprite to face movement direction
    if (this.stick.dx !== 0) me.setFlipX(this.stick.dx < 0)
  }

  updateKevin(dt) {
    const kevin = this.players.find(p => p.isKevin)
    if (!kevin) return

    this.kevinRetarget -= dt
    if (this.kevinRetarget <= 0) {
      this.kevinRetarget = 1.2 + Math.random() * 2.5
      const mobs = this.mobs.getChildren().filter(m => m.active)
      if (mobs.length && Math.random() > 0.35) {
        // Occasionally targets a mob
        const target = mobs[Math.floor(Math.random() * mobs.length)]
        this.kevinGoal = { x: target.x, y: target.y }
      } else {
        // Mostly wanders randomly
        this.kevinGoal = {
          x: 100 + Math.random() * 760,
          y: 80  + Math.random() * 380
        }
      }
    }

    const dx  = this.kevinGoal.x - kevin.x
    const dy  = this.kevinGoal.y - kevin.y
    const len = Math.hypot(dx, dy) || 1
    kevin.body.setAcceleration(
      (dx / len) * PLAYER_ACCEL * 0.75,
      (dy / len) * PLAYER_ACCEL * 0.75
    )
    if (dx !== 0) kevin.setFlipX(dx < 0)
  }

  updateMobs(dt) {
    for (const mob of this.mobs.getChildren()) {
      if (!mob.active) continue

      // Find nearest player to chase
      let nearest = null, nearestD = Infinity
      for (const p of this.players) {
        const d = Phaser.Math.Distance.Between(mob.x, mob.y, p.x, p.y)
        if (d < nearestD) { nearest = p; nearestD = d }
      }

      // Apply gentle seek force (doesn't override knockback)
      if (nearest && nearestD > 15) {
        const ang = Math.atan2(nearest.y - mob.y, nearest.x - mob.x)
        const spd  = Math.hypot(mob.body.velocity.x, mob.body.velocity.y)
        if (spd < MOB_MAX_SPD) {
          mob.body.velocity.x += Math.cos(ang) * MOB_SEEK_FORCE
          mob.body.velocity.y += Math.sin(ang) * MOB_SEEK_FORCE
        }
      }

      // Contact damage to nearby players
      for (const p of this.players) {
        if (Phaser.Math.Distance.Between(mob.x, mob.y, p.x, p.y) < 28) {
          this.hurtPlayer(p, MOB_DAMAGE_PS * dt)
        }
      }
    }
  }

  updateAnimations() {
    for (const p of this.players) {
      const spd = Math.hypot(p.body.velocity.x, p.body.velocity.y)
      if (spd > 80 && !p.anims.isPlaying) play(p, p.memberId, 'attack')
    }
  }

  updateUI() {
    this.killText.setText(`kills  ${this.kills} / ${this.target}`)
    for (const { bar, player } of this.hpBars) {
      const pct = Math.max(0, player.memberHp / player.maxHp)
      bar.setScale(pct, 1)
      bar.setFillStyle(pct > 0.4 ? 0xb6ff3b : 0xff4f6a)
    }
  }

  // ── Helpers ────────────────────────────────────────────────────────────────

  hurtPlayer(player, amount) {
    player.memberHp = Math.max(0, player.memberHp - amount)
    if (player.memberHp <= 0 && player.isLocal) this.exit(false)
  }

  flashDestroy(mob) {
    this.tweens.add({
      targets: mob, alpha: 0, scale: 1.8, duration: 120,
      onComplete: () => mob.destroy()
    })
  }

  // ── Exit ───────────────────────────────────────────────────────────────────

  exit(survived) {
    if (this.done) return
    this.done = true
    this.players.forEach(p =>
      updateMember(p.memberId, { hp: Math.max(0, Math.ceil(p.memberHp)), alive: p.memberHp > 0 })
    )

    if (this.returnTo === 'Map') {
      const mapScene = this.scene.get('Map')
      this.scene.stop('Field')
      this.scene.wake('Map')
      mapScene.resumeTravel({ ...this.resumePath, survived })
    } else if (!survived) {
      this.scene.start('Map')   // TODO: Dead scene
    } else {
      this.scene.start('Battle', { heroId: this.heroId, bossId: 'milk' })
    }
  }
}
