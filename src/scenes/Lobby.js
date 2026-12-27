import Phaser from 'phaser'
import { getSession, logout, createRoom, joinRoom } from '../lib/api.js'
import { connect as ablyConnect } from '../lib/ably.js'
import { initChat } from '../lib/chatPanel.js'
import { getHeroPick, clearHeroPick } from '../lib/heroPick.js'
import { init as initGS } from '../lib/gameState.js'

export default class Lobby extends Phaser.Scene {
  constructor() { super('Lobby') }

  async create() {
    const session = getSession()
    if (!session) return this.scene.start('Login')

    this.session = session

    // Check for a saved game in progress
    const savedCode = localStorage.getItem('tp_last_room')
    let savedRoomExists = false
    if (savedCode) {
      try {
        await joinRoom(savedCode)
        savedRoomExists = true
      } catch { /* room gone — ignore */ }
    }

    this.overlay = document.createElement('div')
    this.overlay.className = 'ui-overlay'
    this.overlay.innerHTML = `
      <div class="ui-panel lobby-panel">
        <h1>TECHPOCALYPSE</h1>
        <p class="subtitle">the gang assembles</p>

        ${savedRoomExists ? `
          <div class="continue-block">
            <div class="label" style="margin-bottom:6px">GAME IN PROGRESS</div>
            <button class="btn" id="continue-btn">↩ Rejoin ${savedCode}</button>
            <p style="font-size:10px;color:var(--muted);margin-top:6px;text-align:center">picks up where you left off — chat and all</p>
          </div>
          <div class="divider">or start fresh</div>
        ` : ''}

        <button class="btn ${savedRoomExists ? 'btn-secondary' : ''}" id="create-btn">Start a New Hustle</button>
        ${savedRoomExists ? `<p style="font-size:10px;color:var(--danger);text-align:center;margin-top:4px">this ends your current game (${savedCode}) and removes you from that chat</p>` : ''}

        <div class="divider">or crash one in progress</div>

        <div style="display:flex;gap:10px">
          <input id="code-input" placeholder="enter code" maxlength="4"
            style="text-transform:uppercase;letter-spacing:4px;font-size:20px;text-align:center" />
          <button class="btn" id="join-btn" style="width:auto;padding:0 24px">Join</button>
        </div>

        <p class="error-msg" id="lobby-error"></p>

        <div id="room-view" style="display:none;flex-direction:column;gap:16px">
          <div class="room-code-block">
            <div class="label">THE INVITATION</div>
            <div class="room-code" id="room-code-display">----</div>
            <div class="label" style="margin-top:8px">share this with the gang</div>
          </div>

          <div>
            <div class="label" style="margin-bottom:8px">WHO'S HERE</div>
            <ul class="presence-list" id="presence-list">
              <li><span class="presence-dot"></span> connecting...</li>
            </ul>
          </div>

          <button class="btn" id="start-btn">The Gang Goes on an Adventure</button>
          <button class="btn btn-secondary" id="leave-btn">Actually Never Mind</button>
        </div>

        <button class="btn btn-danger" id="logout-btn" style="margin-top:8px">That's Not Me (logout)</button>
      </div>
    `
    document.body.appendChild(this.overlay)

    if (savedRoomExists) {
      this.overlay.querySelector('#continue-btn').addEventListener('click', () => this.handleContinue(savedCode))
    }
    this.overlay.querySelector('#create-btn').addEventListener('click', () => this.handleCreate())
    this.overlay.querySelector('#join-btn').addEventListener('click',   () => this.handleJoin())
    this.overlay.querySelector('#start-btn').addEventListener('click',  () => this.startGame())
    this.overlay.querySelector('#leave-btn').addEventListener('click',  () => this.leaveRoom())
    this.overlay.querySelector('#logout-btn').addEventListener('click', () => { logout(); this.destroy(); this.scene.start('Login') })

    const codeInput = this.overlay.querySelector('#code-input')
    codeInput.addEventListener('input', e => { e.target.value = e.target.value.toUpperCase() })
    codeInput.addEventListener('keydown', e => { if (e.key === 'Enter') this.handleJoin() })
  }

  async handleContinue(code) {
    this.setError('')
    this.setLoading('#continue-btn', true, '...')
    try {
      await this.enterRoom(code)
    } catch (err) {
      this.setError(err.message)
      this.setLoading('#continue-btn', false, `↩ Rejoin ${code}`)
    }
  }

  async handleCreate() {
    this.setError('')
    localStorage.removeItem('tp_last_room')  // explicitly starting fresh
    this.setLoading('#create-btn', true, '...')
    try {
      const code = await createRoom()
      await this.enterRoom(code)
    } catch (err) {
      this.setError(err.message)
      this.setLoading('#create-btn', false, 'Start a New Hustle')
    }
  }

  async handleJoin() {
    const code = this.overlay.querySelector('#code-input').value.trim()
    if (code.length < 4) { this.setError('need a 4-letter code'); return }
    this.setError('')
    this.setLoading('#join-btn', true, '...')
    try {
      await joinRoom(code)
      await this.enterRoom(code)
    } catch (err) {
      this.setError(err.message)
      this.setLoading('#join-btn', false, 'Join')
    }
  }

  async enterRoom(code) {
    const { user, token } = this.session
    this.roomCode = code

    // Persist so user can rejoin after closing browser
    localStorage.setItem('tp_last_room', code)

    // Store in registry for all scenes
    this.registry.set('roomCode',  code)
    this.registry.set('userId',    user.id)
    this.registry.set('username',  user.username)

    // Connect to Ably
    await ablyConnect(user.id, user.username, code)

    // Init persistent chat panel
    initChat(user.id)

    // Show room view
    this.overlay.querySelector('#create-btn').style.display = 'none'
    this.overlay.querySelector('#join-btn').style.display   = 'none'
    this.overlay.querySelector('#code-input').style.display = 'none'
    this.overlay.querySelectorAll('.divider').forEach(d => d.style.display = 'none')
    const roomView = this.overlay.querySelector('#room-view')
    roomView.style.display = 'flex'
    this.overlay.querySelector('#room-code-display').textContent = code

    // Subscribe to presence for the lobby player list
    const { presence } = await import('../lib/ably.js')
    presence.on(members => this.updatePresence(members))
  }

  updatePresence(members) {
    const list = this.overlay.querySelector('#presence-list')
    if (!list) return
    const { userId } = this.session.user
    list.innerHTML = members.map(m => {
      const isKevin = m.clientId === 'kevin-bot'
      const isSelf  = m.clientId === userId
      const name    = isKevin ? 'Kevin' : (m.data?.username ?? m.clientId)
      return `<li>
        <span class="presence-dot ${isKevin ? 'kevin' : ''}"></span>
        ${name}${isSelf ? ' <span style="color:var(--muted)">(you)</span>' : ''}
      </li>`
    }).join('')
  }

  startGame() {
    this.destroy()

    // Already picked a hero in this room — skip the picker
    const heroes = this.cache.json.get('heroes')
    const heroId = getHeroPick(this.session.user.id, this.roomCode, heroes)
    if (!heroId) return this.scene.start('Select')

    initGS(this.registry, heroId, heroes)
    this.scene.start('Map', { heroId })
  }

  leaveRoom() {
    clearHeroPick(this.session.user.id, this.roomCode)
    this.roomCode = null
    this.registry.remove('roomCode')
    localStorage.removeItem('tp_last_room')
    location.reload()
  }

  setError(msg) {
    const el = this.overlay.querySelector('#lobby-error')
    if (el) el.textContent = msg
  }

  setLoading(selector, loading, label) {
    const btn = this.overlay.querySelector(selector)
    if (!btn) return
    btn.disabled = loading
    btn.textContent = label
  }

  destroy() { this.overlay?.remove() }
  shutdown() { this.destroy() }
}
