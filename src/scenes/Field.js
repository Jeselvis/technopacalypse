// Chaos brawl. Movement IS combat — sprint into things to damage them.
// Real physics: mobs chain into mobs into players. Everything bounces.
import Phaser from 'phaser'
import { makeActor, resizeActor, play, centreBody } from '../actors.js'
import { myLook, friendLook, GREEN_MAN } from '../lib/outfit.js'
import { GREENMAN } from '../lib/ably.js'
import { mobPool, queueActor, queueField, registerAnims } from '../lib/assets.js'
import { showLoading } from '../lib/loadingScreen.js'
import { followScreen, fillRect } from '../lib/viewport.js'
import { getActiveParty, updateMember, getChaosLevel, reviveParty, CRAWL_HP, COW, KEVIN_HOME, hasCow, kevinLeft, isOpen, openingName, closingName } from '../lib/gameState.js'
import { tellRoom } from '../lib/progress.js'
import Joystick from '../lib/joystick.js'
import FieldNet, { showOut } from '../lib/fieldNet.js'
import { track } from '../lib/analytics.js'

// Physics — intentionally over the top for chaos
const PLAYER_ACCEL    = 3200
const PLAYER_DRAG     = 350    // low friction: slides everywhere
const PLAYER_MAX_SPD  = 480
const MOB_DRAG        = 180    // mobs sail far when hit
const MOB_BOUNCE      = 0.78
const MOB_SEEK_FORCE  = 22
const MOB_MAX_SPD     = 130
const MOB_DAMAGE_PS   = 18
const KNOCKBACK_MULT  = 5.5    // big launches
const MIN_HIT_SPEED   = 60
const FRIENDLY_DMG    = 0.18
const ENCOUNTER_KILLS = 8
const STANDALONE_KILLS= 25
const MOB_ATTACK_RANGE= 55
const COW_HP          = 250
const COW_ACCEL       = 500    // she'll get there
const COW_GUARD       = 260    // how close a mob gets to her before Kevin has a problem with it

// Attack hit window: first 75% of frames = active damage; last 25% = recovery bump
const ATTACK_ACTIVE_FRAC = 0.75

// Walkable street — tune to match bg_field art (buildings above, gutters at sides).
// Fighters' whole bodies stay inside, so y1 is where the top of a head can go.
function streetFor(v, u) {
  if (!v.portrait) return { x1: v.x + v.w * 0.0625, y1: v.y + v.h * 0.426, x2: v.x + v.w * 0.9375, y2: v.y + v.h * 0.87 }
  // Upright, the picture is cropped to the road itself. Stay clear of the bag and chat buttons.
  return { x1: v.x + 8, y1: v.y + v.h * 0.36 - 96 * u, x2: v.x + v.w - 8, y2: v.y + v.h - Math.max(80, 66 * v.css) }
}

export default class Field extends Phaser.Scene {
  constructor() { super('Field') }

  // fight: set when it's shared with the rest of the room (see lib/fieldNet.js)
  // mobs: who turns up, if not the usual crowd for the location
  init({ nodeId, chaos, fight, mobs, friends = [], slot = 0 } = {}) {
    this.nodeId  = nodeId
    this.chaos   = chaos ?? getChaosLevel(nodeId)
    this.pool    = mobs ?? mobPool(nodeId, this.chaos)
    this.friends = friends   // hero ids, so their art is ready
    this.slot    = slot      // a different starting spot for each player
    this.done    = false
    this.ready   = false
    this.net     = fight ? new FieldNet(this, fight) : null
    this.events.once('shutdown', () => { this.net?.close(); this.net = null })
  }

  // You, Kevin unless he went home, and his cow
  _team() {
    const team = getActiveParty().filter(p => p.id !== 'kevin' || !kevinLeft())
    return hasCow() ? [...team, { id: COW, hp: COW_HP, maxHp: COW_HP }] : team
  }

  // Who to draw them as: you might be in the Green Man suit
  _look(id) { return id === this.registry.get('heroId') ? myLook(this.registry, id) : id }

  // This phone runs the mobs, Kevin and the score. Always true when playing alone.
  get hosting() { return !this.net || this.net.hosting }

  preload() {
    queueField(this, [...this._team().map(p => this._look(p.id)), ...this.friends], this.nodeId, this.chaos, this.pool)
    for (const key of ['joystick_base', 'joystick_knob', 'attack_btn_idle', 'attack_btn_pressed'])
      if (!this.textures.exists(key)) this.load.image(key, `assets/${key}.webp`)
    showLoading(this)
  }

  create({ heroId, returnTo, resumePath } = {}) {
    registerAnims(this)
    track('fight_started', { type: 'street', nodeId: this.nodeId })
    this.heroId          = heroId
    this.returnTo        = returnTo ?? null
    this.resumePath      = resumePath ?? null
    this.kills           = 0
    this.target          = returnTo ? ENCOUNTER_KILLS : STANDALONE_KILLS
    this.countdownActive = true

    this.bg = this.textures.exists('bg_field') ? this.add.image(0, 0, 'bg_field') : null
    this.players       = []
    this.mobs          = null
    this.street        = null
    this.outro         = null
    this.countdownTxt  = null
    this.nextMob       = 0
    this.downSince     = null
    this.peers         = {}     // userId → their fighter
    this.attack        = null   // [how many, which animation], for the other phones
    followScreen(this, v => this._layout(v))

    this.buildPlayers(heroId)
    this.buildMobs()
    this.buildColliders()
    this.buildControls()
    this.buildUI()
    this._layoutUI()

    this.kevinRetarget = 0
    this.kevinGoal     = { x: this.mid.x, y: this.mid.y }
    this.cowRetarget   = 0
    this.cowGoal       = { ...this.mid }

    // Joystick + attack button
    this.joystick = new Joystick(this, {
      onMove:   ({ dx, dy }) => { this._dirX = dx; this._dirY = dy },
      onAttack: () => this._doAttack(),
    })

    this.ready = true
    if (this.net) {
      this.hostChanged()
      this.net.begin()
      if (this.net.result !== undefined) return this.exit(this.net.result)   // took too long to load
    }

    // Countdown, then kick off spawning
    this._countdown(() => {
      this.countdownActive = false
      this.time.addEvent({ delay: 700, loop: true, callback: this.spawnMob, callbackScope: this })
    })
  }

  // Fit the street and everyone on it to the screen. Rotating the phone mid-fight
  // keeps everyone at the same spot on the street.
  _layout(v) {
    const was = this.street, wasSize = this.size
    this.view   = v
    this.size   = v.portrait ? Math.min(1.5, v.w / 560) : Math.min(v.w / 960, v.h / 540)
    this.mid    = { x: v.x + v.w / 2, y: v.y + v.h / 2 }
    const st = this.street = streetFor(v, this.size)
    if (this.bg) fillRect(this.bg, v)
    // Confine all physics to the walkable street (keeps characters off building faces)
    this.physics.world.setBounds(st.x1, st.y1, st.x2 - st.x1, st.y2 - st.y1)

    if (was) {
      const move = s => {
        const x = st.x1 + (s.x - was.x1) / (was.x2 - was.x1) * (st.x2 - st.x1)
        const y = st.y1 + (s.y - was.y1) / (was.y2 - was.y1) * (st.y2 - st.y1)
        if (s.body?.enable) s.body.reset(x, y)
        else s.setPosition(x, y)
      }
      for (const p of this.players) { resizeActor(p, this.size); move(p) }
      for (const m of this.mobs?.getChildren() ?? []) {
        m.setScale(m.artScale * this.size)
        m.shadow?.setScale(this.size)
        move(m)
      }
      this.updateShadows()
      if (this.kevinGoal) this.kevinGoal = { ...this.mid }
      if (this.cowGoal)   this.cowGoal   = { ...this.mid }
    }
    this._layoutUI()
    this._layoutOutro()
  }

  _layoutUI() {
    if (!this.killText) return
    const { view: v, mid } = this
    const f = v.css > 1 ? 1.4 : 1   // phones get bigger text
    if (this.countdownTxt) this.countdownTxt.setPosition(mid.x, mid.y)
    this.joystick?.layout(v)
    this.hpBars.forEach(({ bar, bg, lbl }, i) => {
      const x = v.x + 20, y = v.y + 20 + i * 32
      lbl.setPosition(x, y).setFontSize(11 * f)
      bg.setPosition(x + 60 * f, y)
      bar.setPosition(x + 60 * f, y)
    })
    // Upright there's no room beside the health bars mid-screen, so hug the right edge
    const x = v.portrait ? v.x + v.w - 16 : mid.x
    const ox = v.portrait ? 1 : 0.5
    this.killText.setOrigin(ox, 0).setPosition(x, v.y + 12).setFontSize(15 * f)
    this.encounterText?.setOrigin(ox, 0).setPosition(x, v.y + 12 + 22 * f).setFontSize(11 * f)
  }

  // ── Setup ──────────────────────────────────────────────────────────────────

  buildPlayers(heroId) {
    const party  = this._team()

    party.forEach(member => {
      const angle = member.id === COW ? Math.PI * 1.25 : member.id === 'kevin' ? Math.PI : [0, 1.5, 0.5, 0.75][this.slot % 4] * Math.PI
      const x = this.mid.x + Math.cos(angle) * 110 * this.size
      const y = this.mid.y + Math.sin(angle) * 80 * this.size
      const s = makeActor(this, this._look(member.id), x, y)
      resizeActor(s, this.size)

      this.physics.add.existing(s)
      s.body.setDrag(PLAYER_DRAG, PLAYER_DRAG)
      s.body.setMaxVelocity(PLAYER_MAX_SPD, PLAYER_MAX_SPD)
      s.body.setCollideWorldBounds(true)
      s.body.setBounce(0.25, 0.25)

      s.memberId   = member.id
      s.artId      = this._look(member.id)   // whose sheets to play
      s.memberHp   = member.hp
      s.maxHp      = member.maxHp
      s.isLocal    = member.id === heroId
      s.isKevin    = member.id === 'kevin'
      s.isCow      = member.id === COW
      if (s.isCow) s.body.setMass(3)
      s.isDown     = false
      s.attackPhase = 'none'  // 'active' | 'recovery' | 'none'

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
      if (a.isDying || b.isDying || !this.hosting) return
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
    this._dirX = 0
    this._dirY = 0
    // Joystick handles all input — this method kept as a named hook for layout order
  }

  _doAttack() {
    const me = this.players.find(p => p.isLocal)
    if (!me || me.isDown || this.countdownActive) return
    me.anims.stop()
    let anim = 'attack'
    if (me.artId === 'furlord' && Math.random() < 0.3 && this.anims.exists('furlord:attack2'))
      anim = 'attack2'
    else if (me._facingRight && this.anims.exists(`${me.artId}:attack_right`))
      anim = 'attack_right'
    play(me, me.artId, anim)
    this.attack = [(this.attack?.[0] ?? 0) + 1, anim]
  }

  updateAttackState() {
    for (const p of this.players) {
      const anim = p.anims.currentAnim?.key ?? ''
      const isAtk = (anim.endsWith(':attack') || anim.endsWith(':attack_right') || anim.endsWith(':attack2'))
                    && p.anims.isPlaying
      if (isAtk) {
        const idx   = p.anims.currentFrame?.index ?? 0
        const total = p.anims.currentAnim?.frames?.length ?? 8
        p.attackPhase = idx < Math.floor(total * ATTACK_ACTIVE_FRAC) ? 'active' : 'recovery'
      } else {
        p.attackPhase = 'none'
      }
    }
  }

  buildUI() {
    this.killText = this.add.text(0, 0, '', {
      fontFamily: 'monospace', fontSize: 15, color: '#ffc93b'
    }).setOrigin(0.5, 0).setDepth(10)

    this.hpBars = this.players.map(p => this._makeBar(p, p.artId === GREEN_MAN ? GREENMAN : p.memberId))

    this.encounterText = null
    if (this.returnTo) {
      this.encounterText = this.add.text(0, 0, '— random encounter —', {
        fontFamily: 'monospace', fontSize: 11, color: '#ff4f6a'
      }).setOrigin(0.5, 0).setDepth(10)
    }
  }

  _makeBar(player, name) {
    const bg  = this.add.rectangle(0, 0, 120, 14, 0x3a2060).setOrigin(0, 0.5).setDepth(10)
    const bar = this.add.rectangle(0, 0, 120, 14, 0xb6ff3b).setOrigin(0, 0.5).setDepth(10)
    const lbl = this.add.text(0, 0, name, {
      fontFamily: 'monospace', fontSize: 11, color: '#f6ecff'
    }).setOrigin(0, 0.5).setDepth(10)
    return { bar, bg, lbl, player }
  }

  // ── Spawn ──────────────────────────────────────────────────────────────────

  spawnMob() {
    if (this.done || !this.hosting || this.mobs.countActive(true) >= 25) return
    const a       = Math.random() * Math.PI * 2
    const { street: st, view: v, mid } = this
    const x       = Phaser.Math.Clamp(mid.x + Math.cos(a) * v.w * 0.58, st.x1, st.x2)
    const y       = Phaser.Math.Clamp(mid.y + Math.sin(a) * v.h * 0.7, st.y1, st.y2)
    const mobType = Phaser.Utils.Array.GetRandom(this.pool)
    this._makeMob(`${this.net?.epoch ?? 0}.${this.nextMob++}`, mobType, x, y)
  }

  _makeMob(mobId, mobType, x, y) {
    const cfg     = this.cache.json.get('sprites')[mobType] ?? {}
    const scale   = cfg.scale ?? 1.2

    const mob = this.add.sprite(x, y, mobType + '_walk').setOrigin(0.5, 1).setScale(scale * this.size)
    mob.artScale = scale
    this.physics.add.existing(mob)
    mob.body.setDrag(MOB_DRAG, MOB_DRAG)
    mob.body.setMaxVelocity(600, 600)
    mob.body.setCollideWorldBounds(true)
    mob.body.setBounce(MOB_BOUNCE, MOB_BOUNCE)

    mob.hp      = 2
    mob.mobType = mobType
    mob.state   = 'walk'
    mob.isDying = false
    mob.mobId   = mobId   // the same on every phone

    const sw = (cfg.frameWidth ?? 32) * scale * 0.6
    mob.shadow = this.add.ellipse(x, y, sw, sw * 0.25, 0x000000, 0.3).setScale(this.size)

    if (this.anims.exists(mobType + ':walk')) mob.play(mobType + ':walk')

    this.mobs.add(mob, true)
    return mob
  }

  // ── Collision handlers ─────────────────────────────────────────────────────

  onPlayerMobCollide(player, mob) {
    if (mob.isDying || player.isCow) return   // she isn't a fighter
    const spd = Math.hypot(player.body.velocity.x, player.body.velocity.y)
    const ang = Math.atan2(mob.y - player.y, mob.x - player.x)

    if (player.attackPhase === 'active') {
      // Full hit — big damage, mob rockets away
      this.hurtMob(mob, 2, Math.cos(ang) * 580, Math.sin(ang) * 580, 0.1)
    } else if (player.attackPhase === 'recovery') {
      // Follow-through bump — tiny damage, proportional pushback
      this.hurtMob(mob, 0.25, Math.cos(ang) * spd * 0.5, Math.sin(ang) * spd * 0.5, 0.35)
    } else {
      // Pure physics bump — tiny scratch, velocity-based knockback
      if (spd < MIN_HIT_SPEED) return
      this.hurtMob(mob, spd / 3000, Math.cos(ang) * spd * KNOCKBACK_MULT, Math.sin(ang) * spd * KNOCKBACK_MULT)
    }
  }

  // Someone else hosting: show it right away, and tell them
  hurtMob(mob, damage, vx, vy, flash) {
    if (!this.hosting) this.net.hit(mob, damage, vx, vy)
    mob.hp -= damage
    if (mob.hp <= 0) { this.killMob(mob); return }
    mob.body.setVelocity(vx, vy)
    if (flash) this.tweens.add({ targets: mob, alpha: flash, duration: 50, yoyo: true })
  }

  killMob(mob) {
    if (mob.isDying) return
    mob.isDying = true
    mob.hp = 0
    if (this.hosting) this.kills++   // otherwise the host keeps score
    else this.net.predicted[mob.mobId] = Date.now()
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
    if (a.isCow || b.isCow) return   // shoving her is fine. nobody hurts her.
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
    this.updateCow(dt)
    this.updateRemote(dt)
    this.updateMobs(dt)
    this.updateAttackState()
    this.updateAnimations()
    this.updateShadows()
    this.updateUI()

    if (!this.hosting) return
    if (this.kills >= this.target) return this._endFight(true)

    // Lost once every player is down. Kevin and the cow don't count. Give the last one time to fall over.
    if (!this.players.every(p => p.isDown || p.isKevin || p.isCow)) this.downSince = null
    else if (this.time.now - (this.downSince ??= this.time.now) > 2800) this._endFight(false)
  }

  _endFight(won) {
    this.net?.end(won)
    this.exit(won)
  }

  moveLocalPlayer() {
    const me = this.players.find(p => p.isLocal)
    if (!me || me.isDown || this.countdownActive) return

    // Clear direction ~300ms after mouse stops moving — physics drag decelerates naturally
    if ((this._dirX !== 0 || this._dirY !== 0) && this.time.now - this._lastMoveTime > 300) {
      this._dirX = 0
      this._dirY = 0
    }

    me.body.setAcceleration(this._dirX * PLAYER_ACCEL, this._dirY * PLAYER_ACCEL)
    if (this._dirX !== 0) {
      me._facingRight = this._dirX > 0
      if (!this.anims.exists(`${me.artId}:walk_right`)) me.setFlipX(this._dirX < 0)
    }
  }

  updateKevin(dt) {
    const kevin = this.players.find(p => p.isKevin)
    if (!kevin || kevin.isDown || !this.hosting || this.countdownActive) return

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
        const st = this.street
        this.kevinGoal = {
          x: Phaser.Math.Between(st.x1 + 60, st.x2 - 60),
          y: Phaser.Math.Between(st.y1 + 20, st.y2 - 20)
        }
      }
    }

    const threat = this._cowThreat()
    if (threat) this.kevinGoal = { x: threat.x, y: threat.y }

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

  // The mob bothering the cow the most
  _cowThreat() {
    const cow = this.players.find(p => p.isCow && !p.isDown)
    if (!cow) return null
    const far = mob => Math.hypot(mob.x - cow.x, mob.y - cow.y)
    const [mob] = this.mobs.getChildren().filter(m => m.active && !m.isDying).sort((a, b) => far(a) - far(b))
    return mob && far(mob) < COW_GUARD * this.size ? mob : null
  }

  // She wanders. That's all she does.
  updateCow(dt) {
    const cow = this.players.find(p => p.isCow)
    if (!cow || cow.isDown || !this.hosting || this.countdownActive) return
    this.cowRetarget -= dt
    if (this.cowRetarget <= 0) {
      this.cowRetarget = 3 + Math.random() * 3
      const st = this.street
      this.cowGoal = { x: Phaser.Math.Between(st.x1 + 60, st.x2 - 60), y: Phaser.Math.Between(st.y1 + 20, st.y2 - 20) }
    }
    const dx = this.cowGoal.x - cow.x, dy = this.cowGoal.y - cow.y
    const len = Math.hypot(dx, dy)
    if (len < 30 * this.size) return cow.body.setAcceleration(0, 0)
    // Slow, but a shove still sends her flying
    const slow = Math.hypot(cow.body.velocity.x, cow.body.velocity.y) < 80
    cow.body.setAcceleration(slow ? dx / len * COW_ACCEL : 0, slow ? dy / len * COW_ACCEL : 0)
    cow._facingRight = dx > 0
  }

  // Kevin finishes the fight, then takes her home. He's back at the next place (Map.arriveAt).
  _cowDied() {
    if (this.hosting && isOpen(COW)) {   // one phone tells the room
      tellRoom(closingName(COW))
      tellRoom(openingName(KEVIN_HOME))
    }
    this.encounterText?.setText('kevin saw that.')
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

      const inRange          = nearestD < MOB_ATTACK_RANGE * this.size
      const movingLeft       = mob.x > nearest.x
      const hasDirectionalWalk = this.anims.exists(mob.mobType + ':walk_right')

      if (inRange) this.hurtPlayer(nearest, MOB_DAMAGE_PS * dt)
      if (!this.hosting) this._chase(mob, mob.net)

      if (this.hosting ? inRange : mob.net.attacking) {
        // Switch to attack state
        if (mob.state !== 'attack') {
          mob.state = 'attack'
          if (!hasDirectionalWalk) mob.setFlipX(!movingLeft)
          if (this.anims.exists(mob.mobType + ':attack')) mob.play(mob.mobType + ':attack')
          centreBody(mob)
        }
        mob.body.setAcceleration(0, 0)
      } else {
        // Directional walk — asymmetric mobs use dedicated sheets, others flip
        const walkKey = hasDirectionalWalk
          ? (movingLeft ? mob.mobType + ':walk' : mob.mobType + ':walk_right')
          : mob.mobType + ':walk'
        if (!hasDirectionalWalk) mob.setFlipX(!movingLeft)
        if (mob.state !== 'walk' || (hasDirectionalWalk && mob.anims.currentAnim?.key !== walkKey)) {
          mob.state = 'walk'
          if (this.anims.exists(walkKey)) mob.play(walkKey)
          centreBody(mob)
        }
        if (!this.hosting) continue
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
      const spd          = p.net ? p.net.speed : Math.hypot(p.body.velocity.x, p.body.velocity.y)
      const moving       = spd > 60
      const hasWalk      = this.anims.exists(`${p.artId}:walk`)
      const hasWalkRight = this.anims.exists(`${p.artId}:walk_right`)
      const facingRight  = p._facingRight ?? false
      const walkAnim     = hasWalkRight && facingRight ? 'walk_right' : 'walk'
      const isWalking    = p.anims.currentAnim?.key === `${p.artId}:walk` ||
                           p.anims.currentAnim?.key === `${p.artId}:walk_right`

      if (moving && hasWalk && !p.anims.isPlaying) {
        play(p, p.artId, walkAnim)
      } else if (moving && hasWalkRight && isWalking && p.anims.currentAnim?.key !== `${p.artId}:${walkAnim}`) {
        play(p, p.artId, walkAnim)
      } else if (!moving && isWalking) {
        play(p, p.artId, 'idle')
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
    if (player.isDown || player.net) return   // each phone looks after its own hero
    player.memberHp = Math.max(0, player.memberHp - amount)
    if (player.memberHp <= 0) this.downPlayer(player)
  }

  downPlayer(player) {
    if (player.isDown) return
    player.isDown   = true
    player.memberHp = 0
    if (player.body) player.body.enable = false
    if (player.shadow) this.tweens.add({ targets: player.shadow, alpha: 0, duration: 300 })
    if (player.isCow) this._cowDied()

    if (this.anims.exists(`${player.artId}:defeated`)) {
      play(player, player.artId, 'defeated')
      player.once('animationcomplete', () => this._vanishPlayer(player))
    } else {
      // Fallback until anim sheets wired
      this.tweens.add({ targets: player, angle: 90, alpha: 0.45, duration: 380,
        onComplete: () => this._vanishPlayer(player) })
    }

    // update() ends the fight once nobody's left standing
    if (player.isLocal && this.players.some(p => p.isPeer && !p.isDown))
      this.encounterText?.setText("you're down. the gang can still win this.")
  }

  _vanishPlayer(player) {
    this.time.delayedCall(1000, () => {
      this.tweens.add({ targets: player, alpha: 0, duration: 400 })
    })
  }

  // ── Sharing the fight (lib/fieldNet.js) ────────────────────────────────────
  // A fighter or mob with `net` set is moved by another phone. net.x and net.y are
  // a share of the street, so the same spot works on every screen.

  _toStreet({ x, y }) {
    const st = this.street
    return [+((x - st.x1) / (st.x2 - st.x1)).toFixed(4), +((y - st.y1) / (st.y2 - st.y1)).toFixed(4)]
  }

  _fromStreet(x, y) {
    const st = this.street
    return { x: st.x1 + x * (st.x2 - st.x1), y: st.y1 + y * (st.y2 - st.y1) }
  }

  // What the other phones need to know about your hero
  describeMe() {
    const me = this.players.find(p => p.isLocal)
    const [x, y] = this._toStreet(me)
    return {
      hero: me.memberId, name: this.registry.get('username'), x, y,
      hp: Math.ceil(me.memberHp), right: !!me._facingRight, attack: this.attack, down: me.isDown
    }
  }

  // ...and, from the host, everything else
  describeStreet() {
    const tell  = p => p && { at: this._toStreet(p), hp: Math.ceil(p.memberHp), right: !!p._facingRight, down: p.isDown }
    const mobs  = this.mobs.getChildren().filter(m => !m.isDying)
    return {
      kills: this.kills,
      live:  !this.countdownActive,
      kevin: tell(this.players.find(p => p.isKevin)),
      cow:   tell(this.players.find(p => p.isCow)),
      mobs:  mobs.map(m => [m.mobId, m.mobType, ...this._toStreet(m), +m.hp.toFixed(2), m.state === 'attack' ? 1 : 0])
    }
  }

  updatePeer(userId, { hero, name, x, y, hp, right, attack, down }) {
    const p = this.peers[userId] ?? this._addPeer(userId, hero, name, x, y)
    if (!p || p.isDown) return
    Object.assign(p.net, { x, y })
    p.memberHp     = hp
    p._facingRight = right
    if (down) return this.downPlayer(p)
    const swings = attack?.[0] ?? 0
    if (swings !== p.net.attacks) {
      const missed = p.net.attacks === undefined   // swung before we got here
      p.net.attacks = swings
      if (!missed && this.anims.exists(`${p.artId}:${attack[1]}`)) { p.anims.stop(); play(p, p.artId, attack[1]) }
    }
    if (!this.anims.exists(`${p.artId}:walk_right`)) p.setFlipX(!right)
  }

  // Somebody we didn't expect. They show up once their art has loaded.
  _haveArt(id) {
    if (this.textures.exists(id + '_static')) return true
    if (this.load.isLoading()) return false
    queueActor(this, id)
    this.load.once('complete', () => registerAnims(this))
    this.load.start()
    return false
  }

  _addPeer(userId, hero, name, x, y) {
    const look = friendLook(userId, hero)
    if (!this._haveArt(look)) return null
    const at = this._fromStreet(x, y)
    const s  = makeActor(this, look, at.x, at.y)
    resizeActor(s, this.size)
    s.setPosition(at.x, at.y).setAlpha(0.65)
    this.physics.add.existing(s)
    s.body.enable = false
    s.memberId = hero
    s.artId    = look
    s.maxHp    = this.cache.json.get('heroes').find(h => h.id === hero)?.hp ?? 1
    s.isPeer   = true
    s.isDown   = false
    s.net      = { x, y, speed: 0 }
    this.players.push(s)
    this.hpBars.push(this._makeBar(s, look === GREEN_MAN ? GREENMAN : (name ?? hero).slice(0, 8)))
    this._layoutUI()
    return this.peers[userId] = s
  }

  dropPeer(userId) {
    const p = this.peers[userId]
    if (!p) return
    delete this.peers[userId]
    this.players.splice(this.players.indexOf(p), 1)
    const [bar] = this.hpBars.splice(this.hpBars.findIndex(b => b.player === p), 1)
    for (const o of [bar.bar, bar.bg, bar.lbl, p.shadow, p]) o.destroy()
    this._layoutUI()
  }

  updateStreet({ kills, live, kevin, cow, mobs }) {
    this.kills = kills
    if (live) this.skipCountdown = true   // the host is already swinging

    for (const p of this.players.filter(p => p.isKevin || p.isCow)) {
      const now = p.isCow ? cow : kevin
      if (!now || p.isDown) continue
      ;[p.net.x, p.net.y] = now.at
      p.memberHp     = now.hp
      p._facingRight = now.right
      if (now.down) this.downPlayer(p)
    }

    const here = new Map(this.mobs.getChildren().filter(m => !m.isDying).map(m => [m.mobId, m]))
    for (const [id, type, x, y, hp, attacking] of mobs) {
      let mob = here.get(id)
      here.delete(id)
      if (!mob) {
        if (this.net.isPredicted(id) || !this._haveArt(type)) continue
        const at = this._fromStreet(x, y)
        mob = this._makeMob(id, type, at.x, at.y)
      }
      mob.hp  = hp
      mob.net = { x, y, attacking: !!attacking }
    }
    for (const gone of here.values()) this.killMob(gone)
  }

  // Hits other players landed on our mobs
  takeHits(hits) {
    for (const mob of [...this.mobs.getChildren()]) {
      const hit = !mob.isDying && hits[mob.mobId]
      if (hit) this.hurtMob(mob, ...hit, 0.35)
    }
  }

  // Started, joined, or taken over: sort out who moves Kevin, his cow and the mobs
  hostChanged() {
    for (const p of this.players.filter(p => (p.isKevin || p.isCow) && !p.isDown)) {
      const [x, y] = this._toStreet(p)
      p.net = this.hosting ? null : { x, y, speed: 0 }
      p.body.enable = this.hosting
      if (this.hosting) p.body.reset(p.x, p.y)
    }
    for (const mob of [...this.mobs.getChildren()]) {
      if (mob.isDying) continue
      if (this.hosting) mob.net = null
      else { mob.shadow?.destroy(); mob.destroy() }   // the new host sends theirs
    }
  }

  fightOver(won) { if (this.ready) this.exit(won) }

  updateRemote(dt) {
    for (const p of this.players) {
      if (!p.net || p.isDown) continue
      const to = this._fromStreet(p.net.x, p.net.y)
      const k  = Math.min(1, dt * 12)
      const dx = (to.x - p.x) * k, dy = (to.y - p.y) * k
      p.setPosition(p.x + dx, p.y + dy)
      p.net.speed = dt ? Math.hypot(dx, dy) / dt : 0
    }
  }

  // Glide to where the host says, still solid enough to run into
  _chase(mob, { x, y }) {
    const to = this._fromStreet(x, y)
    if (Math.hypot(to.x - mob.x, to.y - mob.y) > 220 * this.size) mob.body.reset(to.x, to.y)
    else mob.body.setVelocity((to.x - mob.x) * 9, (to.y - mob.y) * 9)
  }

  // ── Countdown ─────────────────────────────────────────────────────────────

  _countdown(onDone) {
    const steps = [
      { text: 'GET READY!', color: '#b6ff3b', hold: 700 },
      { text: '5', color: '#ffc93b', hold: 600 },
      { text: '4', color: '#ffc93b', hold: 600 },
      { text: '3', color: '#ffc93b', hold: 600 },
      { text: '2', color: '#ff9b3b', hold: 600 },
      { text: '1', color: '#ff4f6a', hold: 600 },
    ]

    this.countdownTxt = this.add.text(this.mid.x, this.mid.y, '', {
      fontFamily: 'monospace', fontSize: 80, fontStyle: 'bold',
      stroke: '#0d0716', strokeThickness: 10,
    }).setOrigin(0.5).setDepth(30)

    let i = 0
    this.skipCountdown = false
    const next = () => {
      if (this.done) return
      if (i >= steps.length || this.skipCountdown) {
        this.countdownTxt.destroy()
        this.countdownTxt = null
        onDone()
        return
      }
      const { text, color, hold } = steps[i++]
      this.countdownTxt.setText(text).setColor(color).setAlpha(0).setScale(1.5)
      this.tweens.add({
        targets: this.countdownTxt, alpha: 1, scaleX: 1, scaleY: 1,
        duration: 180, ease: 'Back.Out',
        onComplete: () => {
          this.time.delayedCall(hold, () => {
            this.tweens.add({
              targets: this.countdownTxt, alpha: 0, scaleX: 0.8, scaleY: 0.8,
              duration: 120, onComplete: next
            })
          })
        }
      })
    }

    next()
  }

  // ── Exit ───────────────────────────────────────────────────────────────────

  exit(survived) {
    if (this.done) return
    this.done = true
    track('fight_ended', { type: 'street', nodeId: this.nodeId, result: survived ? 'won' : 'lost' })
    this.joystick?.destroy()
    this.fightId = this.net?.id
    if (this.net) showOut()
    this.net?.close()
    this.players.filter(p => !p.isPeer && !p.isCow).forEach(p => {
      // Survived: downed members crawl back with 1 HP. Lost: keep 0.
      const hp = (survived && p.isDown) ? 1 : Math.max(0, Math.ceil(p.memberHp))
      updateMember(p.memberId, { hp, alive: hp > 0, ...(p.isDown && { poisoned: false }) })
    })

    const bgKey  = survived ? 'bg_victory' : 'bg_defeat'
    const label  = survived ? 'mob cleared.' : Object.keys(this.peers).length ? 'the gang got dropped.' : 'you got dropped.'
    const color  = survived ? '#b6ff3b' : '#ff4f6a'

    // Painting full-screen, then dim overlay, then text at bottom
    const backdrop = this.add.rectangle(0, 0, 10, 10, 0x0d0716).setOrigin(0).setDepth(20).setAlpha(0)
    const painting = this.textures.exists(bgKey) ? this.add.image(0, 0, bgKey).setDepth(20).setAlpha(0) : null
    if (painting) this.tweens.add({ targets: [backdrop, painting], alpha: 1, duration: 700 })
    const overlay = this.add.rectangle(0, 0, 10, 10, 0x000000).setOrigin(0).setDepth(21).setAlpha(0)
    this.tweens.add({ targets: overlay, alpha: 0.45, duration: 700 })

    const txt = this.add.text(0, 0, label, {
      fontFamily: 'monospace', fontSize: 28, color, fontStyle: 'bold'
    }).setOrigin(0.5).setDepth(22).setAlpha(0)
    this.outro = { backdrop, painting, overlay, txt }
    this._layoutOutro()
    this.tweens.add({
      targets: txt, alpha: 1, duration: 400, delay: 500,
      onComplete: () => {
        this.time.delayedCall(2200, () => {
          if (!survived) reviveParty(CRAWL_HP)
          if (this.returnTo === 'Map') {
            const mapScene = this.scene.get('Map')
            this.scene.stop('Field')
            this.scene.wake('Map')
            mapScene.resumeTravel({ ...this.resumePath, survived, fight: this.fightId })
          } else if (!survived) {
            this.scene.start('Map')
          } else {
            this.scene.start('Battle', { heroId: this.heroId, bossId: 'milk' })
          }
        })
      }
    })
  }

  _layoutOutro() {
    if (!this.outro) return
    const { backdrop, painting, overlay, txt } = this.outro
    const { view: v, mid } = this
    for (const r of [backdrop, overlay]) r.setPosition(v.x, v.y).setSize(v.w, v.h)
    // Upright, show the whole painting rather than cropping the gang out of it
    if (painting) fillRect(painting, v, v.portrait)
    txt.setPosition(mid.x, v.portrait ? mid.y + v.w * 0.28 + 60 : v.y + v.h * 0.89)
  }
}
