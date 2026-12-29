import posthog from 'posthog-js'

export function initAnalytics() {
  const key = import.meta.env.VITE_POSTHOG_KEY
  if (!key) return
  posthog.init(key, { api_host: 'https://us.i.posthog.com', autocapture: false })
  posthog.register({ app: 'technopacalypse' })
}

export function identifyPlayer(userId, username) {
  posthog.identify(userId, { username })
}

export function track(event, props = {}) {
  posthog.capture(event, props)
}
