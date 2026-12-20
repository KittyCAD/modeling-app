/**
 * Local Keeper adapter for execution and optional screenshot inspection.
 * Backend mode is fixed at construction. Exact properties and boundaries
 * remain the native provider's responsibility.
 */
export function createLocalKeeperTool({
  worker,
  render,
  mode = 'native',
  frame,
}) {
  if (!['native', 'hybrid', 'field'].includes(mode))
    throw new Error('Invalid local execution mode')
  let revision = 0
  let busy = false

  return async function evaluate(request) {
    const {
      source,
      snapshotViews = [],
      physicalProperties,
      exportFormat,
    } = request
    if (busy) throw new Error('Overlapping local tool executions')
    if ('mode' in request) throw new Error('Local execution mode is fixed')
    if (physicalProperties?.length || exportFormat)
      throw new Error(
        'This request requires the native provider for properties or exports'
      )
    if (
      typeof source !== 'string' ||
      !source.length ||
      !Array.isArray(snapshotViews) ||
      snapshotViews.some((view) => typeof view !== 'string' || !view.length)
    )
      throw new Error(
        'Replayed execution requires KCL and valid snapshot views'
      )

    busy = true
    const started = performance.now()
    const rev = ++revision
    try {
      const snapshot = snapshotViews.length > 0
      const { bounds, padding } = (snapshot ? frame?.() : undefined) ?? {}
      const { payload, ...engine } = await worker.run({
        revision: rev,
        mode,
        source,
        snapshot,
        views: snapshotViews,
        bounds,
        padding,
      })
      if (engine.revision !== rev) throw new Error('Stale local Engine result')
      if (mode === 'field' && engine.nativeSolids !== 0)
        throw new Error('Native solids built in field arm')
      const finish = (result) => ({
        ...result,
        engine,
        elapsedMs: performance.now() - started,
      })
      if (engine.error) {
        if (engine.bytes !== 0)
          throw new Error('Failed execution returned a snapshot')
        return finish({
          ok: false,
          revision: rev,
          error: engine.error,
          images: [],
        })
      }
      if (!snapshot) {
        if (engine.bytes !== 0)
          throw new Error('Execution-only request returned a snapshot')
        return finish({ ok: true, revision: rev, images: [] })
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
        (!response.error &&
          (response.images.length !== snapshotViews.length ||
            response.images.some(
              (image, index) => image.view !== snapshotViews[index]
            )))
      )
        throw new Error('Incorrect snapshot revision or view order')
      if (response.error && response.images.length)
        throw new Error('Failed render returned images')
      return finish({ ok: !response.error, ...response })
    } finally {
      busy = false
    }
  }
}
