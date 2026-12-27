// Phone-sized canvas for the map, fights and the wipe screen.
//
// Scenes start out on a fixed 960×540 canvas. Scaled down to a phone that makes
// everything tiny, so on touch devices these scenes swap in a canvas shaped like
// the screen and hand the 960×540 one back when they stop.
//
// UI keeps using 960×540 coordinates: UI cameras are scrolled so that (480, 270)
// is always the middle of the screen, whatever the canvas size. Use viewRect()
// for anything that has to hug a screen edge.

export const BASE_W = 960
export const BASE_H = 540
export const COVER  = 2600   // side of a dim/backdrop big enough for any canvas shape

// Smallest canvas the panels still fit in
const MIN_W = 500
const MIN_H = 430

export const isTouch = () => window.matchMedia('(pointer: coarse)').matches

// Resize the canvas to match the screen. Returns true if the size changed.
export function useScreenCanvas(scene) {
  if (!isTouch()) return false
  const { width, height } = scene.scale.parentSize
  if (!width || !height) return false
  const k = Math.max(1.2, MIN_W / width, MIN_H / height)
  return _setSize(scene, Math.round(width * k), Math.round(height * k))
}

export function useBaseCanvas(scene) {
  return _setSize(scene, BASE_W, BASE_H)
}

function _setSize(scene, w, h) {
  const { width, height } = scene.scale.gameSize
  if (width === w && height === h) return false
  scene.scale.setGameSize(w, h)
  return true
}

// Visible area, in UI coordinates
export function viewRect(scene) {
  const { width: w, height: h } = scene.scale.gameSize
  return { x: (BASE_W - w) / 2, y: (BASE_H - h) / 2, w, h }
}

// Point a UI camera so (480, 270) sits mid-screen
export function centerUiCamera(scene, camera) {
  const v = viewRect(scene)
  camera.setScroll(v.x, v.y)
}

// Canvas pixels per real screen pixel — for sizing things to a fingertip
export function pxPerCss(scene) {
  return scene.scale.gameSize.width / (scene.scale.displaySize.width || scene.scale.gameSize.width)
}

// Lay a scene out to fit the screen, now and whenever the screen changes shape.
// layout(v) gets the visible area { x, y, w, h } plus:
//   portrait — taller than wide
//   css      — canvas pixels per real screen pixel
// Desktop always gets 960×540. For scenes with a single camera; Map has its own.
export function followScreen(scene, layout) {
  let last = ''
  const apply = () => {
    const v = viewRect(scene)
    const css = pxPerCss(scene)
    if (last === (last = [v.w, v.h, css].join())) return
    centerUiCamera(scene, scene.cameras.main)
    layout({ ...v, css, portrait: v.h > v.w })
  }
  const onResize = () => {
    if (!scene.sys.isActive()) return
    if (!useScreenCanvas(scene)) apply()   // if it did change size, resize fires again
  }
  useScreenCanvas(scene)
  scene.scale.on('resize', onResize)
  scene.events.once('shutdown', () => {
    scene.scale.off('resize', onResize)
    useBaseCanvas(scene)
  })
  apply()
}

// Fill a rectangle with a picture without stretching it. It may spill over the
// sides; the top edge always shows. contain = show all of it, centered.
export function fillRect(img, { x, y, w, h }, contain = false) {
  const sx = w / img.width, sy = h / img.height
  const k = contain ? Math.min(sx, sy) : Math.max(sx, sy)
  img.setOrigin(0.5, contain ? 0.5 : 0).setScale(k).setPosition(x + w / 2, contain ? y + h / 2 : y)
}
