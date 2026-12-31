import './game.css'
import data from './game.json'
import { act, generateRows, levels, readTrack, startGrid, step, type Level, type Race, type Action } from './race'
import { createRoad } from './road'
import { rallyCar } from './car'

type View = { course: string; race: Race; best?: number; home?: boolean; level?: Level; selected?: Level; records?: Record<Level, number> }
const host = (globalThis as unknown as {
  playground: {
    canvas: HTMLCanvasElement
    hud: HTMLDivElement
    previousView?: View
    attach: (game: unknown) => void
    location: (name: string) => void
    exitPortal: () => void
    ready: () => void
  }
}).playground

const course = readTrack(data)
if (course instanceof Error) throw course
let selected: Level = 'Normal'
const track = { ...course, level: selected as Level }
const location = 'Pocket Rally · ' + track.title
const race = startGrid()
const displayCar = startGrid()
let home = true
const records = { Easy: 0, Normal: 0, Hard: 0 }
const recordKey = (level: Level) => 'rally-v3/' + level
try {
  records.Normal = Number(localStorage.getItem('rally-v2/' + course.rows.join('/'))) || 0
  for (const level of levels) records[level] = Math.max(records[level], Number(localStorage.getItem(recordKey(level))) || 0)
} catch {}
const keys = new Map<string, Action>([
  ['ShiftLeft', 'turbo'], ['ShiftRight', 'turbo'],
  ['ArrowLeft', 'left'], ['KeyA', 'left'],
  ['ArrowRight', 'right'], ['KeyD', 'right'],
  ['Space', 'toggle'], ['KeyR', 'restart'], ['Escape', 'pause'],
])
const { canvas, hud } = host
canvas.setAttribute('aria-label', 'Pocket Rally. A or D to steer. Space to start or pause. B to return to Pinewater Lake.')
hud.className = 'game'
hud.innerHTML = `
  <div class="world">
    <div class="sun"></div>
    <div class="hud">
      <div class="back" title="Return to Pinewater Lake"><small>Pocket Rally</small><h2></h2></div>
      <div class="stats">
        <div class="score"><span class="coin">◆</span> <span id="coins"></span><b></b></div>
        <div class="hearts"></div>
      </div>
    </div>
    <div class="points" title="Toggle turbo"><strong></strong><em></em><small></small></div>
    <div class="end" hidden role="status"><small></small><strong></strong><span></span></div>
    <div class="rally-keys">
      <kbd>← → / A D</kbd><span>Steer</span>
      <kbd>Shift</kbd><span>Turbo</span>
      <kbd class="toggle-key"></kbd><span class="toggle-action"></span>
      <kbd>R</kbd><span>Reset</span>
      <kbd>H</kbd><span>Home</span>
      <kbd>B</kbd><span>Exit</span>
    </div>
    <button class="go-home" hidden>Home</button>
    <section class="home" hidden>
      <button class="exit-rally">← &nbsp; Exit</button>
      <div class="record"><small>Personal best</small><strong></strong></div>
      <div class="menu">
        <h1>Pocket<span>Rally</span></h1>
        <div class="course"></div>
        <div class="levels" role="group" aria-label="Track difficulty">
          ${levels.map(level => `<button class="level-${level}">${level}</button>`).join('')}
        </div>
        <button class="start"><span></span><kbd>Space</kbd></button>
        <button class="fresh">New race</button>
      </div>
    </section>
  </div>`
const el = (selector: string) => hud.querySelector<HTMLElement>(selector)!
const world = el('.world')
el('.course').textContent = track.title
world.insertBefore(canvas, el('.hud'))
el('.score b').textContent = ' / ' + track.rows.length
const road = createRoad(canvas, rallyCar(), track)
let id = 0
let last = 0
let lastHit = -1
let resumeOnReturn = false
function draw() {
  road.draw(home ? displayCar : race, home)
}
function show() {
  const { phase, coins, passed, lives, flash, bump } = race
  const count = coins + ' of ' + track.rows.length + ' coins'
  const level = track.level
  if (race.score > records[level]) {
    records[level] = race.score
    try { localStorage.setItem(recordKey(level), String(race.score)) } catch {}
  }
  const best = records[level]
  el('h2').textContent = track.title
  el('.back small').textContent = 'Pocket Rally · ' + level
  el('.end small').textContent = track.title + ' · ' + level
  el('.points strong').textContent = String(race.score).padStart(5, '0')
  el('.points em').textContent = race.streak > 1 ? '×' + Math.min(5, race.streak) : ''
  el('.points small').textContent = 'Best ' + best
  world.classList.toggle('boost', !home && race.turbo)
  world.classList.toggle('at-home', home)
  el('.home').hidden = !home
  el('.record small').textContent = selected + ' best'
  el('.record strong').textContent = String(records[selected]).padStart(5, '0')
  for (const option of levels) el('.level-' + option).setAttribute('aria-pressed', String(option === selected))
  const resume = phase === 'paused' && selected === level
  el('.start span').textContent = resume ? 'Resume' : 'Start race'
  el('.fresh').textContent = resume ? 'New race' : 'Resume ' + level
  el('.fresh').hidden = phase !== 'paused'
  el('#coins').textContent = String(coins)
  el('.score').setAttribute('aria-label', count)
  el('.hearts').setAttribute('aria-label', lives === 1 ? '1 life' : lives + ' lives')
  el('.hearts').textContent = '♥'.repeat(lives)
  el('.hearts').appendChild(document.createElement('b')).textContent = '♡'.repeat(2 - lives)
  const stopped = phase === 'paused' || phase === 'crashed' || phase === 'finished'
  el('.end').hidden = home || !stopped
  el('.go-home').hidden = home || !stopped
  el('.toggle-key').textContent = phase === 'driving' ? 'Space / Esc' : 'Space'
  el('.toggle-action').textContent = phase === 'driving' ? 'Pause' : phase === 'paused' ? 'Resume'
    : phase === 'ready' ? 'Start' : 'New race'
  if (stopped) {
    el('.end strong').textContent = phase === 'crashed' ? 'Crashed!' : phase === 'paused' ? 'Paused'
      : coins === track.rows.length ? 'Perfect run!' : 'Finish line!'
    el('.end span').textContent = race.score + ' pts  ·  ' + count + '  ·  Best ' + best
  }
  const hit = phase === 'driving' && (flash || bump) ? passed : -1
  if (hit !== lastHit) {
    hud.querySelector('.pop')?.remove()
    if (hit !== -1) {
      const pop = world.appendChild(document.createElement('strong'))
      pop.className = 'pop'
      pop.textContent = bump ? '−1 ♥' : '+' + race.award + ' ◆'
    }
    lastHit = hit
  }
}
function schedule() {
  if (!id) id = requestAnimationFrame(frame)
}
function frame(now: number) {
  id = 0
  if (race.phase === 'driving') {
    const passed = race.passed
    const flash = !!(race.flash || race.bump)
    step(race, track, last ? Math.min(0.09, (now - last) / 1000) : 0)
    if (race.phase !== 'driving' || race.passed !== passed || flash !== !!(race.flash || race.bump)) show()
  }
  draw()
  last = race.phase === 'driving' ? now : 0
  if (last) schedule()
}
function send(action: Action) {
  act(race, action)
  if (race.phase !== 'driving') last = 0
  show()
  schedule()
}
function drive(action: Action, fresh = false) {
  if (action === 'toggle' && (fresh || race.phase === 'finished' || race.phase === 'crashed' ||
      (home && (race.phase === 'ready' || selected !== track.level)))) {
    track.rows = generateRows(selected, track.rows)
    track.level = selected
    act(race, 'restart')
    last = 0
  }
  canvas.focus({ preventScroll: true })
  home = false
  send(action)
}
function pause() {
  if (race.phase === 'driving') send('pause')
}
function leave() {
  pause()
  host.exitPortal()
}
el('.back').onclick = leave
function openHome() {
  resumeOnReturn = false
  home = true
  send('pause')
}
el('.go-home').onclick = openHome
el('.exit-rally').onclick = leave
el('.start').onclick = () => drive('toggle')
el('.fresh').onclick = () => {
  const fresh = selected === track.level
  selected = track.level
  drive('toggle', fresh)
}
for (const level of levels) {
  el('.level-' + level).onclick = () => {
    selected = level
    show()
    canvas.focus({ preventScroll: true })
  }
}
el('.points').onclick = () => drive('turbo')
const events = new AbortController()
const opts = { signal: events.signal }
canvas.addEventListener('pointerdown', event => {
  const rect = canvas.getBoundingClientRect()
  const x = (event.clientX - rect.left) / rect.width
  if (race.phase !== 'driving' || (x >= .4 && x <= .6)) drive('toggle')
  else drive(x < .5 ? 'left' : 'right')
}, opts)
window.addEventListener('keydown', (event) => {
  if (event.metaKey || event.ctrlKey || event.altKey) return
  if (event.code === 'Tab') {
    pause()
    return
  }
  const action = keys.get(event.code)
  if (!action && event.code !== 'KeyB' && event.code !== 'KeyH' && !(home && event.code === 'Enter')) return
  if ((event.code === 'Space' || event.code === 'Enter') && event.target instanceof HTMLButtonElement) return
  event.preventDefault()
  event.stopPropagation()
  if (event.repeat) return
  if (event.code === 'KeyB') leave()
  else if (home) {
    if (action === 'left' || action === 'right') {
      selected = levels[(levels.indexOf(selected) + (action === 'left' ? 2 : 1)) % 3]
      show()
    }
    if (action === 'toggle' || event.code === 'Enter') drive('toggle')
  } else if (event.code === 'KeyH' || (action === 'pause' && race.phase !== 'driving')) openHome()
  else if (action) drive(action)
}, opts)
window.addEventListener('blur', pause, opts)
document.addEventListener('visibilitychange', pause, opts)

function syncView(view?: View) {
  const saved = view?.race
  const restored = readTrack({ title: track.title, rows: view?.course?.split('/') })
  if (saved && !(restored instanceof Error) && restored.rows.length === track.rows.length && saved.passed >= 0 && saved.passed <= track.rows.length
    && saved.distance >= saved.passed && saved.distance <= saved.passed + 1) {
    track.rows = restored.rows
    track.level = view.level && levels.includes(view.level) ? view.level : 'Normal'
    selected = view.home && view.selected && levels.includes(view.selected) ? view.selected : track.level
    for (const level of levels) records[level] = Math.max(records[level], view.records?.[level] || 0)
    records[track.level] = Math.max(records[track.level], view.best || 0)
    Object.assign(race, startGrid(), { score: saved.coins * 100 }, saved)
    home = race.phase !== 'driving' && (view.home ?? true)
  }
  last = 0
  show()
  draw()
  if (race.phase === 'driving') schedule()
}
function close() {
  if (events.signal.aborted) return
  events.abort()
  cancelAnimationFrame(id)
  road.dispose()
}
function captureHome(c: CanvasRenderingContext2D) {
  const w = world.clientWidth, h = world.clientHeight
  const wide = w >= h * 1.12
  const shade = c.createLinearGradient(0, 0, wide ? w : 0, wide ? 0 : h)
  shade.addColorStop(0, wide ? '#210f36ee' : '#240f3988')
  shade.addColorStop(.33, '#30143599')
  shade.addColorStop(.62, 'transparent')
  if (!wide) shade.addColorStop(1, '#180e2988')
  c.fillStyle = shade
  c.fillRect(0, 0, w, h)
  const origin = world.getBoundingClientRect()
  function center(selector: string) {
    const r = el(selector).getBoundingClientRect()
    return { x:r.left - origin.left + r.width / 2, y:r.top - origin.top + r.height / 2,
      width:r.width, height:r.height }
  }
  c.textAlign = 'center'
  c.textBaseline = 'middle'
  const logo = center('.menu h1')
  const size = parseFloat(getComputedStyle(el('.menu')).fontSize)
  c.save()
  c.translate(logo.x, logo.y)
  c.rotate(-Math.PI / 36)
  c.transform(1, 0, -.21, 1, 0, 0)
  function line(text: string, font: number, y: number, color: string) {
    c.font = '1000 ' + font + 'px system-ui'
    c.fillStyle = '#401632'
    c.fillText(text, 0, y + font * .09, size * 3.65)
    c.fillStyle = '#ef582b'
    c.fillText(text, 0, y + font * .045, size * 3.65)
    c.fillStyle = color
    c.fillText(text, 0, y, size * 3.65)
  }
  line('POCKET', size, -size * .52, '#fff9e9')
  line('RALLY', size * 1.21, size * .43, '#ffcd43')
  c.restore()
  for (const selector of ['.record small', '.record strong', '.course', ...levels.map(l => '.level-' + l), '.exit-rally', '.start', '.fresh']) {
    const node = el(selector)
    const { x, y, width, height } = center(selector)
    if (!width) continue
    const style = getComputedStyle(node)
    const start = selector === '.start'
    if (node instanceof HTMLButtonElement) {
      c.fillStyle = start || node.getAttribute('aria-pressed') === 'true' ? '#ffcf45' : '#20142fbf'
      c.beginPath()
      c.roundRect(x - width / 2, y - height / 2, width, height, 7)
      c.fill()
    }
    c.fillStyle = style.color
    c.font = style.fontStyle + ' ' + style.fontWeight + ' ' + style.fontSize + ' system-ui'
    const label = start ? el('.start span').textContent + '   [Space]' : node.textContent || ''
    c.fillText(style.textTransform === 'uppercase' ? label.toUpperCase() : label, x, y, width * .95)
  }
}
window.addEventListener('pagehide', close, opts)
syncView(host.previousView)
host.attach({
  // Paused races have no RAF and WebGL clears the buffer after presentation.
  // Composite the sky behind the transparent road only when a still is needed.
  capture: () => {
    draw()
    const still = document.createElement('canvas')
    still.width = Math.min(1280, canvas.width)
    still.height = Math.round(still.width * innerHeight / innerWidth)
    const c = still.getContext('2d')!
    const w = still.width, h = still.height * world.clientHeight / innerHeight
    c.fillStyle = '#1b192a'
    c.fillRect(0, 0, w, still.height)
    const sky = c.createLinearGradient(0, 0, 0, h)
    sky.addColorStop(0, '#392051')
    sky.addColorStop(.14, '#c24d62')
    sky.addColorStop(.27, '#ffa262')
    sky.addColorStop(.38, '#ffcf82')
    c.fillStyle = sky
    c.fillRect(0, 0, w, h)
    c.fillStyle = '#fffab1'
    c.beginPath()
    const sun = el('.sun')
    c.arc((sun.offsetLeft) * w / world.clientWidth, sun.offsetTop * h / world.clientHeight,
      sun.offsetWidth * .5 * w / world.clientWidth, 0, Math.PI * 2)
    c.fill()
    c.drawImage(canvas, 0, 0, w, h)
    // DOM overlays aren't part of the WebGL drawing buffer.
    if (home) {
      c.scale(w / world.clientWidth, h / world.clientHeight)
      captureHome(c)
      return still
    }
    const scale = w / innerWidth
    c.scale(scale, scale)
    const width = innerWidth
    const shade = c.createLinearGradient(0, 0, 0, 115)
    shade.addColorStop(0, '#160f2fee')
    shade.addColorStop(1, '#160f2f00')
    c.fillStyle = shade
    c.fillRect(0, 0, width, 115)
    c.fillStyle = '#ffdc81'
    c.font = '800 11px system-ui'
    c.fillText('POCKET RALLY · ' + track.level.toUpperCase(), 16, 24, width * .42)
    c.fillStyle = '#fff9e9'
    c.font = 'italic 900 25px system-ui'
    c.fillText(track.title, 16, 53, width * .46)
    c.textAlign = 'right'
    c.fillText(el('.points strong').textContent + ' ' + el('.points em').textContent, width - 16, 53, width * .41)
    c.fillStyle = '#ffdc81'
    c.font = '800 16px system-ui'
    c.fillText('◆ ' + race.coins + ' / ' + track.rows.length + '    ' + el('.hearts').textContent, width - 16, 24, width * .42)
    return still
  },
  view: () => ({ location, course: track.rows.join('/'), race: { ...race }, best: records[track.level], records: { ...records }, level: track.level, selected, home }),
  syncView,
  pause: (paused: boolean) => {
    if (paused) {
      if (race.phase === 'driving') resumeOnReturn = true
      pause()
    } else {
      if (!home && resumeOnReturn && race.phase === 'paused') send('toggle')
      resumeOnReturn = false
    }
  },
  close,
})
host.location(location)
host.ready()
