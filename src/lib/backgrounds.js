// A location's background can change once something has happened there. List the other
// versions as `looks` on the node in map.json:
//
//   "looks": [{ "when": { "happened": "mall_fire" }, "bg": "bg_mall_burnt" }]
//
// `when` takes the same conditions as events. The first match wins, and with none it's the
// usual bg_<location>. Conditions read what's saved for the room, so everybody sees the same.
import { matchConditions } from '../systems/EventSystem.js'

export const usualBackground = node => 'bg_' + node.id

export const backgroundOf = node =>
  node.looks?.find(({ when }) => matchConditions(when, { nodeId: node.id }))?.bg ?? usualBackground(node)
