// Ably REST calls from the Worker. Always go through here: Ably refuses a request
// made with an API key unless it says it's a server (clientType=server).
const HOST = 'https://main.realtime.ably.net'

async function ablyRequest(channel, resource, key, { params = {}, ...init } = {}) {
  const query = new URLSearchParams({ ...params, clientType: 'server' })
  const res = await fetch(`${HOST}/channels/${encodeURIComponent(channel)}/${resource}?${query}`, {
    ...init,
    headers: { Authorization: 'Basic ' + btoa(key), Accept: 'application/json', ...init.headers }
  })
  if (!res.ok) {
    const detail = (await res.text().catch(() => '')).slice(0, 300)
    throw new Error(`Ably ${init.method ?? 'GET'} ${resource} failed (${res.status}): ${detail}`)
  }
  return res.json()
}

export function ablyPublish(channel, name, data, key) {
  return ablyRequest(channel, 'messages', key, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, data })
  })
}

export function ablyPresence(channel, key) {
  return ablyRequest(channel, 'presence', key)
}

// Newest first
export function ablyHistory(channel, key, limit) {
  return ablyRequest(channel, 'messages', key, { params: { limit, direction: 'backwards' } })
}
