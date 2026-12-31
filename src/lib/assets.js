// Loads art when a scene needs it, instead of everything before the first screen.
//
//   preload() { queueActor(this, 'kevin'); queueImage(this, 'bg_map') }
//   create()  { registerAnims(this) }
//
// Anything already loaded is skipped, so calling these again costs nothing.

// Every sheet a character can have: [texture suffix, sprites.json field]
const SHEETS = [
  ['',              'file'],
  ['_dead',         'deadFile'],
  ['_alt',          'altFile'],
  ['_ability',      'abilityFile'],
  ['_walk',         'walkFile'],
  ['_walk_right',   'walkRightFile'],
  ['_attack_right', 'attackRightFile'],
]

// Sheets with taller frames than the rest: { texture: frame height }
export function tallSheets(id, c) {
  return Object.fromEntries([
    ...SHEETS.map(([suffix, field]) => [id + suffix, c.heights?.[field]]),
    ...(c.moves ?? []).map(mv => [`${id}_${mv.id}`, mv.height]),
  ].filter(([, h]) => h))
}

const LOCATION_MOBS = {
  wildwood: ['mob_beach_dog', 'mob_beach_dog', 'mob_beach_dog', 'mob_maureen', 'mob_rat'],
  suburbs:  ['mob_rat', 'mob_margaret', 'mob_lepercorn', 'mob_rat', 'mob_maureen'],
  dairy:    ['mob_margaret', 'mob_margaret', 'mob_maureen', 'mob_rat'],
  bridge:   ['mob_rat', 'mob_rat', 'mob_rickety', 'mob_lepercorn'],
  apartment: ['mob_rat', 'mob_rat', 'mob_rat', 'mob_rickety', 'mob_lepercorn'],
}
const MOB_TYPES = ['mob_rat', 'mob_margaret', 'mob_maureen', 'mob_lepercorn', 'mob_rickety']

// Trash mobs that can show up at a location. Repeats = more likely.
export function mobPool(nodeId, chaos) {
  const pool = LOCATION_MOBS[nodeId] ?? MOB_TYPES
  return chaos >= 2 ? pool.map(m => m === 'mob_maureen' ? 'mob_maureen_cat' : m) : pool
}

const config = (scene, id) => scene.cache.json.get('sprites')?.[id]

export function queueImage(scene, id) {
  const c = config(scene, id)
  if (c?.file && !scene.textures.exists(id)) scene.load.image(id, `assets/${c.file}`)
}

// Backgrounds with moving people in them have a few pictures to fade between ("frames" in
// sprites.json). Returns their texture names, or nothing if this one stands still.
export const frameKeys = (scene, id) => (config(scene, id)?.frames ?? []).map((_, i) => `${id}_frame${i}`)

export const frameFiles = (scene, id) => (config(scene, id)?.frames ?? []).map(file => `assets/${file}`)

export function queueFrames(scene, id) {
  frameKeys(scene, id).forEach((key, i) => {
    if (!scene.textures.exists(key)) scene.load.image(key, `assets/${config(scene, id).frames[i]}`)
  })
}

// Just the standing picture — enough for the hero picker and the map
export function queueStatic(scene, id) {
  const c = config(scene, id)
  if (c?.staticFile && !scene.textures.exists(id + '_static'))
    scene.load.image(id + '_static', `assets/${c.staticFile}`)
}

// only: sprites.json fields to load, when the scene doesn't need every sheet
export function queueActor(scene, id, only) {
  const c = config(scene, id)
  if (!c) return
  queueStatic(scene, id)
  const sheets = [
    ...SHEETS.filter(([, field]) => !only || only.includes(field)).map(([suffix, field]) => [suffix, c[field], c.widths?.[field], c.heights?.[field]]),
    ...(c.moves ?? []).map(mv => ['_' + mv.id, mv.file, mv.width, mv.height]),
  ]
  for (const [suffix, file, width, height] of sheets)
    if (file && !scene.textures.exists(id + suffix))
      scene.load.spritesheet(id + suffix, `assets/${file}`, {
        // Moves that need more room have bigger frames
        frameWidth: width || c.frameWidth,
        frameHeight: height || c.frameHeight,
      })
}

// Everything a trash mob fight at this location can show
export function queueField(scene, memberIds, nodeId, chaos, mobs = mobPool(nodeId, chaos)) {
  for (const id of memberIds) queueActor(scene, id)
  for (const id of new Set(mobs)) queueActor(scene, id)
  for (const id of ['bg_field', 'bg_victory', 'bg_defeat']) queueImage(scene, id)
}

// Create the animations for every sheet loaded so far
export function registerAnims(scene) {
  const add = (key, tex, start, end, frameRate, repeat) => {
    if (!scene.textures.exists(tex) || scene.anims.exists(key)) return
    scene.anims.create({ key, frameRate, repeat, frames: scene.anims.generateFrameNumbers(tex, { start, end }) })
  }
  for (const [id, c] of Object.entries(scene.cache.json.get('sprites'))) {
    if (!c?.anims) continue
    // mob flag: all anims loop (attack loops while in range)
    for (const [name, [start, end]] of Object.entries(c.anims))
      add(`${id}:${name}`, id, start, end, 6, (name === 'idle' || c.mob) ? -1 : 0)
    const walkEnd = (c.walkFrames ?? 8) - 1
    add(`${id}:walk`,         id + '_walk',         0, walkEnd, 8, -1)
    // Right-facing sheets, for characters that can't just be mirrored
    add(`${id}:walk_right`,   id + '_walk_right',   0, walkEnd, 8, -1)
    add(`${id}:attack_right`, id + '_attack_right', 0, 7, 6, 0)
    add(`${id}:defeated`,     id + '_dead',         0, (c.deadFrames ?? 8) - 1, 6, 0)
    add(`${id}:attack2`,      id + '_alt',          0, 7, 6, 0)
    add(`${id}:ability`,      id + '_ability',      0, 7, 6, 0)
    for (const mv of c.moves ?? []) add(`${id}:${mv.id}`, `${id}_${mv.id}`, 0, 7, 6, 0)
  }
}
