// One active execution and one replaceable pending edit. Never feed stale
// Engine results into the native tessellator or field material.
export function mountLive(present) {
  const panel = document.createElement('details')
  panel.style.cssText =
    'position:fixed;top:8px;left:8px;background:white;font:13px system-ui;padding:4px'
  const status = document.createElement('summary')
  status.textContent = 'Edit KCL'
  const editor = document.createElement('textarea')
  editor.setAttribute('aria-label', 'KCL source')
  editor.rows = 22
  editor.cols = 64
  panel.append(status, editor)
  document.body.append(panel)
  let mode = 'field',
    revision = 0,
    running = false,
    pending,
    active
  const obsolete = { status: 'superseded' }
  async function drain() {
    if (running) {
      return
    }
    running = true
    while (pending) {
      const edit = pending
      active = new AbortController()
      pending = null
      try {
        const begin = performance.now()
        const { payload, ...engine } = await window.runKcl({
          revision: edit.revision,
          source: edit.source,
          mode: edit.mode,
        })
        const received = performance.now()
        if (edit.revision !== revision) {
          edit.resolve(obsolete)
          continue
        }
        if (engine.revision !== revision || engine.mode !== edit.mode) {
          throw Error('Mismatched response')
        }
        if (engine.error) {
          throw Error(`${engine.error.kind} ${engine.error.message}`)
        }
        if (edit.mode === 'field' && engine.nativeSolids !== 0) {
          throw Error('Native solid leak')
        }
        const bytes = Uint8Array.fromBase64(payload)
        if (bytes.length !== engine.bytes) {
          throw Error('Truncated preview')
        }
        const ready = performance.now()
        const render = await present(
          `revision ${revision}`,
          edit.mode === 'native' ? bytes : null,
          bytes,
          edit.revision,
          active.signal
        )
        const end = performance.now()
        if (revision !== edit.revision) {
          edit.resolve(obsolete)
          continue
        }
        performance.mark(`preview-done-${revision}`)
        status.textContent = 'Edit KCL'
        edit.resolve({
          ...engine,
          status: 'ok',
          queueMs: begin - edit.start,
          receiveMs: received - edit.start,
          bindingMs: received - begin - engine.workerRoundTripMs,
          base64Ms: ready - received,
          base64Bytes: payload.length,
          prepareMs: render.prepareMs,
          submitMs: ready - edit.start + render.submittedMs,
          completeMs: end - edit.start,
        })
      } catch (error) {
        if (edit.revision !== revision) {
          edit.resolve(obsolete)
          continue
        }
        status.textContent = 'Preview failed · previous view retained'
        edit.resolve({ status: 'error', revision, message: String(error) })
      } finally {
        active = undefined
      }
    }
    running = false
  }
  function enqueue(start) {
    revision++
    performance.mark(`preview-edit-${revision}`, { startTime: start })
    status.textContent = 'Updating…'
    pending?.resolve(obsolete)
    active?.abort()
    const last = new Promise((resolve) => {
      pending = { source: editor.value, mode, revision, start, resolve }
    })
    void drain()
    return last
  }
  editor.addEventListener('input', () => enqueue(performance.now()))
  window.editKcl = (source, nextMode) => {
    mode = nextMode
    const start = performance.now()
    editor.value = source
    return enqueue(start)
  }
  window.addEventListener(
    'pagehide',
    () => {
      revision++
      active?.abort()
      pending?.resolve(obsolete)
      pending = null
    },
    { once: true }
  )
}
