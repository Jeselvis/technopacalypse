import Phaser from 'phaser'
import Boot   from './scenes/Boot.js'
import Login  from './scenes/Login.js'
import Lobby  from './scenes/Lobby.js'
import Select from './scenes/Select.js'
import Map    from './scenes/Map.js'
import Field  from './scenes/Field.js'
import Battle from './scenes/Battle.js'
import Dead   from './scenes/Dead.js'
import HUD    from './scenes/HUD.js'
import { inventoryActions } from './lib/socket.js'
import { applyInventorySync, kevinStole } from './lib/gameState.js'
import { initAnalytics } from './lib/analytics.js'

initAnalytics()

// Keep local state in sync with server-authoritative inventory
inventoryActions.onSync(data => applyInventorySync(data))

// Kevin steal: server already removed item + sent sync. Local log only.
// (kevin:steal broadcast is now implicit via inventory:sync after server removes it)

window.game = new Phaser.Game({
  type: Phaser.AUTO,
  parent: 'game',
  width: 960,
  height: 540,
  antialias: true,
  backgroundColor: '#0d0716',
  scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
  physics: { default: 'arcade' },
  dom: { createContainer: true },
  input: { activePointers: 2 },   // two fingers, for pinch zoom on the map
  scene: [Boot, Login, Lobby, Select, Map, Field, Battle, Dead, HUD]
})
