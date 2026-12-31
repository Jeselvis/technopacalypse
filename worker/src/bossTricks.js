// Things bosses do besides their moves. Used by Battle.js (alone) and battleHandler.js
// (shared), so both kinds of boss fight play the same.
//
// `fight` is whatever holds the boss's state: `this.boss` in Battle.js, session_data on the server.
//   revive  { share, line } from bosses.json: at 0 HP he gets up again, once, with that share of his HP
//   gotUp   he already did
//   skips   how many of his turns he sits out (the boss_skip item effect)

// Call when the boss has 0 HP. Returns the HP he gets up with, or 0 if he stays down.
export function getUp(fight, max) {
  if (!fight.revive || fight.gotUp) return 0
  fight.gotUp = true
  return Math.max(1, Math.round(max * fight.revive.share))
}

export function skipTurns(fight, turns) {
  fight.skips = (fight.skips ?? 0) + (Number(turns) || 1)
}

// Is this a turn he sits out? Uses it up.
export function sitsOut(fight) {
  if (!fight.skips) return false
  fight.skips--
  return true
}
