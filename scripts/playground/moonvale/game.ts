import './game.css'
import { type MoonSave, moonGame } from './moon'

type View = { moon?: MoonSave }
const host = (
  globalThis as unknown as {
    playground: {
      canvas: HTMLCanvasElement
      previousView?: View
      attach: (game: unknown) => void
      location: (name: string) => void
      chat: () => void
      exitPortal: () => void
      ready: () => void
    }
  }
).playground
const moon = moonGame()
function syncView(view?: View) {
  moon.reset(view?.moon)
  moon.frame(0)
}
syncView(host.previousView)
const focus = () => host.canvas.focus({ preventScroll: true })
host.canvas.addEventListener('pointerdown', focus)
host.canvas.addEventListener('blur', moon.clear)
host.canvas.addEventListener('keydown', (event) => {
  if (event.metaKey || event.ctrlKey || event.altKey) return
  if (event.key === 'Tab' || event.key === 'Enter') {
    event.preventDefault()
    if (!event.repeat) {
      moon.clear()
      host.chat()
    }
    return
  }
  event.preventDefault()
  moon.key(event.code, true, event.repeat)
})
host.canvas.addEventListener('keyup', (event) => moon.key(event.code, false))

const location = 'Moonvale'
const guide = async () =>
  'Use A and D to run and Space to jump. Walk through either gate to return.'
host.attach({
  view: () => ({ location, moon: moon.state() }),
  syncView,
  visit: focus,
  resumeLook: focus,
  bench: {
    inspect: () => ({
      location,
      following: false,
      objects: [],
      results: {},
      testing: false,
      availableSpots: 0,
    }),
    execute: guide,
    play: guide,
    choose: focus,
  },
})
host.location(location)
let last = performance.now()
function tick(now: number) {
  if (moon.frame(Math.min(0.1, (now - last) / 1000))) {
    moon.clear()
    host.exitPortal()
    syncView()
  }
  last = now
  requestAnimationFrame(tick)
}
requestAnimationFrame(tick)
host.ready()
