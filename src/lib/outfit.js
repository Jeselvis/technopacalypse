// The Green Man suit. Whoever puts it on looks like the same Green Man, everywhere, until
// they take it off. Their moves are the Green Man's too: his sheets, and his ability (`ability`
// on the suit in items.json). HP and attack stay their hero's. And they're all called greenman.
//
// Kept per user + room on this device, like the hero pick. The suit has to stay in the bag:
// if the last one is sold or dropped, it comes off. Friends hear about it through presence.

import * as GS from './gameState.js'
import { presence, GREENMAN } from './ably.js'

export const SUIT      = 'green_man_suit'   // items.json
export const GREEN_MAN = 'green_man'        // sprites.json

const key = reg => `tp_outfit:${reg.get('userId') ?? 'solo'}:${reg.get('roomCode') ?? 'solo'}`

export const wearing = reg => localStorage.getItem(key(reg)) === GREEN_MAN && GS.hasItem(SUIT)

// One suit, one person
export function spareSuit(reg) {
  const suits = GS.getInventory().find(i => i.id === SUIT)?.qty ?? 0
  return suits > presence.others(reg.get('userId')).filter(d => d.outfit === GREEN_MAN).length
}

// Tell the HUD with reg.events: it shares it, and the map redraws you
export function wear(reg, on) {
  if (on) localStorage.setItem(key(reg), GREEN_MAN)
  else    localStorage.removeItem(key(reg))
  reg.events.emit('outfit')
}

// The Green Man's own name and ability, for whoever's in there
export const dressed = (scene, hero, look) =>
  look === GREEN_MAN ? { ...hero, name: GREENMAN, ability: scene.cache.json.get('items')[SUIT].ability } : hero

// Which sprites.json character to draw: for you, and for a friend
export const myLook     = (reg, heroId) => wearing(reg) ? GREEN_MAN : heroId
export const lookOf     = (data, heroId = data?.heroId) => data?.outfit === GREEN_MAN ? GREEN_MAN : heroId
export const friendLook = (userId, heroId) => lookOf(presence.of(userId), heroId)

// A hero talking or being talked about: { id, name }. If the player with that hero is in the
// suit, it's greenman, whoever it was.
export function calledNow(reg, heroId, name = heroId) {
  const inSuit = heroId && ((heroId === reg.get('heroId') && wearing(reg)) ||
    presence.others(reg.get('userId')).some(d => d.heroId === heroId && d.outfit === GREEN_MAN))
  return inSuit ? { id: GREEN_MAN, name: GREENMAN } : { id: heroId, name }
}
