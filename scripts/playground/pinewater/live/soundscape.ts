type Mix = { music?: number; forest?: number }

export function mount({ canvas, hud, signal, state }: {
  canvas: HTMLCanvasElement
  hud: HTMLElement
  signal: AbortSignal
  state: Mix
}) {
  state.music ??= 2
  state.forest ??= 2
  let context: AudioContext | undefined
  let timer: number | undefined
  let hide: number | undefined
  let music: GainNode, forest: GainNode
  const status = document.createElement('div')
  status.style.cssText = 'position:absolute;left:50%;top:12%;transform:translateX(-50%);padding:8px 16px;border-radius:20px;background:#112c29db;color:ivory;font:14px system-ui;pointer-events:none;opacity:0;transition:opacity .25s;white-space:nowrap'
  status.setAttribute('role', 'status')
  status.setAttribute('data-play-prompt', '')
  hud.append(status)

  function mix() {
    if (!context) return
    music.gain.setTargetAtTime(state.music! / 3, context.currentTime, .09)
    forest.gain.setTargetAtTime(state.forest! / 3, context.currentTime, .09)
  }

  function build(c: AudioContext) {
    const master = c.createGain()
    master.gain.value = 0
    master.gain.linearRampToValueAtTime(.85, c.currentTime + 2.5)
    master.connect(c.destination)
    music = c.createGain()
    forest = c.createGain()
    music.connect(master)
    forest.connect(master)
    mix()

    const echo = c.createDelay()
    echo.delayTime.value = .625
    const wet = c.createGain()
    wet.gain.value = .21
    echo.connect(wet).connect(music)
    wet.connect(echo)

    function tone(bus: GainNode, t: number, hz: number, level: number,
                  attack: number, length: number, pan: number, bend = 1) {
      const source = c.createOscillator()
      source.frequency.setValueAtTime(hz, t)
      if (bend !== 1) {
        source.frequency.exponentialRampToValueAtTime(hz * bend, t + length * .48)
        source.frequency.exponentialRampToValueAtTime(hz * bend * .88, t + length)
      }
      const envelope = c.createGain()
      envelope.gain.setValueAtTime(0, t)
      envelope.gain.linearRampToValueAtTime(level, t + attack)
      envelope.gain.exponentialRampToValueAtTime(.00001, t + length)
      const position = c.createStereoPanner()
      position.pan.value = pan
      source.connect(envelope).connect(position).connect(bus)
      if (bus === music) position.connect(echo)
      source.start(t)
      source.stop(t + length + .01)
    }

    // Eight bars in D major, with alternating upper phrases at 72 bpm.
    const harmony = [
      [43,59,62,66], [42,57,61,64], [40,55,59,62], [45,57,62,64],
      [47,57,62,66], [42,57,61,64], [43,59,62,69], [45,55,61,64],
    ]
    const phrases = [
      [71,69,0,66,0,64,66,0, 67,71,74,0,73,69,0,0],
      [0,66,69,71,0,73,69,0, 71,0,67,66,64,0,0,0],
      [74,0,71,69,66,0,64,0, 67,66,0,62,64,69,0,0],
      [66,69,0,74,73,0,69,0, 67,71,0,69,64,0,0,0],
    ]
    function key(note: number, t: number, level: number, pan: number) {
      const hz = 440 * 2 ** ((note - 69) / 12)
      tone(music,t,hz,level,.032, note < 50 ? 6 : 4.4,pan)
      tone(music,t,hz * 2.003,level * .26,.012,1.5,pan)
      tone(music,t,hz * 3.99,level * .066,.008,.65,pan)
    }
    let step = 0, next = c.currentTime + .08, bird = next + 2
    function schedule() {
      const now = c.currentTime
      if (next < now) next = now + .025
      while (next < now + .35) {
        const beat = step % 8
        const chord = harmony[Math.floor(step / 8) % 8]
        if (!beat) {
          key(chord[0], next, .105, 0)
          for (let i = 1; i <= 3; i++)
            key(chord[i], next + .045 * i, .045, (i - 2) * .35)
        }
        const slot = [1,3,4,7].indexOf(beat)
        if (slot >= 0) {
          const note = phrases[Math.floor(step / 32) % 4][Math.floor(step / 8) % 4 * 4 + slot]
          if (note) key(note,next + (beat % 2 ? .045 : 0),.061,.22)
        }
        step++
        next += 60 / 144
      }
      if (bird < now + .35) {
        const side = Math.random() * 1.6 - .8
        const pitch = 1550 + Math.random() * 1050
        const call = Math.random() < .5 ? [1,1.18,1.09] : [1,.86]
        call.forEach((ratio,i) => tone(forest, Math.max(now + .02,bird) + i * .23,
          pitch * ratio,.023 - i * .004,.042,.21,side,i ? .91 : 1.22))
        bird = now + 5 + Math.random() * 11
      }
    }
    schedule()
    timer = window.setInterval(schedule, 120)
  }

  function wake() {
    if (document.hidden || signal.aborted || !window.AudioContext) return
    if (!context) {
      context = new AudioContext()
      build(context)
    }
    if (context.state !== 'running') void context.resume().catch(() => {})
  }
  canvas.addEventListener('pointerdown', wake, {signal})
  canvas.addEventListener('keydown', e => {
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return
    wake()
    if (e.code !== 'KeyM' && e.code !== 'KeyN') return
    const channel = e.code === 'KeyM' ? 'music' : 'forest'
    state[channel] = (state[channel]! + 3) % 4
    mix()
    const labels = ['off','low','medium','high']
    status.textContent = 'M · Music ' + labels[state.music!] + '     /     N · Forest ' + labels[state.forest!]
    status.style.opacity = '1'
    window.clearTimeout(hide)
    hide = window.setTimeout(() => status.style.opacity = '0', 2100)
  }, {signal})
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) void context?.suspend().catch(() => {})
    else if (context) wake()
  }, {signal})
  if (navigator.userActivation?.hasBeenActive) wake()
  return {
    dispose() {
      window.clearInterval(timer)
      window.clearTimeout(hide)
      status.remove()
      void context?.close().catch(() => {})
    },
  }
}
