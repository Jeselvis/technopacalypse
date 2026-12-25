const enc = new TextEncoder()

async function pbkdf2(password, salt) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: enc.encode(salt), iterations: 100_000, hash: 'SHA-256' },
    key, 256
  )
  return btoa(String.fromCharCode(...new Uint8Array(bits)))
}

function randomHex(n = 16) {
  return Array.from(crypto.getRandomValues(new Uint8Array(n)), b => b.toString(16).padStart(2, '0')).join('')
}

export async function signJWT(payload, secret) {
  const header = b64url(enc.encode(JSON.stringify({ alg: 'HS256', typ: 'JWT' })))
  const body   = b64url(enc.encode(JSON.stringify({ ...payload, iat: Math.floor(Date.now() / 1000) })))
  const key    = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const sig    = await crypto.subtle.sign('HMAC', key, enc.encode(`${header}.${body}`))
  return `${header}.${body}.${b64url(sig)}`
}

export async function verifyJWT(token, secret) {
  const [header, body, sig] = token.split('.')
  if (!header || !body || !sig) return null
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify'])
  const valid = await crypto.subtle.verify('HMAC', key, b64decode(sig), enc.encode(`${header}.${body}`))
  if (!valid) return null
  return JSON.parse(atob(body.replace(/-/g, '+').replace(/_/g, '/')))
}

function b64url(buf) {
  return btoa(String.fromCharCode(...new Uint8Array(buf instanceof ArrayBuffer ? buf : buf.buffer)))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '')
}

function b64decode(str) {
  return Uint8Array.from(atob(str.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0))
}

export async function handleAuth(request, env) {
  const url = new URL(request.url)
  const { username, password } = await request.json()

  if (!username?.trim() || !password) return json({ error: 'Missing fields' }, 400)

  if (url.pathname === '/api/auth/register') {
    const existing = await env.DB.prepare('SELECT id FROM users WHERE username = ?').bind(username).first()
    if (existing) return json({ error: 'Username taken', code: 'USERNAME_TAKEN' }, 409)
    const id = randomHex()
    const salt = randomHex()
    const pass_hash = await pbkdf2(password, salt)
    await env.DB.prepare('INSERT INTO users (id, username, pass_hash, salt) VALUES (?, ?, ?, ?)')
      .bind(id, username, pass_hash, salt).run()
    const token = await signJWT({ sub: id, username }, env.JWT_SECRET)
    return json({ token, username, id })
  }

  if (url.pathname === '/api/auth/login') {
    const user = await env.DB.prepare('SELECT * FROM users WHERE username = ?').bind(username).first()
    if (!user || user.id === 'kevin-bot') return json({ error: 'Invalid credentials' }, 401)
    const hash = await pbkdf2(password, user.salt)
    if (hash !== user.pass_hash) return json({ error: 'Invalid credentials' }, 401)
    const token = await signJWT({ sub: user.id, username: user.username }, env.JWT_SECRET)
    return json({ token, username: user.username, id: user.id })
  }

  return json({ error: 'Not found' }, 404)
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' }
  })
}
