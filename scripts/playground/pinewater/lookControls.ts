const controls = new Set([
  'KeyW',
  'KeyE',
  'KeyG',
  'KeyB',
  'KeyA',
  'KeyS',
  'KeyD',
  'ShiftLeft',
  'ShiftRight',
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
  'Space',
  'Enter',
])

export function isGameKey(e: KeyboardEvent) {
  return !e.ctrlKey && !e.metaKey && !e.altKey && controls.has(e.code)
}

export function isChatToggle(
  e: Pick<KeyboardEvent, 'key' | 'shiftKey' | 'metaKey' | 'ctrlKey' | 'altKey'>
) {
  return e.key === 'Tab' && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey
}

// A cursor warp can report hundreds of pixels in one sample. Never interpret
// an absolute cursor position, including a recenter event, as locked motion.
export function lockedMovement(dx: number, dy: number) {
  return { x: Math.abs(dx) <= 256 ? dx : 0, y: Math.abs(dy) <= 128 ? dy : 0 }
}

/** Confirm capture before hiding the cursor. A replaced frame can lose user activation. */
export function bindMouseLook(
  canvas: HTMLCanvasElement,
  signal: AbortSignal,
  change: (active: boolean) => void,
  rotate: (dx: number, dy: number) => void,
  interact: () => void,
  openChat: (resumeLook: boolean) => void,
  enabled = () => true
) {
  const events = { signal }
  let mode: 'idle' | 'pending' | 'locked' | 'resume' | 'retry' | 'fallback' =
    'idle'
  let attempt = 0
  let legacyRequest = false
  let anchor: { x: number; y: number } | undefined
  let edgeSpeed = 0
  let hint: HTMLDivElement | undefined

  function clearHint() {
    hint?.remove()
    hint = undefined
  }

  function release() {
    ++attempt
    const wasLooking = mode === 'locked' || mode === 'fallback'
    mode = 'idle'
    edgeSpeed = 0
    anchor = undefined
    clearHint()
    if (document.pointerLockElement === canvas) document.exitPointerLock()
    if (wasLooking) change(false)
  }

  function awaitGesture(resuming = false) {
    if (mode !== 'pending') return
    mode = resuming ? 'resume' : 'retry'
    // The browser may require a new gesture inside this particular frame.
    // Never treat that gesture as a pick or a cast.
    if (!hint) {
      hint = document.createElement('div')
      hint.setAttribute('role', 'status')
      hint.dataset.playLookHint = ''
      canvas.after(hint)
    }
    hint.textContent = resuming
      ? 'Click or move with WASD to resume mouse look'
      : 'Click again in a moment to resume mouse look'
  }

  function confirm() {
    if (document.pointerLockElement !== canvas) return
    if (mode === 'locked') return
    if (mode !== 'pending' || signal.aborted || !enabled()) {
      document.exitPointerLock()
      return
    }
    mode = 'locked'
    clearHint()
    change(true)
  }

  async function capture(id: number, raw: boolean): Promise<void> {
    legacyRequest = false
    try {
      const result = raw
        ? canvas.requestPointerLock({ unadjustedMovement: true })
        : canvas.requestPointerLock()
      // Older implementations only dispatch pointerlockchange/error.
      if (result === undefined) {
        legacyRequest = true
        return
      }
      await result
      if (id === attempt || mode === 'idle') confirm()
    } catch (error) {
      if (id !== attempt || mode !== 'pending') return
      if (
        raw &&
        error instanceof DOMException &&
        error.name === 'NotSupportedError'
      ) {
        return capture(id, false)
      }
      awaitGesture()
    }
  }

  function start(at?: { x: number; y: number }) {
    if (signal.aborted || !enabled() || mode === 'pending') return
    if (mode === 'locked' && document.pointerLockElement === canvas) return
    canvas.focus({ preventScroll: true })
    if (typeof canvas.requestPointerLock !== 'function') {
      mode = 'fallback'
      anchor = at
      change(true)
      return
    }
    mode = 'pending'
    // A new sandbox has never received a gesture. A speculative lock here
    // always fails in Chromium and counts against its request limit. A
    // previously locked document can still resume immediately after chat.
    if (!at && navigator.userActivation?.hasBeenActive === false) {
      awaitGesture(true)
      return
    }
    void capture(++attempt, true)
  }

  canvas.addEventListener(
    'mousedown',
    (e) => {
      if (e.button !== 0) return
      if (
        mode === 'fallback' ||
        (mode === 'locked' && document.pointerLockElement === canvas)
      ) {
        return interact()
      }
      if (mode === 'locked') release()
      start({ x: e.clientX, y: e.clientY })
    },
    events
  )

  document.addEventListener(
    'mousemove',
    (e) => {
      if (mode === 'locked' && document.pointerLockElement === canvas) {
        const { x, y } = lockedMovement(e.movementX, e.movementY)
        if (x || y) rotate(x, y)
        return
      }
      if (mode !== 'fallback') return
      // Some hosts forward only client coordinates and set both movement values to zero.
      const x = e.clientX
      const y = e.clientY
      const previous = anchor
      anchor = { x, y }
      if (!previous) return
      const dx = x - previous.x
      const dy = y - previous.y
      if (!dx && !dy) return
      rotate(dx, dy)
      const rect = canvas.getBoundingClientRect()
      const edge = Math.min(rect.width * 0.1, 56)
      const distance = Math.min(x - rect.left, rect.right - x)
      edgeSpeed =
        distance < edge && edge > 0
          ? Math.sign(x - rect.left - rect.width / 2) *
            Math.min(1, 1 - distance / edge)
          : 0
    },
    events
  )
  canvas.addEventListener(
    'keydown',
    (e) => {
      // After a world swap the next movement gesture can restore capture
      // without interrupting walking. Escape, blur or Tab cancels this intent.
      if (
        mode === 'resume' &&
        !e.repeat &&
        isGameKey(e) &&
        /^(Key[WASD]|Arrow)/.test(e.code)
      ) {
        start()
        return
      }
      const toggle = isChatToggle(e)
      if (!toggle && !(mode !== 'idle' && e.key === 'Escape')) return
      e.preventDefault()
      e.stopPropagation()
      if (e.repeat) return
      const wasLooking = mode !== 'idle'
      release()
      if (toggle) openChat(wasLooking)
    },
    events
  )
  document.addEventListener(
    'pointerlockchange',
    () => {
      if (document.pointerLockElement === canvas) confirm()
      else if (mode === 'locked') release()
    },
    events
  )
  document.addEventListener(
    'pointerlockerror',
    () => {
      if (legacyRequest) awaitGesture()
    },
    events
  )
  document.addEventListener(
    'mouseleave',
    () => {
      edgeSpeed = 0
    },
    events
  )
  canvas.addEventListener('blur', release, events)
  window.addEventListener('blur', release, events)
  signal.addEventListener('abort', release, { once: true })
  return {
    start,
    release,
    update: (dt: number) => {
      if (edgeSpeed) rotate(edgeSpeed * dt * 800, 0)
    },
  }
}
