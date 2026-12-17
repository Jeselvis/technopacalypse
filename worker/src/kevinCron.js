import { KEVIN_ID, KEVIN_NAME, kevinLine } from './kevin.js'

// Runs every 2 minutes via cron trigger.
// First time Kevin sees players in a room → greeting (always fires, rejoin lines).
// After that → random idle chatter (40% chance per tick).
export async function runKevinCron(env) {
  const rooms = await env.DB.prepare('SELECT code, kevin_greeted FROM rooms').all()

  for (const { code, kevin_greeted } of rooms.results) {
    const channelName = `room:${code}`

    const members     = await ablyPresence(channelName, env.ABLY_KEY)
    const realMembers = members.filter(m => m.clientId !== KEVIN_ID)
    if (realMembers.length === 0) continue

    if (!kevin_greeted) {
      // First arrival — Kevin shows up with a random delay feel by rolling a
      // wider window: 50% chance per tick until he greets, so he arrives
      // somewhere between 0 and ~6 minutes after the room fills.
      if (Math.random() > 0.5) continue

      await ablyPublish(channelName, 'chat:message', {
        userId: KEVIN_ID, username: KEVIN_NAME,
        text: kevinLine('rejoin'), ts: Date.now()
      }, env.ABLY_KEY)

      await env.DB.prepare('UPDATE rooms SET kevin_greeted = 1 WHERE code = ?')
        .bind(code).run()

    } else {
      // Already greeted — normal idle chatter, lower frequency
      if (Math.random() > 0.35) continue

      await ablyPublish(channelName, 'chat:message', {
        userId: KEVIN_ID, username: KEVIN_NAME,
        text: kevinLine('idle'), ts: Date.now()
      }, env.ABLY_KEY)
    }
  }
}

async function ablyPresence(channel, key) {
  const res = await fetch(
    `https://rest.ably.io/channels/${encodeURIComponent(channel)}/presence`,
    { headers: { Authorization: 'Basic ' + btoa(key) } }
  )
  if (!res.ok) return []
  return res.json()
}

export async function ablyPublish(channel, name, data, key) {
  await fetch(
    `https://rest.ably.io/channels/${encodeURIComponent(channel)}/messages`,
    {
      method: 'POST',
      headers: { Authorization: 'Basic ' + btoa(key), 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, data })
    }
  )
}
