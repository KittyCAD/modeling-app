/**
 * Local execution/screenshot adapter used by the deterministic Keeper replay.
 * A caller must explicitly opt in to field mode. The adapter supports only
 * screenshots and leaves exact properties or boundary export to the caller's
 * native provider.
 */
export function createLocalKeeperTool({ worker, render, allowField = false }) {
  let revision = 0
  let busy = false

  return async function evaluate({
    source,
    snapshotViews,
    bounds,
    padding = 0,
    mode = 'native',
    physicalProperties,
    exportFormat,
  }) {
    if (busy) throw new Error('Overlapping local tool executions')
    if (mode !== 'native' && (mode !== 'field' || !allowField))
      throw new Error('Local field execution requires explicit opt-in')
    if (physicalProperties?.length || exportFormat)
      throw new Error(
        'This request requires the native provider for properties or exports'
      )
    if (typeof source !== 'string' || !source.length || !snapshotViews?.length)
      throw new Error(
        'Replayed execution requires KCL and named snapshot views'
      )

    busy = true
    const started = performance.now()
    const rev = ++revision
    try {
      const { payload, ...engine } = await worker.run({
        revision: rev,
        mode,
        source,
      })
      if (engine.revision !== rev) throw new Error('Stale local Engine result')
      if (mode === 'field' && engine.nativeSolids !== 0)
        throw new Error('Native solids built in field arm')
      if (engine.error) {
        return {
          ok: false,
          revision: rev,
          error: engine.error,
          images: [],
          elapsedMs: performance.now() - started,
          engine,
        }
      }
      if (!(engine.bytes > 0)) throw new Error('Empty local Engine snapshot')
      const response = await render({
        mode,
        payload,
        revision: rev,
        views: snapshotViews,
        bounds,
        padding,
      })
      if (
        response.revision !== rev ||
        response.images.length !== snapshotViews.length ||
        response.images.some(
          (image, index) => image.view !== snapshotViews[index]
        )
      )
        throw new Error('Incorrect snapshot revision or view order')
      return {
        ok: true,
        ...response,
        engine,
        elapsedMs: performance.now() - started,
      }
    } finally {
      busy = false
    }
  }
}
