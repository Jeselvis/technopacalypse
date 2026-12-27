import { KEVIN_ID, KEVIN_NAME, kevinLine } from './kevin.js'
import { ablyPublish } from './kevinCron.js'

const MODEL       = '@cf/google/gemma-4-26b-a4b-it'
const AI_TIMEOUT  = 15_000
const MAX_TEXT    = 200   // same cap as the chat input

// Rooms where Kevin is already typing. Per-isolate, so best effort, but enough
// to stop three "KEVIN" messages in a row getting three replies.
const typing = new Set()

const SYSTEM_PROMPT = `You are Kevin. You are playing an RPG with a group of people online. You are earnest, slightly clueless, and unlucky. You try hard but tend to miss the point. You don't realize you're the least important person here.

Rules:
- Respond in 1-2 short sentences only. Never longer.
- Respond naturally to what was just said to you.
- You are NOT a bot. You are Kevin. Never say you are an AI.
- Write in lowercase. Minimal punctuation. Like someone texting casually.
- Occasionally mention something mundane — your dog, your landlord, something you forgot to do.`

// Someone said Kevin's name. Chat goes browser → Ably without touching the
// Worker, so the sender's client pings POST /api/kevin/mention to get us here.
export async function replyAsKevin(env, roomCode, username, text) {
  if (typing.has(roomCode)) return
  typing.add(roomCode)
  try {
    await new Promise(r => setTimeout(r, 1200 + Math.random() * 2000))
    const reply = await generateReply(env, roomCode, username, text)
    await ablyPublish(`room:${roomCode}`, 'chat:message', {
      userId: KEVIN_ID, username: KEVIN_NAME,
      text: reply ?? kevinLine('mention'), ts: Date.now()
    }, env.ABLY_KEY)
  } finally {
    typing.delete(roomCode)
  }
}

// Returns null when the AI fails, so the caller can use a canned line.
async function generateReply(env, roomCode, username, text) {
  let timer
  try {
    const history = await recentChat(roomCode, env.ABLY_KEY)
    // History can lag the message that triggered us — make sure it's in there
    const seen = history.some(m => m.userId !== KEVIN_ID && m.text.slice(0, MAX_TEXT) === text)
    if (!seen) history.push({ username, text })

    const result = await Promise.race([
      env.AI.run(MODEL, {
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          ...history.slice(-8).map(m => m.userId === KEVIN_ID
            ? { role: 'assistant', content: m.text }
            : { role: 'user', content: `[${m.username}]: ${m.text}` }),
        ],
        max_completion_tokens: 200,
        chat_template_kwargs: { enable_thinking: false },
      }),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('AI timed out')), AI_TIMEOUT)
      }),
    ])
    const reply = (result?.choices?.[0]?.message?.content ?? result?.response)?.trim()
    if (!reply) throw new Error('AI returned no text')
    return reply
  } catch (err) {
    console.error('Kevin AI reply failed, using a canned line:', err)
    return null
  } finally {
    clearTimeout(timer)
  }
}

// Last few chat messages, oldest first. Empty if Ably history is unavailable.
async function recentChat(roomCode, key) {
  const res = await fetch(
    `https://rest.ably.io/channels/${encodeURIComponent(`room:${roomCode}`)}/messages?limit=30&direction=backwards`,
    { headers: { Authorization: 'Basic ' + btoa(key), Accept: 'application/json' } }
  )
  if (!res.ok) return []
  return (await res.json())
    .filter(m => m.name === 'chat:message')
    .map(m => typeof m.data === 'string' ? JSON.parse(m.data) : m.data)
    .filter(m => typeof m?.text === 'string' && !m.text.startsWith('/gang:'))
    .slice(0, 8)
    .reverse()
}
