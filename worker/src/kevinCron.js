import { ablyPresence, ablyPublish } from './ably.js'
import { KEVIN_ID, KEVIN_NAME, kevinLine } from './kevin.js'

// Runs every 2 minutes via cron trigger.
// First time Kevin sees players in a room → greeting (always fires, rejoin lines).
// After that → random idle chatter (40% chance per tick).
export async function runKevinCron(env) {
  const rooms = await env.DB.prepare('SELECT code, kevin_greeted FROM rooms').all()

  for (const room of rooms.results) {
    try {
      await visitRoom(room, env)
    } catch (err) {
      console.error(`Kevin couldn't visit room ${room.code}:`, err)   // carry on to the next room
    }
  }
}

async function visitRoom({ code, kevin_greeted }, env) {
  const channelName = `room:${code}`

  const members     = await ablyPresence(channelName, env.ABLY_KEY)
  const realMembers = members.filter(m => m.clientId !== KEVIN_ID)
  if (realMembers.length === 0) return

  if (!kevin_greeted) {
    // First arrival — Kevin shows up with a random delay feel by rolling a
    // wider window: 50% chance per tick until he greets, so he arrives
    // somewhere between 0 and ~6 minutes after the room fills.
    if (Math.random() > 0.5) return

    await ablyPublish(channelName, 'chat:message', {
      userId: KEVIN_ID, username: KEVIN_NAME,
      text: kevinLine('rejoin'), ts: Date.now()
    }, env.ABLY_KEY)

    await env.DB.prepare('UPDATE rooms SET kevin_greeted = 1 WHERE code = ?')
      .bind(code).run()

  } else {
    // Already greeted — normal idle chatter, lower frequency
    if (Math.random() > 0.35) return

    await ablyPublish(channelName, 'chat:message', {
      userId: KEVIN_ID, username: KEVIN_NAME,
      text: kevinLine('idle'), ts: Date.now()
    }, env.ABLY_KEY)
  }
}
