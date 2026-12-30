export const KEVIN_ID = 'kevin-bot'
export const KEVIN_NAME = 'Kevin'

export const CHARACTER_NAMES = {
  paladin: 'Trash Paladin',
  deacon:  'Karate Deacon',
  godling: 'Golden Godling',
  bard:    'Featherless Bard',
  baron:   'Gutter Baron',
  cleric:  'Street Cleric',
  furlord: 'The Furlord',
  kevin:   'Kevin',
}

const LINES = {
  idle:   ['guys', 'hello?', 'anyone there', 'this is fine', 'i took off work for this', 'my dog did a thing', 'ok', 'so'],
  travel: ['where are we going', 'is this safe', 'guys should we stick together', 'brb', 'ok im back', 'wait for me'],
  vote:   ['{node}? sure', 'i vote {node} i think', 'yeah {node}', '{node} sounds ok'],
  combat: ['why is it looking at me', 'haha nice one', 'oh no', 'im helping right', 'guys'],
  arrive: ['we made it', 'that was fine', 'ok', 'nice'],
  death:  ['ow', 'guys', 'tell my dog i said hey', 'that hurt'],
  mention: ['yeah?', 'im here', 'wait what did i do', 'sorry my dog was on the keyboard', 'did someone say kevin', 'hi yes', 'ok what'],
  rejoin: ['ok im back', 'sorry had to deal with something', 'what did i miss'],
}

// Item-specific confession openers. {item} gets replaced with the item name.
const THEFT_ITEM_LINES = {
  rum_ham:   "ok so i took the rum ham. baron said it was his anyway but it wasn't baron's so that logic fell apart pretty fast. i'm really sorry",
  beer:      "i have to come clean. i drank the beers. all of them. separately. over like an hour. i panicked and i'm not sure why. i'm sorry",
  spray_tan: "confession: i used the spray tan. i have a thing tomorrow and i thought it would help. it did not help. the color is wrong. i'm sorry",
  blowout:   "ok i used the blowout. i know. my hair looked incredible for about forty minutes and then it rained and now it doesn't. i'm really sorry",
  trash_bag: "i need to tell you something. i took the trash bag. i was going to use it to prove something to my landlord. it's a long story and it ends fine mostly. sorry",
}

const THEFT_EXCUSES = [
  "my dog needed braces and i thought i could sell it but it turns out {item} isn't worth much",
  "i owed someone named carl and this seemed like the fastest solution",
  "there was a situation with a raccoon and this is the part where i come in",
  "i thought it was mine from before. it wasn't mine from before",
  "my landlord",
  "it's a long story and it ends fine",
  "i was going to put it back i just. didn't",
  "i genuinely thought this would help more than it did",
  "my dog",
]

export function kevinTheftConfession(itemId, itemName) {
  const opener = THEFT_ITEM_LINES[itemId]
  if (opener) return opener

  const excuse = THEFT_EXCUSES[Math.floor(Math.random() * THEFT_EXCUSES.length)]
    .replace('{item}', itemName ?? itemId)
  return `hey so. i have to tell you guys something. i took the ${itemName ?? itemId}. ${excuse}. i'm really sorry and i feel terrible about it`
}

export function kevinLine(context, vars = {}) {
  const pool = LINES[context] ?? LINES.idle
  let line = pool[Math.floor(Math.random() * pool.length)]
  for (const [k, v] of Object.entries(vars)) line = line.replace(`{${k}}`, v)
  return line
}

// Min/max delay between Kevin's unprompted messages (ms)
export const KEVIN_MIN_DELAY = 45_000
export const KEVIN_MAX_DELAY = 120_000

export function nextKevinDelay() {
  return KEVIN_MIN_DELAY + Math.random() * (KEVIN_MAX_DELAY - KEVIN_MIN_DELAY)
}
