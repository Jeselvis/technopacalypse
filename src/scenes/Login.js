import Phaser from 'phaser'
import { login, register, getSession } from '../lib/api.js'
import { identifyPlayer, track } from '../lib/analytics.js'

export default class Login extends Phaser.Scene {
  constructor() { super('Login') }

  create() {
    // Already logged in — skip straight to lobby
    if (getSession()) return this.scene.start('Lobby')

    this.overlay = document.createElement('div')
    this.overlay.className = 'ui-overlay'
    this.overlay.innerHTML = `
      <div class="ui-panel">
        <h1>TECHPOCALYPSE</h1>
        <p class="subtitle">doing a game</p>

        <div class="tabs">
          <button class="tab active" data-tab="login">I have a game</button>
          <button class="tab"        data-tab="register">New game</button>
        </div>

        <div id="tab-login">
          <div style="display:flex;flex-direction:column;gap:12px">
            <input id="login-user" placeholder="username" autocomplete="username" />
            <input id="login-pass" type="password" placeholder="password" autocomplete="current-password" />
            <button class="btn" id="login-btn">let me in</button>
          </div>
        </div>

        <div id="tab-register" style="display:none">
          <div style="display:flex;flex-direction:column;gap:12px">
            <input id="reg-user" placeholder="username" autocomplete="username" />
            <input id="reg-pass" type="password" placeholder="create a password" autocomplete="new-password" />
            <button class="btn" id="reg-btn">I'm in</button>
          </div>
        </div>

        <p class="error-msg" id="auth-error"></p>
      </div>
    `
    document.body.appendChild(this.overlay)

    // Tab switching
    this.overlay.querySelectorAll('.tab').forEach(tab => {
      tab.addEventListener('click', () => {
        this.overlay.querySelectorAll('.tab').forEach(t => t.classList.remove('active'))
        tab.classList.add('active')
        const which = tab.dataset.tab
        this.overlay.querySelector('#tab-login').style.display    = which === 'login'    ? '' : 'none'
        this.overlay.querySelector('#tab-register').style.display = which === 'register' ? '' : 'none'
        this.overlay.querySelector('#auth-error').textContent = ''
      })
    })

    this.overlay.querySelector('#login-btn').addEventListener('click', () => this.submit('login'))
    this.overlay.querySelector('#reg-btn').addEventListener('click',   () => this.submit('register'))

    // Enter key submits
    this.overlay.addEventListener('keydown', e => {
      if (e.key !== 'Enter') return
      const activeTab = this.overlay.querySelector('.tab.active').dataset.tab
      this.submit(activeTab)
    })
  }

  async submit(mode) {
    const errorEl = this.overlay.querySelector('#auth-error')
    errorEl.textContent = ''

    const user = this.overlay.querySelector(mode === 'login' ? '#login-user' : '#reg-user').value.trim()
    const pass = this.overlay.querySelector(mode === 'login' ? '#login-pass' : '#reg-pass').value
    if (!user || !pass) { errorEl.textContent = 'fill it in.'; return }

    const btn = this.overlay.querySelector(mode === 'login' ? '#login-btn' : '#reg-btn')
    btn.disabled = true
    btn.textContent = '...'

    try {
      if (mode === 'login')    await login(user, pass)
      if (mode === 'register') await register(user, pass)
      const s = getSession()
      if (s) {
        identifyPlayer(s.user.id, s.user.username)
        track('auth', { mode })
      }
      this.destroy()
      this.scene.start('Lobby')
    } catch (err) {
      if (err.code === 'USERNAME_TAKEN') {
        errorEl.textContent = `"${user}" already exists. Try logging in instead.`
        this.switchTab('login')
        this.overlay.querySelector('#login-user').value = user
      } else {
        errorEl.textContent = err.message
      }
      btn.disabled = false
      btn.textContent = mode === 'login' ? 'let me in' : "I'm in"
    }
  }

  destroy() {
    this.overlay?.remove()
  }

  shutdown() { this.destroy() }
}
