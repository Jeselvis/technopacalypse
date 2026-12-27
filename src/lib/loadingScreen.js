// The loading screen is plain HTML (in index.html), not drawn on the game canvas,
// so it's readable on a phone and shows before the game itself has downloaded.

const LOAD_MESSAGES = [
  "Baron is making a deal.",
  "Godling is checking his hair.",
  "Paladin is finding something in the walls.",
  "Deacon is doing a karate stance.",
  "Bard is practicing her acting.",
  "Baron is eating something.",
  "Godling is being the best.",
  "Paladin is huffing something.",
  "Deacon is performing an ocular pat-down.",
  "Bard is being underestimated.",
  "The gang is failing through a HR Seminar.",
  "Deacon is crotch-lifting Bard over his head.",
  "Baron has only a little time left - he's getting weird with it.",
  "Baron and Godling are browsing the buffet at an orgy.",
  "Godling and Paladin are practicing for their band's, 'Electric Dream Machine', debut."
]

const el  = document.getElementById('loading')
const bar = el.querySelector('.bar')
const msg = el.querySelector('.msg')

// Phaser listens for touches on window — don't let taps reach the game underneath
for (const type of ['touchstart', 'touchmove', 'touchend', 'mousedown', 'mouseup'])
  el.addEventListener(type, e => e.stopPropagation(), { passive: true })

let msgIdx = Math.floor(Math.random() * LOAD_MESSAGES.length)
const nextMessage = () => { msg.textContent = LOAD_MESSAGES[msgIdx++ % LOAD_MESSAGES.length] }
nextMessage()

// Cover the screen until everything the scene has queued is loaded.
// Call at the end of preload(). Does nothing if there's nothing left to load.
export function showLoading(scene) {
  const { load } = scene
  if (!load.list.size && !load.isLoading()) return

  let shown = 0   // more files can join mid-load; never let the bar go backwards
  const onProgress = value => {
    shown = Math.max(shown, value)
    bar.style.width = `${shown * 100}%`
  }
  onProgress(0)
  nextMessage()
  el.hidden = false
  const timer = setInterval(nextMessage, 1500)

  load.on('progress', onProgress)
  load.once('complete', () => {
    load.off('progress', onProgress)
    clearInterval(timer)
    el.hidden = true
  })
}
