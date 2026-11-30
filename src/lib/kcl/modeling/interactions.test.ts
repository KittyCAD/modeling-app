import { signal } from '@preact/signals-core'
import { expect, it, vi } from 'vitest'
import {
  createModelingInteractions,
  type ModelingInteractionSession,
} from '@src/lib/kcl/modeling/interactions'
import { modelingTestContext } from '@src/lib/kcl/modeling/testContext'

it('delegates interaction entry to the machine and waits for its observed state', async () => {
  const view = modelingTestContext()
  const enterOwned = vi.fn(async () => {})
  const host = createModelingInteractions(
    () => view.context,
    signal([]),
    enterOwned
  )
  const session: ModelingInteractionSession = {
    id: 'kcl.sketch',
    defaultPlanes: signal({ xy: true, xz: true, yz: true }),
    dispose: vi.fn(async () => {}),
  }
  try {
    await host.enter('kcl.sketch.start')
    expect(enterOwned).toHaveBeenCalledWith('kcl.sketch.start')
    expect(host.active.peek()).toBeUndefined()

    host.observe(session, true)
    expect(host.active.peek()).toBe(session)
    expect(host.busy.peek()).toBe(true)
    host.observe(session)
    expect(host.busy.peek()).toBe(false)

    host.dispose()
    host.observe(session)
    await host.enter('kcl.sketch.start')
    expect(host.active.peek()).toBeUndefined()
    expect(enterOwned).toHaveBeenCalledOnce()
  } finally {
    host.dispose()
    view.dispose()
  }
})

it('withdraws interaction views immediately and waits for the machine to finish exiting', async () => {
  const view = modelingTestContext()
  const exited = Promise.withResolvers<undefined>()
  const disposeView = vi.fn()
  const session: ModelingInteractionSession = {
    id: 'kcl.sketch',
    defaultPlanes: signal({ xy: true, xz: true, yz: true }),
    dispose: vi.fn(() => exited.promise),
  }
  const host = createModelingInteractions(
    () => view.context,
    signal([
      {
        id: 'sketch-overlay',
        matches: () => true,
        create: () => ({ Component: () => null, dispose: disposeView }),
      },
    ]),
    vi.fn(async () => {})
  )
  try {
    host.observe(session)
    expect(host.views.peek().map(({ id }) => id)).toEqual(['sketch-overlay'])
    const closing = host.close()
    expect(host.views.peek()).toEqual([])
    expect(disposeView).toHaveBeenCalledOnce()
    expect(host.busy.peek()).toBe(true)
    await vi.waitFor(() => expect(session.dispose).toHaveBeenCalledOnce())
    exited.resolve(undefined)
    await closing
    expect(host.busy.peek()).toBe(false)
    expect(host.active.peek()).toBeUndefined()
  } finally {
    exited.resolve(undefined)
    host.dispose()
    view.dispose()
  }
})
