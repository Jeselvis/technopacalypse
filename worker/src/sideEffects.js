// What an item leaves behind for a few rounds: the catch. Used by Battle.js (alone) and
// battleHandler.js (shared), so both kinds of boss fight play the same.
//
// A side effect is { kind, label, amount, rounds }, and everybody in a fight has a list:
//   weak    hits do `amount`% less damage
//   drunk   hits miss `amount`% of the time
//   ache    lose `amount` HP a round, never your last one. The only kind that adds up.
//   exposed boss hits do `amount`% more damage
//   target  the boss goes for you first
//   wired   can't Guard or Dodge, attacks instead

const total = (list, kind) => (list ?? []).filter(s => s.kind === kind).reduce((sum, s) => sum + s.amount, 0)
const has   = (list, kind) => (list ?? []).some(s => s.kind === kind)

// fx: the item effect, { type: 'side_effect', kind, label, amount, rounds }
export function addSide(list, { kind, label, amount, rounds }) {
  const rest = (list ?? []).filter(s => kind === 'ache' || s.kind !== kind)
  return [...rest, { kind, label: String(label).slice(0, 20), amount: Number(amount) || 0, rounds: Number(rounds) || 1 }]
}

// A round went by
export const tickSides = list => (list ?? []).map(s => ({ ...s, rounds: s.rounds - 1 })).filter(s => s.rounds > 0)

export const hitFor = (list, damage) =>
  Math.random() * 100 < total(list, 'drunk') ? 0 : Math.round(damage * (1 - total(list, 'weak') / 100))

export const hurtFor = (list, damage) => Math.round(damage * (1 + total(list, 'exposed') / 100))

export const acheFor = (list, hp) => Math.min(total(list, 'ache'), Math.max(0, hp - 1))

export const tooWired = (list, action) => ['Guard', 'Dodge'].includes(action) && has(list, 'wired')

// Who the boss can pick from
export function inSight(fighters, listOf) {
  const glowing = fighters.filter(h => has(listOf(h), 'target'))
  return glowing.length ? glowing : fighters
}
