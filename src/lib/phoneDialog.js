// Full-screen dialog for phones. The dialogs drawn on the game canvas shrink along
// with it, which makes their text tiny on a phone, so on touch devices they open
// one of these HTML pages instead (styles: .pd-* in game.css). Desktop keeps the
// canvas versions.

// Phaser listens for touches on window, so without this a tap on an HTML overlay
// also hits whatever is underneath it on the canvas.
export function keepTouches(el) {
  for (const type of ['touchstart', 'touchmove', 'touchend', 'mousedown', 'mouseup'])
    el.addEventListener(type, e => e.stopPropagation(), { passive: true })
}

// Element with a class and plain text
export function make(tag, className, text = '') {
  const el = document.createElement(tag)
  el.className = className
  el.textContent = text
  return el
}

// Button with an optional smaller second line
export function makeButton({ label, note, kind = '', onTap }) {
  const btn = make('button', `pd-btn ${kind}`, label)
  if (note) btn.append(make('span', 'pd-note', note))
  btn.addEventListener('click', onTap)
  return btn
}

// scene:   owns the dialog. It hides while the scene sleeps and goes away when it stops.
// body:    elements for the middle, which scrolls if it's too tall
// actions: [{ label, note, kind: 'go' | 'danger' | '', onTap }] along the bottom.
//          Tapping one closes the dialog first.
export function openPhoneDialog(scene, { title, subtitle, body = [], actions = [] }) {
  const el = make('div', 'pd')
  keepTouches(el)

  const head = make('div', 'pd-head')
  head.append(make('div', 'pd-title', title))
  if (subtitle) head.append(make('div', 'pd-sub', subtitle))

  const inner = make('div', 'pd-inner')
  inner.append(...body)
  const scroller = make('div', 'pd-body')
  scroller.append(inner)

  const foot = make('div', 'pd-actions')
  foot.append(...actions.map(a => makeButton({ ...a, onTap: () => { destroy(); a.onTap?.() } })))

  const hide = () => { el.hidden = true }
  const show = () => { el.hidden = false }
  scene.events.on('sleep', hide)
  scene.events.on('wake', show)
  scene.events.once('shutdown', destroy)

  function destroy() {
    scene.events.off('sleep', hide)
    scene.events.off('wake', show)
    scene.events.off('shutdown', destroy)
    el.remove()
  }

  el.append(head, scroller, foot)
  document.body.append(el)
  return { el, scroller, destroy }
}
