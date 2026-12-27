// Chaos brawl. Movement IS combat — sprint into things to damage them.
// Real physics: mobs chain into mobs into players. Everything bounces.
import Phaser from 'phaser'
import { makeActor, play } from '../actors.js'
import { getActiveParty, updateMember, getChaosLevel } from '../lib/gameState.js'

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
const MOB_ATTACK_RANGE= 55     // px — switch from walk to attack anim
const MOB_TYPES       = ['mob_rat', 'mob_margaret', 'mob_maureen', 'mob_lepercorn', 'mob_rickety']
const LOCATION_MOBS   = {
  wildwood: ['mob_beach_dog', 'mob_beach_dog', 'mob_beach_dog', 'mob_maureen', 'mob_rat'],
  suburbs:  ['mob_rat', 'mob_margaret', 'mob_lepercorn', 'mob_rat', 'mob_maureen'],
}

// Walkable street area — tune to match bg_field art (buildings above, gutters at sides)
const STREET = { x1: 60, y1: 230, x2: 900, y2: 470 }

export default class Field extends Phaser.Scene {
  constructor() { super('Field') }

  preload() {
    if (!this.textures.exists('bg_victory'))
      this.load.image('bg_victory', 'assets/bg_victory.webp')
    if (!this.textures.exists('bg_defeat'))
      this.load.image('bg_defeat', 'assets/bg_defeat.webp')
  }

  create({ heroId, returnTo, resumePath, nodeId } = {}) {
    this.nodeId = nodeId
    this.heroId     = heroId
    this.returnTo   = returnTo ?? null
    this.resumePath = resumePath ?? null
    this.done       = false
    this.kills      = 0
    this.target     = returnTo ? ENCOUNTER_KILLS : STANDALONE_KILLS

    this.add.rectangle(480, 270, 960, 540, 0x0d0716)
    if (this.textures.exists('bg_field'))
      this.add.image(480, 270, 'bg_field').setDisplaySize(960, 540)

    // Confine all physics to the walkable street (keeps characters off building faces)
    this.physics.world.setBounds(STREET.x1, STREET.y1, STREET.x2 - STREET.x1, STREET.y2 - STREET.y1)

    this.buildPlayers(heroId)
    this.buildMobs()
    this.buildColliders()
    this.buildControls()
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
      s.isDown    = false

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
      if (a.isDying || b.isDying) return
      const relSpd = Math.hypot(
        a.body.velocity.x - b.body.velocity.x,
        a.body.velocity.y - b.body.velocity.y
      )
      if (relSpd < 120) return
      a.hp--
      b.hp--
      if (a.hp <= 0) this.killMob(a)
      if (b.hp <= 0) this.killMob(b)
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

  buildControls() {
    this._dirX         = 0
    this._dirY         = 0
    this._lastPtrX     = this.input.mousePointer?.x ?? 480
    this._lastPtrY     = this.input.mousePointer?.y ?? 270
    this._lastMoveTime = 0

    this.input.on('pointerdown', ptr => {
      this._lastPtrX = ptr.x
      this._lastPtrY = ptr.y
      const me = this.players.find(p => p.isLocal)
      if (me && !me.isDown) {
        me.anims.stop()
        // Furlord: 30% chance alt attack on click
        let anim = 'attack'
        if (me.memberId === 'furlord' && Math.random() < 0.3 && this.anims.exists('furlord:attack2')) {
          anim = 'attack2'
        } else if (me._facingRight && this.anims.exists(`${me.memberId}:attack_right`)) {
          anim = 'attack_right'
        }
        play(me, me.memberId, anim)
      }
    })

    this.input.on('pointermove', ptr => {
      const dx  = ptr.x - this._lastPtrX
      const dy  = ptr.y - this._lastPtrY
      const len = Math.hypot(dx, dy)
      if (len > 4) {
        this._dirX         = dx / len
        this._dirY         = dy / len
        this._lastMoveTime = this.time.now
      }
      this._lastPtrX = ptr.x
      this._lastPtrY = ptr.y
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
    const a       = Math.random() * Math.PI * 2
    const x       = Phaser.Math.Clamp(480 + Math.cos(a) * 560, STREET.x1, STREET.x2)
    const y       = Phaser.Math.Clamp(270 + Math.sin(a) * 380, STREET.y1, STREET.y2)
    const rawPool = LOCATION_MOBS[this.nodeId] ?? MOB_TYPES
    const chaos   = getChaosLevel(this.nodeId)
    const pool    = chaos >= 2 ? rawPool.map(m => m === 'mob_maureen' ? 'mob_maureen_cat' : m) : rawPool
    const mobType = Phaser.Utils.Array.GetRandom(pool)
    const cfg     = this.cache.json.get('sprites')[mobType] ?? {}
    const scale   = cfg.scale ?? 1.2

    const mob = this.add.sprite(x, y, mobType + '_walk').setOrigin(0.5, 1).setScale(scale)
    this.physics.add.existing(mob)
    mob.body.setDrag(MOB_DRAG, MOB_DRAG)
    mob.body.setMaxVelocity(600, 600)
    mob.body.setCollideWorldBounds(true)
    mob.body.setBounce(MOB_BOUNCE, MOB_BOUNCE)

    mob.hp      = 2
    mob.mobType = mobType
    mob.state   = 'walk'
    mob.isDying = false

    const sw = (cfg.frameWidth ?? 32) * scale * 0.6
    mob.shadow = this.add.ellipse(x, y, sw, sw * 0.25, 0x000000, 0.3)

    if (this.anims.exists(mobType + ':walk')) mob.play(mobType + ':walk')

    this.mobs.add(mob, true)
  }

  // ── Collision handlers ─────────────────────────────────────────────────────

  onPlayerMobCollide(player, mob) {
    if (mob.isDying) return
    const spd = Math.hypot(player.body.velocity.x, player.body.velocity.y)
    if (spd < MIN_HIT_SPEED) return

    mob.hp--
    if (mob.hp <= 0) { this.killMob(mob); return }

    // Knockback
    const ang = Math.atan2(mob.y - player.y, mob.x - player.x)
    mob.body.setVelocity(Math.cos(ang) * spd * KNOCKBACK_MULT, Math.sin(ang) * spd * KNOCKBACK_MULT)
    this.tweens.add({ targets: mob, alpha: 0.2, duration: 60, yoyo: true })
  }

  killMob(mob) {
    if (mob.isDying) return
    mob.isDying = true
    mob.hp = 0
    this.kills++
    if (mob.body) mob.body.enable = false
    if (mob.shadow) this.tweens.add({ targets: mob.shadow, alpha: 0, duration: 200 })

    if (this.anims.exists(mob.mobType + ':defeated')) {
      mob.play(mob.mobType + ':defeated')
      mob.once('animationcomplete', () => {
        this.time.delayedCall(200, () => {
          mob.shadow?.destroy()
          mob.destroy()
        })
      })
    } else {
      this.tweens.add({
        targets: mob, alpha: 0, scaleX: mob.scaleX * 1.5, scaleY: mob.scaleY * 1.5,
        duration: 200,
        onComplete: () => { mob.shadow?.destroy(); mob.destroy() }
      })
    }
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
    this.updateShadows()
    this.updateUI()

    if (this.kills >= this.target) this.exit(true)
  }

  moveLocalPlayer() {
    const me = this.players.find(p => p.isLocal)
    if (!me || me.isDown) return

    // Clear direction ~300ms after mouse stops moving — physics drag decelerates naturally
    if ((this._dirX !== 0 || this._dirY !== 0) && this.time.now - this._lastMoveTime > 300) {
      this._dirX = 0
      this._dirY = 0
    }

    me.body.setAcceleration(this._dirX * PLAYER_ACCEL, this._dirY * PLAYER_ACCEL)
    if (this._dirX !== 0) {
      me._facingRight = this._dirX > 0
      if (!this.anims.exists(`${me.memberId}:walk_right`)) me.setFlipX(this._dirX < 0)
    }
  }

  updateKevin(dt) {
    const kevin = this.players.find(p => p.isKevin)
    if (!kevin || kevin.isDown) return

    this.kevinRetarget -= dt
    if (this.kevinRetarget <= 0) {
      this.kevinRetarget = 1.2 + Math.random() * 2.5
      const mobs = this.mobs.getChildren().filter(m => m.active)
      if (mobs.length && Math.random() > 0.35) {
        // Occasionally targets a mob
        const target = mobs[Math.floor(Math.random() * mobs.length)]
        this.kevinGoal = { x: target.x, y: target.y }
      } else {
        // Mostly wanders randomly — constrained to street area
        this.kevinGoal = {
          x: Phaser.Math.Between(STREET.x1 + 60, STREET.x2 - 60),
          y: Phaser.Math.Between(STREET.y1 + 20, STREET.y2 - 20)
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
    if (dx !== 0) {
      kevin._facingRight = dx > 0
      if (!this.anims.exists('kevin:walk_right')) kevin.setFlipX(dx < 0)
    }
  }

  updateMobs(dt) {
    for (const mob of this.mobs.getChildren()) {
      if (!mob.active || mob.isDying) continue

      // Track shadow
      if (mob.shadow) { mob.shadow.x = mob.x; mob.shadow.y = mob.y }

      // Nearest active player
      let nearest = null, nearestD = Infinity
      for (const p of this.players) {
        if (p.isDown) continue
        const d = Phaser.Math.Distance.Between(mob.x, mob.y, p.x, p.y)
        if (d < nearestD) { nearest = p; nearestD = d }
      }
      if (!nearest) continue

      const movingLeft       = mob.x > nearest.x
      const hasDirectionalWalk = this.anims.exists(mob.mobType + ':walk_right')

      if (nearestD < MOB_ATTACK_RANGE) {
        // Switch to attack state
        if (mob.state !== 'attack') {
          mob.state = 'attack'
          if (!hasDirectionalWalk) mob.setFlipX(!movingLeft)
          if (this.anims.exists(mob.mobType + ':attack')) mob.play(mob.mobType + ':attack')
        }
        mob.body.setAcceleration(0, 0)
        // Contact damage
        this.hurtPlayer(nearest, MOB_DAMAGE_PS * dt)
      } else {
        // Directional walk — asymmetric mobs use dedicated sheets, others flip
        const walkKey = hasDirectionalWalk
          ? (movingLeft ? mob.mobType + ':walk' : mob.mobType + ':walk_right')
          : mob.mobType + ':walk'
        if (!hasDirectionalWalk) mob.setFlipX(!movingLeft)
        if (mob.state !== 'walk' || (hasDirectionalWalk && mob.anims.currentAnim?.key !== walkKey)) {
          mob.state = 'walk'
          if (this.anims.exists(walkKey)) mob.play(walkKey)
        }
        // Seek toward player
        const ang = Math.atan2(nearest.y - mob.y, nearest.x - mob.x)
        const spd = Math.hypot(mob.body.velocity.x, mob.body.velocity.y)
        if (spd < MOB_MAX_SPD) {
          mob.body.velocity.x += Math.cos(ang) * MOB_SEEK_FORCE
          mob.body.velocity.y += Math.sin(ang) * MOB_SEEK_FORCE
        }
      }
    }
  }

  updateShadows() {
    for (const p of this.players) {
      if (p.shadow) { p.shadow.x = p.x; p.shadow.y = p.y }
    }
  }

  updateAnimations() {
    for (const p of this.players) {
      if (p.isDown) continue
      const spd          = Math.hypot(p.body.velocity.x, p.body.velocity.y)
      const moving       = spd > 60
      const hasWalk      = this.anims.exists(`${p.memberId}:walk`)
      const hasWalkRight = this.anims.exists(`${p.memberId}:walk_right`)
      const facingRight  = p._facingRight ?? false
      const walkAnim     = hasWalkRight && facingRight ? 'walk_right' : 'walk'
      const isWalking    = p.anims.currentAnim?.key === `${p.memberId}:walk` ||
                           p.anims.currentAnim?.key === `${p.memberId}:walk_right`

      if (moving && hasWalk && !p.anims.isPlaying) {
        play(p, p.memberId, walkAnim)
      } else if (moving && hasWalkRight && isWalking && p.anims.currentAnim?.key !== `${p.memberId}:${walkAnim}`) {
        play(p, p.memberId, walkAnim)
      } else if (!moving && isWalking) {
        play(p, p.memberId, 'idle')
      }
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
    if (player.isDown) return
    player.memberHp = Math.max(0, player.memberHp - amount)
    if (player.memberHp <= 0) this.downPlayer(player)
  }

  downPlayer(player) {
    if (player.isDown) return
    player.isDown   = true
    player.memberHp = 0
    if (player.body) player.body.enable = false
    if (player.shadow) this.tweens.add({ targets: player.shadow, alpha: 0, duration: 300 })

    if (this.anims.exists(`${player.memberId}:defeated`)) {
      play(player, player.memberId, 'defeated')
      player.once('animationcomplete', () => this._vanishPlayer(player))
    } else {
      // Fallback until anim sheets wired
      this.tweens.add({ targets: player, angle: 90, alpha: 0.45, duration: 380,
        onComplete: () => this._vanishPlayer(player) })
    }

    if (player.isLocal) {
      // Death anim (~1.3s) + 1s vanish delay + buffer
      this.time.delayedCall(2800, () => this.exit(false))
    }
  }

  _vanishPlayer(player) {
    this.time.delayedCall(1000, () => {
      this.tweens.add({ targets: player, alpha: 0, duration: 400 })
    })
  }

  // ── Exit ───────────────────────────────────────────────────────────────────

  exit(survived) {
    if (this.done) return
    this.done = true
    this.players.forEach(p => {
      // Survived: downed members crawl back with 1 HP. Lost: keep 0.
      const hp = (survived && p.isDown) ? 1 : Math.max(0, Math.ceil(p.memberHp))
      updateMember(p.memberId, { hp, alive: hp > 0 })
    })

    const bgKey  = survived ? 'bg_victory' : 'bg_defeat'
    const label  = survived ? 'mob cleared.' : 'you got dropped.'
    const color  = survived ? '#b6ff3b' : '#ff4f6a'

    // Painting full-screen, then dim overlay, then text at bottom
    if (this.textures.exists(bgKey)) {
      const painting = this.add.image(480, 270, bgKey).setDisplaySize(960, 540).setDepth(20).setAlpha(0)
      this.tweens.add({ targets: painting, alpha: 1, duration: 700 })
    }
    const overlay = this.add.rectangle(480, 270, 960, 540, 0x000000, 0).setDepth(21)
    this.tweens.add({ targets: overlay, alpha: 0.45, duration: 700 })

    const txt = this.add.text(480, 480, label, {
      fontFamily: 'monospace', fontSize: 28, color, fontStyle: 'bold'
    }).setOrigin(0.5).setDepth(22).setAlpha(0)
    this.tweens.add({
      targets: txt, alpha: 1, duration: 400, delay: 500,
      onComplete: () => {
        this.time.delayedCall(2200, () => {
          if (this.returnTo === 'Map') {
            const mapScene = this.scene.get('Map')
            this.scene.stop('Field')
            this.scene.wake('Map')
            mapScene.resumeTravel({ ...this.resumePath, survived })
          } else if (!survived) {
            this.scene.start('Map')
          } else {
            this.scene.start('Battle', { heroId: this.heroId, bossId: 'milk' })
          }
        })
      }
    })
  }
}
