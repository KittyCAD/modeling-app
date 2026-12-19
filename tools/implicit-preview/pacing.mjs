import assert from 'node:assert/strict'

export function pacingOverrides(env) {
  const flags = {
    'frame-limit': '--disable-frame-rate-limit',
    'gpu-vsync': '--disable-gpu-vsync',
  }
  const disabled = env.UNPACED
    ? Object.keys(flags)
    : (env.PACING_DISABLE || '').split(',').filter(Boolean)
  assert.ok(disabled.every((name) => Object.hasOwn(flags, name)))
  return { disabled, args: disabled.map((name) => flags[name]) }
}

// Opt-in diagnostics for the live fixture. Observe its existing animation
// requests without adding a continuous requestAnimationFrame loop.
export function installPacingMonitor() {
  const request = window.requestAnimationFrame.bind(window)
  let measurement
  const state = () => ({
    atMs: performance.now(),
    visibility: document.visibilityState,
    focused: document.hasFocus(),
  })
  for (const kind of ['visibilitychange', 'focus', 'blur']) {
    window.addEventListener(
      kind,
      () => {
        measurement?.changes.push({ kind, ...state() })
      },
      true
    )
  }
  window.requestAnimationFrame = (callback) =>
    request((timestamp) => {
      if (measurement && measurement.frames.at(-1)?.timestamp !== timestamp) {
        measurement.frames.push({ timestamp, callbackMs: performance.now() })
      }
      callback(timestamp)
    })
  window.beginPacingSample = () => {
    measurement = { start: state(), frames: [], changes: [] }
  }
  window.endPacingSample = () => {
    const sample = measurement
    measurement = undefined
    return { ...sample, end: state() }
  }
}
