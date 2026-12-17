# Durable Objects vs Ably — What We Built vs What We're Using

## Durable Objects in plain language

Imagine a tiny server that lives at one specific address. When player A and player B both connect to room "W4RP", they're both talking to the **exact same tiny server** — not two copies, literally one. That server holds all the WebSocket connections in memory and can shout at all of them at once.

```
Player A ──WebSocket──┐
Player B ──WebSocket──┤──► GameRoom DO "W4RP" ──► broadcasts to all
Player C ──WebSocket──┘         (one instance, one place)
```

Three things make DOs special vs a normal Worker:

### 1. Singleton guarantee
`env.GAME_ROOM.idFromName("W4RP")` always returns the SAME object. Normal Workers spin up thousands of parallel copies — DOs guarantee one copy per name, forever. This is what makes a "room" possible without a database query on every message.

### 2. In-memory state that survives hibernation
When nobody's connected, the DO sleeps (free). When someone connects, it wakes up. `this.state.storage` is a tiny SQLite that persists across sleeps — votes, game state, whatever you put in there survives.

### 3. Alarms
Like `setTimeout` that survives the DO going to sleep. That's how Kevin's heartbeat works:

```js
async alarm() {
  this.broadcast({ type: 'chat:message', text: kevinLine('idle') })
  await this.state.storage.setAlarm(Date.now() + nextKevinDelay())
}
```

No external scheduler needed. The DO wakes itself up.

---

## What our GameRoom DO actually does, step by step

```
1. Worker gets a WebSocket upgrade request for room "W4RP"
2. Worker finds (or creates) the one DO named "W4RP"
3. Worker forwards the request to that DO
4. DO calls state.acceptWebSocket(server) — now the DO owns this socket
5. DO stores { userId, username } on the socket via serializeAttachment()
6. When player sends "chat:send" → DO's webSocketMessage() fires
7. DO loops through state.getWebSockets() and sends to every connected socket
8. When player disconnects → webSocketClose() fires, DO cleans up votes/presence
```

The whole thing is ~120 lines. No external service. You write every piece of the routing logic yourself.

### The core broadcast loop (the thing Ably replaces)

```js
// You write this in a DO
broadcast(data) {
  const msg = JSON.stringify(data)
  for (const ws of this.state.getWebSockets()) {
    try { ws.send(msg) } catch {}
  }
}
```

---

## What Ably is

Ably runs the hub for you. Instead of your code looping through WebSockets, Ably's infrastructure does it across their global network. You publish to a channel, Ably delivers to all subscribers.

```js
// Ably version of the same broadcast
channel.publish('chat:message', { text: 'guys' })
// everyone subscribed gets it — Ably handles the delivery
```

---

## Side-by-side comparison

| Concept | Durable Object | Ably |
|---|---|---|
| Accept a WebSocket | `state.acceptWebSocket(server)` | `channel.subscribe(callback)` |
| Send to all in room | loop `state.getWebSockets()` | `channel.publish(name, data)` |
| Know who's connected | `server.serializeAttachment({ userId })` | `channel.presence` (built-in) |
| Broadcast presence | write it yourself | `presence.subscribe()` built-in |
| Persistent state | `state.storage.get/put` | external DB needed |
| Scheduled work (Kevin) | `state.storage.setAlarm()` | ❌ need a cron elsewhere |
| Room isolation | `idFromName(roomCode)` = one DO | one Ably channel per room |
| Cost | $5/mo (Workers Paid) | free tier (6M msgs/mo) |
| Code you write | ~120 lines | ~40 lines |
| Learning value | High — raw WebSocket lifecycle | Low — abstracted away |

---

## The one real trade-off with Ably

Kevin's bot loop has nowhere to live. In the DO, Kevin's alarm fires inside the same stateful object. With Ably, you need something to run Kevin externally.

**Solution:** Cloudflare Worker with a cron trigger. Free, runs every N minutes, publishes to Ably as Kevin. Kevin's lines and logic stay in `worker/src/kevin.js` — only the runtime changes.

```toml
# wrangler.toml
[triggers]
crons = ["*/2 * * * *"]   # Kevin checks in every 2 minutes
```

```js
// worker/src/kevinCron.js
export default {
  async scheduled(event, env) {
    // publish to Ably channel as Kevin
    await publishAsKevin(env, kevinLine('idle'))
  }
}
```

---

## Migration summary

| File | What changes |
|---|---|
| `worker/src/gameRoom.js` | Delete — Ably replaces it |
| `worker/src/index.js` | Keep auth + room HTTP routes, remove WS upgrade |
| `worker/src/kevin.js` | Keep lines/logic, now called by cron instead of alarm |
| `worker/src/kevinCron.js` | New — cron handler that publishes to Ably |
| `src/lib/socket.js` | Replace raw WebSocket wrapper with Ably SDK |
| `src/lib/ably.js` | New — channel/presence/vote helpers |

---

## Why we're using Ably

Durable Objects require Cloudflare's paid Workers plan ($5/month). That cost only kicks in at production deployment — local dev with `wrangler dev` is free regardless. Ably's free tier (6M messages/month, 200 concurrent connections) covers a small friend group indefinitely at no cost.

The DO code is preserved in `worker/src/gameRoom.js` as a reference. When/if the game grows to need the full control and performance of DOs (or the $5/mo stops mattering), the migration back is straightforward.
