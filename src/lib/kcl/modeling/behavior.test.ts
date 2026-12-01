import { effect, signal } from '@preact/signals-core'
import { expect, expectTypeOf, it, vi } from 'vitest'
import {
  createModelingBehavior,
  type ModelingBehavior,
  type ModelingBehaviorFactory,
} from '@src/lib/kcl/modeling/behavior'
import type {
  ModelingViewContext,
  ModelingRuntimeState,
} from '@src/lib/kcl/registry/contract'
import {
  modelingTestContext,
  modelingBehaviorTestContext,
} from '@src/lib/kcl/modeling/testContext'

function behavior() {
  return {
    selection: signal<ModelingBehavior['selection']['value']>({
      items: signal([]),
      canClear: signal(false),
      clear: vi.fn(),
    }),
    presentation: signal<ModelingBehavior['presentation']['value']>({
      Component: () => null,
      pickingEnabled: signal(true),
      defaultPlanes: signal({ xy: false, xz: false, yz: false }),
      attachCommands: () => () => {},
    }),
    error: signal<Error | undefined>(undefined),
    closeDialog: vi.fn(),
    dispose: vi.fn(async () => {}),
  } satisfies ModelingBehavior
}

it('publishes the chosen behavior’s live controls and releases them when the view closes', async () => {
  const view = modelingTestContext()
  const backend = behavior()
  const context = modelingBehaviorTestContext(view.context)
  const provider = { create: vi.fn(async () => backend) }
  const host = createModelingBehavior(context, provider)
  let stopObserving = () => {}
  try {
    await vi.waitFor(() =>
      expect(host.presentation.peek()).toBe(backend.presentation.peek())
    )
    expect(provider.create).toHaveBeenCalledExactlyOnceWith(context)
    expect(host.selection.peek()).toBe(backend.selection.peek())
    const failure = new Error('A modeling operation failed')
    backend.error.value = failure
    expect(host.error.peek()).toBe(failure)
    host.closeDialog()
    expect(backend.closeDialog).toHaveBeenCalledOnce()
    let disposalFromObserver: Promise<void> | undefined
    stopObserving = effect(() => {
      if (!host.presentation.value) disposalFromObserver = host.dispose()
    })
    const closing = host.dispose()
    expect(disposalFromObserver).toBe(closing)
    expect(host.dispose()).toBe(closing)
    expect(host.presentation.peek()).toBeUndefined()
    expect(host.selection.peek()).toBeUndefined()
    host.closeDialog()
    expect(backend.closeDialog).toHaveBeenCalledOnce()
    await closing
    expect(backend.dispose).toHaveBeenCalledOnce()
  } finally {
    stopObserving()
    await host.dispose()
    view.dispose()
  }
})

it('waits for late setup and its cleanup without ever publishing controls after the view closes', async () => {
  const view = modelingTestContext()
  const backend = behavior()
  const setup = Promise.withResolvers<ModelingBehavior>()
  const cleanup = Promise.withResolvers<undefined>()
  backend.dispose.mockReturnValue(cleanup.promise)
  const provider = { create: vi.fn(() => setup.promise) }
  const host = createModelingBehavior(
    modelingBehaviorTestContext(view.context),
    provider
  )
  const presentationChanged = vi.fn()
  const stopObserving = effect(() => {
    presentationChanged(host.presentation.value)
  })
  try {
    await vi.waitFor(() => expect(provider.create).toHaveBeenCalledOnce())
    const closing = host.dispose()
    expect(host.dispose()).toBe(closing)
    let closed = false
    void closing.then(() => {
      closed = true
    })
    setup.resolve(backend)
    await vi.waitFor(() => expect(backend.dispose).toHaveBeenCalledOnce())
    expect(closed).toBe(false)
    expect(presentationChanged).not.toHaveBeenCalledWith(
      backend.presentation.peek()
    )
    host.closeDialog()
    expect(backend.closeDialog).not.toHaveBeenCalled()
    expect(host.selection.peek()).toBeUndefined()
    cleanup.resolve(undefined)
    await closing
    expect(closed).toBe(true)
  } finally {
    setup.resolve(backend)
    cleanup.resolve(undefined)
    stopObserving()
    await host.dispose()
    view.dispose()
  }
})

it('does not start setup if the view closes before the creation callback runs', async () => {
  const view = modelingTestContext()
  const provider = { create: vi.fn(async () => behavior()) }
  const host = createModelingBehavior(
    modelingBehaviorTestContext(view.context),
    provider
  )
  try {
    await host.dispose()
    expect(provider.create).not.toHaveBeenCalled()
    expect(host.presentation.peek()).toBeUndefined()
  } finally {
    await host.dispose()
    view.dispose()
  }
})

it.each(['throws', 'rejects'] as const)(
  'reports the error when setup %s without retrying',
  async (failureMode) => {
    const view = modelingTestContext()
    const failure = new Error('Behavior could not open')
    const provider = {
      create: vi.fn<ModelingBehaviorFactory['create']>(() => {
        if (failureMode === 'throws') throw failure
        return Promise.reject(failure)
      }),
    }
    const host = createModelingBehavior(
      modelingBehaviorTestContext(view.context),
      provider
    )
    try {
      await vi.waitFor(() => expect(host.error.peek()).toBe(failure))
      expect(host.presentation.peek()).toBeUndefined()
      expect(host.selection.peek()).toBeUndefined()
      await expect(host.dispose()).resolves.toBeUndefined()
      expect(provider.create).toHaveBeenCalledOnce()
    } finally {
      await host.dispose()
      view.dispose()
    }
  }
)

it('returns the same failed cleanup promise without disposing the behavior twice', async () => {
  const view = modelingTestContext()
  const backend = behavior()
  const failure = new Error('Cleanup failed')
  backend.dispose.mockRejectedValue(failure)
  const host = createModelingBehavior(
    modelingBehaviorTestContext(view.context),
    { create: async () => backend }
  )
  try {
    await vi.waitFor(() =>
      expect(host.presentation.peek()).toBe(backend.presentation.peek())
    )
    const closing = host.dispose()
    await expect(closing).rejects.toBe(failure)
    expect(host.dispose()).toBe(closing)
    expect(backend.dispose).toHaveBeenCalledOnce()
    expect(host.presentation.peek()).toBeUndefined()
  } finally {
    await host.dispose().catch(() => {})
    view.dispose()
  }
})

it('keeps machine and lifetime controls out of the published view contract', () => {
  expectTypeOf<ModelingViewContext>().not.toHaveProperty('machine')
  expectTypeOf<ModelingViewContext>().not.toHaveProperty('behavior')
  expectTypeOf<ModelingViewContext['session']>().not.toHaveProperty('dispose')
  expectTypeOf<ModelingViewContext['interactions']>().not.toHaveProperty(
    'observe'
  )
  expectTypeOf<ModelingViewContext['interactions']>().not.toHaveProperty(
    'dispose'
  )
  type Scene = NonNullable<ModelingViewContext['session']['resource']['value']>
  expectTypeOf<Scene>().not.toHaveProperty('machineInput')
  expectTypeOf<Scene>().not.toHaveProperty('sceneInfra')
  expectTypeOf<Scene['runtime']>().not.toHaveProperty('nativeContextHost')
  expectTypeOf<Scene['runtime']>().not.toHaveProperty('dispose')
  expectTypeOf<Scene['runtime']>().toEqualTypeOf<ModelingRuntimeState>()
  expectTypeOf<ModelingRuntimeState>().not.toHaveProperty('execute')
  expectTypeOf<ModelingRuntimeState>().not.toHaveProperty('borrowModel')

  // TypeScript checks these writes; expectTypeOf does not execute the function.
  expectTypeOf((runtime: ModelingRuntimeState) => {
    // @ts-expect-error Contributions cannot publish execution progress.
    runtime.executing.value = true
    // @ts-expect-error Contributions cannot replace the runtime's signals.
    runtime.executionRevision = signal(1)
  }).returns.toBeVoid()
})
