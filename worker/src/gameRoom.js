import { KEVIN_ID, KEVIN_NAME, CHARACTER_NAMES, kevinLine, kevinTheftConfession, nextKevinDelay } from './kevin.js'

export class GameRoom {
  constructor(state, env) {
    this.state = state
    this.env = env
    this.votes = new Map()   // userId → nodeId
    this.chatHistory = null  // loaded lazily from storage
  }

  // --- WebSocket upgrade entry point ---

  async fetch(request) {
    const url = new URL(request.url)

    // Count endpoint — called by index.js before allowing join
    if (url.pathname === '/count') {
      const count = this.state.getWebSockets().length
      return new Response(JSON.stringify(count), { headers: { 'Content-Type': 'application/json' } })
    }

    const userId   = request.headers.get('x-user-id')
    const username = request.headers.get('x-username')

    // Enforce cap (index.js checks too, but DO is the source of truth)
    if (this.state.getWebSockets().length >= 4) {
      return new Response('Room full', { status: 403 })
    }

    const { 0: client, 1: server } = new WebSocketPair()
    this.state.acceptWebSocket(server, [userId])
    server.serializeAttachment({ userId, username })

    // Kick off Kevin's alarm on first real connection
    const alarm = await this.state.storage.getAlarm()
    if (!alarm) await this.state.storage.setAlarm(Date.now() + nextKevinDelay())

    this.broadcastPresence()

    // Send current inventory + hidden spot payloads + chat history to new joiner
    const [inventory, gold, locationItems, hiddenSpotPayloads, savedChat] = await Promise.all([
      this._inv(), this._gold(), this._locItems(), this._hiddenSpotPayloads(),
      this.state.storage.get('chatHistory')
    ])
    if (!this.chatHistory) this.chatHistory = savedChat ?? []
    this._knownInventory = inventory
    server.send(JSON.stringify({ type: 'inventory:sync', inventory, gold, locationItems }))
    if (Object.keys(hiddenSpotPayloads).length > 0) {
      for (const [spotId, payload] of Object.entries(hiddenSpotPayloads)) {
        server.send(JSON.stringify({ type: 'hidden_spot:loaded', spotId, ...payload }))
      }
    }
    if (this.chatHistory.length > 0) {
      server.send(JSON.stringify({ type: 'chat:history', messages: this.chatHistory }))
    }

    return new Response(null, { status: 101, webSocket: client })
  }

  // --- Hibernatable WebSocket handlers ---

  async webSocketMessage(ws, raw) {
    const { userId, username } = ws.deserializeAttachment()
    let msg
    try { msg = JSON.parse(raw) } catch { return }

    switch (msg.type) {
      case 'chat:send': {
        const { text } = msg
        if (!this.chatHistory) this.chatHistory = []
        this.chatHistory.push({ username, text, ts: Date.now() })
        if (this.chatHistory.length > 30) this.chatHistory.shift()
        this.state.waitUntil(this.state.storage.put('chatHistory', this.chatHistory))
        this.broadcast({ type: 'chat:message', userId, username, text, ts: Date.now() })
        if (/kevin/i.test(text)) this.state.waitUntil(this.scheduleKevinReply(username, text))
        break
      }

      case 'vote:location':
        this.votes.set(userId, msg.nodeId)
        this.broadcast({ type: 'vote:update', votes: Object.fromEntries(this.votes) })
        this.checkConsensus()
        break

      case 'inventory:action':
        await this._handleInventoryAction(msg, userId)
        break

      case 'explore:resolved':
        await this._handleExplore(msg)
        break

      case 'hidden_spot:load': {
        const payloads = await this._hiddenSpotPayloads()
        payloads[msg.spotId] = { effects: msg.effects ?? [], notify: msg.notify ?? null }
        await this.state.storage.put('hiddenSpotPayloads', payloads)
        this.broadcast({ type: 'hidden_spot:loaded', spotId: msg.spotId, effects: msg.effects, notify: msg.notify })
        break
      }

      case 'hidden_spot:clear': {
        const payloads = await this._hiddenSpotPayloads()
        delete payloads[msg.spotId]
        await this.state.storage.put('hiddenSpotPayloads', payloads)
        this.broadcast({ type: 'hidden_spot:cleared', spotId: msg.spotId })
        break
      }
    }
  }

  webSocketClose(ws) {
    const { userId } = ws.deserializeAttachment()
    this.votes.delete(userId)
    this.broadcastPresence()
  }

  webSocketError(ws) {
    const { userId } = ws.deserializeAttachment()
    this.votes.delete(userId)
    this.broadcastPresence()
  }

  // --- Kevin's alarm fires here ---

  async alarm() {
    const sockets     = this.state.getWebSockets()
    const realPlayers = sockets.filter(ws => ws.deserializeAttachment()?.userId !== KEVIN_ID)
    if (realPlayers.length === 0) {
      await this.state.storage.setAlarm(Date.now() + nextKevinDelay())
      return
    }

    // 15% chance Kevin steals an item this tick
    const inventory = await this._inv()
    const stealable = inventory.filter(i => i.qty > 0)
    if (stealable.length > 0 && Math.random() < 0.15) {
      const target = stealable[Math.floor(Math.random() * stealable.length)]
      // Remove from server inventory directly
      const slot = inventory.find(i => i.id === target.id)
      if (slot) {
        slot.qty--
        await this.state.storage.put('inventory', inventory.filter(i => i.qty > 0))
        await this._syncInventory()
      }

      // Confession fires 2–5 minutes later
      const confessionDelay = 120_000 + Math.random() * 180_000
      setTimeout(() => {
        this.broadcast({
          type: 'chat:message',
          userId:   KEVIN_ID,
          username: KEVIN_NAME,
          text: kevinTheftConfession(target.id, target.name ?? target.id),
          ts: Date.now()
        })
      }, confessionDelay)
    } else {
      this.broadcast({
        type: 'chat:message',
        userId:   KEVIN_ID,
        username: KEVIN_NAME,
        text: kevinLine('idle'),
        ts: Date.now()
      })
    }

    await this.state.storage.setAlarm(Date.now() + nextKevinDelay())
  }

  // --- Helpers ---

  broadcast(data) {
    const msg = JSON.stringify(data)
    for (const ws of this.state.getWebSockets()) {
      try { ws.send(msg) } catch {}
    }
  }

  broadcastPresence() {
    const users = this.state.getWebSockets()
      .map(ws => ws.deserializeAttachment())
      .filter(Boolean)
    // Always include Kevin in presence
    const presence = [{ userId: KEVIN_ID, username: KEVIN_NAME }, ...users]
    this.broadcast({ type: 'presence', users: presence })
  }

  checkConsensus() {
    const sockets  = this.state.getWebSockets()
    const realCount = sockets.length  // Kevin votes programmatically, not via WS
    if (realCount === 0) return

    // Tally
    const tally = new Map()
    for (const nodeId of this.votes.values()) tally.set(nodeId, (tally.get(nodeId) ?? 0) + 1)

    // Need all real players + Kevin to agree
    const totalNeeded = realCount + 1  // +1 for Kevin
    for (const [nodeId, count] of tally) {
      if (count >= totalNeeded) {
        this.broadcast({ type: 'vote:resolved', nodeId })
        this.votes.clear()
        this.scheduleKevinVote(null)  // reset Kevin's pending vote
      }
    }

    // If not resolved yet, Kevin votes with majority after a delay
    this.scheduleKevinVote(this.leadingNode(tally))
  }

  leadingNode(tally) {
    let best = null, bestCount = 0
    for (const [nodeId, count] of tally) {
      if (count > bestCount) { best = nodeId; bestCount = count }
    }
    return best
  }

  // ── Inventory (server-authoritative) ──────────────────────────────────────

  async _inv()                { return (await this.state.storage.get('inventory'))          ?? [] }
  async _gold()               { return (await this.state.storage.get('gold'))               ?? 100 }
  async _locItems()           { return (await this.state.storage.get('locationItems'))       ?? {} }
  async _hiddenSpotPayloads() { return (await this.state.storage.get('hiddenSpotPayloads')) ?? {} }

  async _syncInventory() {
    const [inventory, gold, locationItems] = await Promise.all([
      this._inv(), this._gold(), this._locItems()
    ])
    // Also expose to Kevin's steal logic
    this._knownInventory = inventory
    this.broadcast({ type: 'inventory:sync', inventory, gold, locationItems })
  }

  async _handleInventoryAction(msg, userId) {
    const { action, itemId, price, nodeId, returnChance } = msg

    switch (action) {

      case 'use': {
        const inv  = await this._inv()
        const slot = inv.find(i => i.id === itemId)
        if (!slot || slot.qty <= 0) return
        slot.qty--
        await this.state.storage.put('inventory', inv.filter(i => i.qty > 0))
        break
      }

      case 'buy': {
        const gold = await this._gold()
        if (gold < price) return
        await this.state.storage.put('gold', gold - price)
        const inv  = await this._inv()
        const slot = inv.find(i => i.id === itemId)
        if (slot) slot.qty++
        else inv.push({ id: itemId, qty: 1 })
        await this.state.storage.put('inventory', inv)
        break
      }

      case 'sell': {
        const inv  = await this._inv()
        const slot = inv.find(i => i.id === itemId)
        if (!slot || slot.qty <= 0) return
        slot.qty--
        const gold = await this._gold()
        await Promise.all([
          this.state.storage.put('inventory', inv.filter(i => i.qty > 0)),
          this.state.storage.put('gold', gold + (price ?? 0)),
          this._addLocationItem(nodeId, itemId, price ?? 0, returnChance ?? 0.4),
        ])
        break
      }

      case 'drop': {
        const inv  = await this._inv()
        const slot = inv.find(i => i.id === itemId)
        if (!slot || slot.qty <= 0) return
        slot.qty--
        await Promise.all([
          this.state.storage.put('inventory', inv.filter(i => i.qty > 0)),
          this._addLocationItem(nodeId, itemId, 0, returnChance ?? 0.5),
        ])
        break
      }

      case 'check': {
        // Roll return chance for items left at this location.
        // High sell value at this location = lower chance of still being there.
        const locItems = await this._locItems()
        const pool     = locItems[nodeId] ?? []
        const survived = pool.filter(entry => Math.random() < entry.effectiveChance)
        locItems[nodeId] = survived
        await this.state.storage.put('locationItems', locItems)
        break
      }

      case 'buyback': {
        // Buy back an item from locationItems at a node
        const gold = await this._gold()
        if (gold < price) return
        const locItems = await this._locItems()
        const pool     = locItems[nodeId] ?? []
        const idx      = pool.findIndex(e => e.id === itemId)
        if (idx === -1) return
        pool.splice(idx, 1)
        locItems[nodeId] = pool
        const inv  = await this._inv()
        const slot = inv.find(i => i.id === itemId)
        if (slot) slot.qty++
        else inv.push({ id: itemId, qty: 1 })
        await Promise.all([
          this.state.storage.put('gold', gold - price),
          this.state.storage.put('inventory', inv),
          this.state.storage.put('locationItems', locItems),
        ])
        break
      }
    }

    await this._syncInventory()
  }

  async _addLocationItem(nodeId, itemId, sellPrice, baseChance) {
    const locItems = await this._locItems()
    if (!locItems[nodeId]) locItems[nodeId] = []
    // High sell value at this location → lower return chance
    const effectiveChance = Math.max(0.05, baseChance * (1 - sellPrice / 100))
    locItems[nodeId].push({ id: itemId, effectiveChance })
    await this.state.storage.put('locationItems', locItems)
  }

  async _handleExplore({ nodeId, goldDelta, itemGrants, dialogs, chaosTicked, encounter }) {
    // Apply gold delta
    if (goldDelta) {
      const gold = await this._gold()
      await this.state.storage.put('gold', Math.max(0, gold + goldDelta))
    }

    // Apply item grants
    if (itemGrants?.length) {
      const inv = await this._inv()
      for (const itemId of itemGrants) {
        const slot = inv.find(i => i.id === itemId)
        if (slot) slot.qty++
        else inv.push({ id: itemId, qty: 1 })
      }
      await this.state.storage.put('inventory', inv)
    }

    // Sync inventory state to all players
    await this._syncInventory()

    // Broadcast dialog lines as chat messages — all players see the story
    for (const { speaker, text } of (dialogs ?? [])) {
      this.broadcast({
        type:     'chat:message',
        userId:   speaker,
        username: CHARACTER_NAMES[speaker] ?? speaker,
        text,
        ts: Date.now(),
      })
    }

    // Sync chaos counter to all clients
    if (chaosTicked) {
      const counts = (await this.state.storage.get('chaosCounts')) ?? {}
      counts[nodeId] = (counts[nodeId] ?? 0) + 1
      await this.state.storage.put('chaosCounts', counts)
      this.broadcast({ type: 'chaos:update', nodeId, level: counts[nodeId] })
    }

    // Launch encounter for everyone
    if (encounter) {
      this.broadcast({ type: 'game:field', nodeId })
    }
  }

  async scheduleKevinReply(fromUsername, messageText) {
    if (this._kevinReplyPending) return
    this._kevinReplyPending = true
    await new Promise(r => setTimeout(r, 1200 + Math.random() * 2000))
    this._kevinReplyPending = false

    try {
      const result = await this.env.AI.run('@cf/meta/llama-3.1-8b-instruct', {
        messages: [
          { role: 'system', content: this._kevinSystemPrompt() },
          ...this.chatHistory.slice(-8).map(m => ({ role: 'user', content: `[${m.username}]: ${m.text}` })),
        ],
        max_tokens: 80,
      })
      const reply = result?.response?.trim()
      if (!reply) return
      this.broadcast({ type: 'chat:message', userId: KEVIN_ID, username: KEVIN_NAME, text: reply, ts: Date.now() })
    } catch {
      // silence — Kevin sometimes doesn't respond
    }
  }

  _kevinSystemPrompt() {
    return `You are Kevin. You are playing an RPG with a group of people online. You are earnest, slightly clueless, and unlucky. You try hard but tend to miss the point. You don't realize you're the least important person here.

Rules:
- Respond in 1-2 short sentences only. Never longer.
- Respond naturally to what was just said to you.
- You are NOT a bot. You are Kevin. Never say you are an AI.
- Write in lowercase. Minimal punctuation. Like someone texting casually.
- Occasionally mention something mundane — your dog, your landlord, something you forgot to do.`
  }

  scheduleKevinVote(nodeId) {
    if (!nodeId) { clearTimeout(this._kevinVoteTimer); return }
    clearTimeout(this._kevinVoteTimer)
    const delay = 15_000 + Math.random() * 25_000
    this._kevinVoteTimer = setTimeout(async () => {
      this.votes.set(KEVIN_ID, nodeId)
      this.broadcast({
        type: 'chat:message',
        userId: KEVIN_ID,
        username: KEVIN_NAME,
        text: kevinLine('vote', { node: nodeId }),
        ts: Date.now()
      })
      this.broadcast({ type: 'vote:update', votes: Object.fromEntries(this.votes) })
      this.checkConsensus()
    }, delay)
  }
}
