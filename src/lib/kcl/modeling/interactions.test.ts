import { signal } from '@preact/signals-core'
import { expect, it, vi } from 'vitest'
import {
  createModelingInteractions,
  type ModelingInteractionSession,
} from '@src/lib/kcl/modeling/interactions'
import { modelingTestContext } from '@src/lib/kcl/modeling/testContext'

function interaction(
  id: string,
  exit?: () => Promise<void>
): ModelingInteractionSession {
  return {
    id,
    selection: { items: signal([]), canClear: signal(false), clear: vi.fn() },
    defaultPlanes: signal({ xy: false, xz: false, yz: false }),
    exit,
  }
}

it('keeps the default Modeling context active when exit is requested', async () => {
  const view = modelingTestContext()
  const host = createModelingInteractions(() => view.context, signal([]))
  const modeling = interaction('kcl.modeling')
  try {
    expect(host.active.peek()).toBeUndefined()
    host.observe(modeling)
    await host.exit()
    expect(host.active.peek()).toBe(modeling)
    expect(host.busy.peek()).toBe(false)
    host.dispose()
    host.observe(modeling)
    expect(host.active.peek()).toBeUndefined()
  } finally {
    host.dispose()
    view.dispose()
  }
})

it('waits for Sketch to publish Modeling before switching context and contributed views', async () => {
  const view = modelingTestContext()
  const exited = Promise.withResolvers<undefined>()
  const exit = vi.fn(() => exited.promise)
  const sketch = interaction('kcl.sketch', exit)
  const modeling = interaction('kcl.modeling')
  const disposeView = vi.fn()
  const host = createModelingInteractions(
    () => view.context,
    signal([
      {
        id: 'sketch-overlay',
        matches: (_context, session) => session.id === 'kcl.sketch',
        create: () => ({ Component: () => null, dispose: disposeView }),
      },
    ])
  )
  try {
    host.observe(sketch)
    const leaving = host.exit()
    expect(host.exit()).toBe(leaving)
    expect(host.active.peek()).toBe(sketch)
    expect(host.busy.peek()).toBe(true)
    await vi.waitFor(() => expect(exit).toHaveBeenCalledOnce())
    host.observe(modeling)
    expect(host.views.peek()).toEqual([])
    expect(disposeView).toHaveBeenCalledOnce()
    // Completion belongs to the old Sketch context. It must not clear the
    // Modeling context's current activity or selection.
    host.observe(modeling, true)
    exited.resolve(undefined)
    await leaving
    expect(host.active.peek()).toBe(modeling)
    expect(host.busy.peek()).toBe(true)
    host.observe(modeling)
    expect(host.busy.peek()).toBe(false)
  } finally {
    exited.resolve(undefined)
    host.dispose()
    view.dispose()
  }
})

it('does not exit a replaced context when its exit callback has not started', async () => {
  const view = modelingTestContext()
  const host = createModelingInteractions(() => view.context, signal([]))
  const exit = vi.fn(async () => {})
  const modeling = interaction('kcl.modeling')
  try {
    host.observe(interaction('kcl.sketch', exit))
    const leaving = host.exit()
    host.observe(modeling)
    await leaving
    expect(exit).not.toHaveBeenCalled()
    expect(host.active.peek()).toBe(modeling)
    expect(host.busy.peek()).toBe(false)
  } finally {
    host.dispose()
    view.dispose()
  }
})

it('withdraws context views on disposal without requesting interaction exit', async () => {
  const view = modelingTestContext()
  const exit = vi.fn(async () => {})
  const disposeView = vi.fn()
  const host = createModelingInteractions(
    () => view.context,
    signal([
      {
        id: 'sketch-overlay',
        matches: () => true,
        create: () => ({ Component: () => null, dispose: disposeView }),
      },
    ])
  )
  try {
    host.observe(interaction('kcl.sketch', exit))
    const leaving = host.exit()
    host.dispose()
    await leaving
    await host.exit()
    expect(host.active.peek()).toBeUndefined()
    expect(host.views.peek()).toEqual([])
    expect(host.busy.peek()).toBe(false)
    expect(disposeView).toHaveBeenCalledOnce()
    expect(exit).not.toHaveBeenCalled()
  } finally {
    host.dispose()
    view.dispose()
  }
})

it('reports a failed exit while keeping the current context available for retry', async () => {
  const view = modelingTestContext()
  const host = createModelingInteractions(() => view.context, signal([]))
  const failure = new Error('Sketch cleanup failed')
  const sketch = interaction('kcl.sketch', async () => {
    throw failure
  })
  try {
    host.observe(sketch)
    await expect(host.exit()).rejects.toBe(failure)
    expect(host.error.peek()).toBe(failure)
    expect(host.active.peek()).toBe(sketch)
    expect(host.busy.peek()).toBe(false)
  } finally {
    host.dispose()
    view.dispose()
  }
})
