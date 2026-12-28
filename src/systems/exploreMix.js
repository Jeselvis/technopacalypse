// Decides what "Stir Things Up" turns into.
//
// Every onExplore event is one of four kinds, and chaos at the location sets the odds
// between them. A quiet place gives you people to talk to and things to find. Outcomes
// with a tick_chaos effect stir it up, which brings street fights, then mini bosses.
// From 3 the location's own boss is waiting the next time the gang arrives.

//                    chaos:  0  1  2  3+
const ODDS = {
  social:                    [5, 4, 2, 1],
  find:                      [4, 3, 2, 1],
  fight:                     [1, 3, 4, 4],
  boss:                      [0, 1, 3, 4],
}
const ANGLE = {
  aggressive: { fight: 1.6, boss: 1.6 },
  sneaky:     { fight: 0.6, boss: 0.6 },
  defensive:  { fight: 0.6, boss: 0.6 },
}
const SAME_KIND_AGAIN = 0.3
const OWN_ANGLE       = 3     // events written for the angle you picked come up more
const REMEMBER        = 3     // don't repeat any of the last few

export const kindOf = event => event.kind ?? (event.choices ? 'social' : 'find')

function draw(options) {   // [[thing, weight]]
  let roll = Math.random() * options.reduce((sum, [, w]) => sum + w, 0)
  return (options.find(([, w]) => (roll -= w) < 0) ?? options.at(-1))[0]
}

// events: everything that could happen here now. seen: event ids from earlier, latest last.
export function pickOutcome(events, { chaos, tag, seen = [] }) {
  const recent = seen.slice(-REMEMBER)
  const last   = events.find(e => e.id === seen.at(-1))
  const fresh  = events.filter(e => !recent.includes(e.id))
  const pool   = fresh.length ? fresh : events
  const level  = Math.min(chaos, 3)

  const odds = Object.keys(ODDS)
    .filter(kind => pool.some(e => kindOf(e) === kind))
    .map(kind => [kind, ODDS[kind][level] * (ANGLE[tag]?.[kind] ?? 1) * (last && kindOf(last) === kind ? SAME_KIND_AGAIN : 1)])
    .filter(([, w]) => w > 0)
  if (!odds.length) return pool[0] ?? null

  const kind = draw(odds)
  return draw(pool.filter(e => kindOf(e) === kind)
    .map(e => [e, (e.weight ?? 1) * (e.conditions?.schemeTag ? OWN_ANGLE : 1)]))
}
