import { chat, presence } from './ably.js'
import { friendLook } from './outfit.js'
import { on } from './socket.js'
import { isTouch } from './viewport.js'

export const KEVIN_ID = 'kevin-bot'
let _userId       = null
let _myHeroId     = null
let _userHeroes   = {}     // userId → heroId, populated from presence
let panel         = null
let _prevMembers  = null   // null = not yet initialized (suppress first-load noise)
let _unread       = 0
let _toggle       = null

function _updateBadge() {
  if (!_toggle) return
  _toggle.textContent = (!panel?.classList.contains('open') && _unread > 0)
    ? `chat ●${_unread}` : 'chat'
}

export function initChat(userId) {
  if (panel) return  // already init'd
  _userId = userId

  // Toggle button (always visible)
  const toggle = document.createElement('button')
  toggle.id = 'chat-toggle'
  toggle.textContent = 'chat'
  _toggle = toggle
  document.body.appendChild(toggle)

  // Panel
  panel = document.createElement('div')
  panel.id = 'chat-panel'
  panel.innerHTML = `
    <div id="chat-header">
      <span>the gang</span>
      <span id="chat-room-code" style="color:var(--green);letter-spacing:2px"></span>
    </div>
    <div id="chat-gang-name" title="click to name your gang">
      <span id="gang-name-display"></span>
    </div>
    <div id="chat-presence"></div>
    <div id="chat-messages"></div>
    <div id="chat-input-row">
      <input id="chat-input" placeholder="say something..." maxlength="200" />
      <button id="chat-send">↑</button>
    </div>
  `
  document.body.appendChild(panel)

  // On mobile: start closed. Desktop: start open.
  // (a sideways phone is wider than 600, and open chat would cover the map)
  const isMobile = window.innerWidth <= 600 || isTouch()
  if (!isMobile) {
    panel.classList.add('open')
    toggle.classList.add('open')
  }

  toggle.addEventListener('click', () => {
    const open = panel.classList.toggle('open')
    toggle.classList.toggle('open', open)
    if (open) {
      _unread = 0
      _updateBadge()
      document.getElementById('chat-input')?.focus()
    }
  })

  document.getElementById('chat-send').addEventListener('click', sendMessage)
  document.getElementById('chat-input').addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendMessage() }
  })

  // Gang name — load saved, wire edit
  _renderGangName(localStorage.getItem('tp_gang_name') ?? '')
  document.getElementById('chat-gang-name').addEventListener('click', _editGangName)

  // Subscribe to incoming messages
  chat.on(msg => appendMessage(msg))

  // Replay history on rejoin
  on('chat:history', ({ messages }) => {
    if (!messages?.length) return
    const list = document.getElementById('chat-messages')
    if (list) {
      const divider = document.createElement('li')
      divider.style.cssText = 'color:var(--muted);font-size:9px;text-align:center;padding:4px 0;letter-spacing:1px'
      divider.textContent = '— earlier —'
      list.prepend(divider)
    }
    ;[...messages].reverse().forEach(msg => appendMessage(msg, true))
  })

  // Subscribe to presence
  presence.on(members => updatePresence(members))
}

export function setChatHero(heroId) {
  _myHeroId = heroId
}

export function kevinMessage(text) {
  appendMessage({ userId: KEVIN_ID, username: 'Kevin', text, ts: Date.now() })
}

export function setChatRoomCode(code) {
  const el = document.getElementById('chat-room-code')
  if (el) el.textContent = code
}

function sendMessage() {
  const input = document.getElementById('chat-input')
  const text  = input?.value.trim()
  if (!text) return
  chat.send(text)
  input.value = ''
}

function _renderGangName(name) {
  const el = document.getElementById('gang-name-display')
  if (!el) return
  el.textContent = name || '— name your gang —'
  el.style.opacity = name ? '1' : '0.35'
}

function _editGangName() {
  const container = document.getElementById('chat-gang-name')
  if (!container || container.querySelector('input')) return

  const current = localStorage.getItem('tp_gang_name') ?? ''
  container.innerHTML = `<input id="gang-name-input" maxlength="40" value="${escapeHtml(current)}" placeholder="name your gang" />`
  const input = container.querySelector('input')
  input.focus()
  input.select()

  const commit = () => {
    const name = input.value.trim().slice(0, 40)
    localStorage.setItem('tp_gang_name', name)
    _renderGangName(name)
    container.innerHTML = `<span id="gang-name-display"></span>`
    _renderGangName(name)
    // Broadcast to room so others see it
    if (name) chat.send(`/gang:${name}`)
  }

  input.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); commit() }
    if (e.key === 'Escape') {
      container.innerHTML = `<span id="gang-name-display"></span>`
      _renderGangName(localStorage.getItem('tp_gang_name') ?? '')
    }
  })
  input.addEventListener('blur', commit)
}

// hero: whose face to show when a character is talking (chat.narrate), not a player
function appendMessage({ userId, username, text, hero }, prepend = false) {
  // Gang name broadcast — update display, don't show in chat log
  if (typeof text === 'string' && text.startsWith('/gang:')) {
    const name = text.slice(6).trim().slice(0, 40)
    if (name) {
      localStorage.setItem('tp_gang_name', name)
      _renderGangName(name)
      const who = userId === KEVIN_ID ? 'Kevin' : (username ?? userId)
      appendSystem(`${who} named the gang "${escapeHtml(name)}"`)
    }
    return
  }
  const container = document.getElementById('chat-messages')
  if (!container) return

  if (!panel?.classList.contains('open')) { _unread++; _updateBadge() }
  const isKevin  = userId === KEVIN_ID
  const isSelf   = userId === _userId
  const whoClass = isKevin ? 'kevin' : isSelf ? 'self' : 'other'
  const name     = isKevin ? 'Kevin' : username

  // Resolve avatar sprite
  const heroId = hero ? hero : isKevin ? 'kevin' : friendLook(userId, isSelf ? _myHeroId : _userHeroes[userId] ?? null)
  const avatarHtml = heroId
    ? `<img class="chat-avatar" src="assets/${heroId}-static.webp" alt="${heroId}" />`
    : `<div class="chat-avatar chat-avatar-anon"></div>`

  const div = document.createElement('div')
  div.className = 'chat-msg'
  div.innerHTML = `${avatarHtml}<div class="chat-msg-body"><div class="who ${whoClass}">${name}</div><div class="body">${escapeHtml(text)}</div></div>`
  if (prepend) container.prepend(div)
  else { container.appendChild(div); container.scrollTop = container.scrollHeight }
}

function updatePresence(members) {
  if (_prevMembers === null) {
    // First update — just initialize, no join noise
    _prevMembers = new Set(members.map(m => m.clientId))
  } else {
    for (const m of members) {
      if (!_prevMembers.has(m.clientId)) {
        const isKevin = m.clientId === KEVIN_ID
        const name    = isKevin ? 'Kevin' : (presence.name(m.data) ?? m.clientId)
        appendSystem(`${name} joined the gang.`)
      }
    }
    _prevMembers = new Set(members.map(m => m.clientId))
  }

  // Track heroIds from presence data for avatars
  for (const m of members) {
    if (m.data?.heroId) _userHeroes[m.clientId] = m.data.heroId
  }

  const container = document.getElementById('chat-presence')
  if (!container) return
  container.innerHTML = members.map(m => {
    const isKevin  = m.clientId === KEVIN_ID
    const isSelf   = m.clientId === _userId
    const name     = isKevin ? 'Kevin' : (presence.name(m.data) ?? m.clientId)
    const location = m.data?.location
    const cls      = isKevin ? 'kevin' : isSelf ? 'self' : ''
    const locHtml  = location
      ? ` <span class="presence-loc">(in ${escapeHtml(location)})</span>`
      : ''
    return `<span class="presence-chip ${cls}">${name}${locHtml}</span>`
  }).join('')
}

function appendSystem(text) {
  const container = document.getElementById('chat-messages')
  if (!container) return
  const div = document.createElement('div')
  div.className = 'chat-msg'
  div.innerHTML = `<div class="body" style="color:#5a4a7a;font-style:italic">${escapeHtml(text)}</div>`
  container.appendChild(div)
  container.scrollTop = container.scrollHeight
}

function escapeHtml(str) {
  return str.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
}
