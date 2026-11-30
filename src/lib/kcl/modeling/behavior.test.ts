import { computed, signal } from '@preact/signals-core'
import { Registry, provide, slot } from 'plankton'
import { expect, expectTypeOf, it, vi } from 'vitest'
import {
  createModelingBehavior,
  type ModelingBehavior,
} from '@src/lib/kcl/modeling/behavior'
import {
  modelingBehaviorService,
  type ModelingViewContext,
  type ModelingRuntimeState,
} from '@src/lib/kcl/registry/contract'
import {
  modelingTestContext,
  modelingBehaviorTestContext,
} from '@src/lib/kcl/modeling/testContext'

function behavior(): ModelingBehavior {
  return {
    selection: signal({
      items: signal([]),
      canClear: signal(false),
      clear: vi.fn(),
    }),
    presentation: signal({
      Component: () => null,
      pickingEnabled: signal(true),
      defaultPlanes: signal({ xy: false, xz: false, yz: false }),
      attachCommands: () => () => {},
    }),
    error: signal(undefined),
    closeDialog: vi.fn(),
    dispose: vi.fn(async () => {}),
  }
}

it('replaces the contributed implementation only after its previous owner finishes cleanup', async () => {
  const view = modelingTestContext()
  const registry = new Registry()
  const first = behavior()
  const second = behavior()
  const cleanup = Promise.withResolvers<undefined>()
  vi.mocked(first.dispose).mockImplementation(() => cleanup.promise)
  const replacement = { create: vi.fn(async () => second) }
  const implementation = slot([
    provide(modelingBehaviorService, { create: async () => first }),
  ])
  await registry.configure([implementation])
  const host = createModelingBehavior(
    () => modelingBehaviorTestContext(view.context),
    computed(() => registry.optional(modelingBehaviorService))
  )
  try {
    await vi.waitFor(() =>
      expect(host.presentation.peek()).toBe(first.presentation.peek())
    )
    host.closeDialog()
    expect(first.closeDialog).toHaveBeenCalledOnce()
    expect(host.selection.peek()).toBe(first.selection.peek())
    await registry.replace(implementation, [
      provide(modelingBehaviorService, replacement),
    ])
    expect(host.presentation.peek()).toBeUndefined()
    await vi.waitFor(() => expect(first.dispose).toHaveBeenCalledOnce())
    expect(replacement.create).not.toHaveBeenCalled()
    cleanup.resolve(undefined)
    await vi.waitFor(() =>
      expect(host.presentation.peek()).toBe(second.presentation.peek())
    )
    host.closeDialog()
    expect(second.closeDialog).toHaveBeenCalledOnce()
    expect(host.presentation.peek()).toBe(second.presentation.peek())
    expect(first.closeDialog).toHaveBeenCalledOnce()
  } finally {
    cleanup.resolve(undefined)
    await host.dispose()
    await registry.dispose()
    view.dispose()
  }
})

it('disposes a late acquisition after withdrawal without publishing its controls', async () => {
  const view = modelingTestContext()
  const registry = new Registry()
  const acquired = behavior()
  const pending = Promise.withResolvers<ModelingBehavior>()
  const provider = { create: vi.fn(() => pending.promise) }
  const implementation = slot([provide(modelingBehaviorService, provider)])
  await registry.configure([implementation])
  const host = createModelingBehavior(
    () => modelingBehaviorTestContext(view.context),
    computed(() => registry.optional(modelingBehaviorService))
  )
  try {
    await vi.waitFor(() => expect(provider.create).toHaveBeenCalledOnce())
    await registry.replace(implementation, [])
    const closing = host.dispose()
    expect(host.dispose()).toBe(closing)
    pending.resolve(acquired)
    await closing
    host.closeDialog()
    expect(acquired.dispose).toHaveBeenCalledOnce()
    expect(acquired.closeDialog).not.toHaveBeenCalled()
    expect(host.presentation.peek()).toBeUndefined()
    expect(host.selection.peek()).toBeUndefined()
  } finally {
    pending.resolve(acquired)
    await host.dispose()
    await registry.dispose()
    view.dispose()
  }
})

it('reports failed acquisition and can use a later provider', async () => {
  const view = modelingTestContext()
  const registry = new Registry()
  const failure = new Error('Behavior could not open')
  const implementation = slot([
    provide(modelingBehaviorService, {
      create: async () => Promise.reject(failure),
    }),
  ])
  await registry.configure([implementation])
  const host = createModelingBehavior(
    () => modelingBehaviorTestContext(view.context),
    computed(() => registry.optional(modelingBehaviorService))
  )
  try {
    await vi.waitFor(() => expect(host.error.peek()).toBe(failure))
    const next = behavior()
    await registry.replace(implementation, [
      provide(modelingBehaviorService, { create: async () => next }),
    ])
    await vi.waitFor(() =>
      expect(host.presentation.peek()).toBe(next.presentation.peek())
    )
    expect(host.error.peek()).toBeUndefined()
  } finally {
    await host.dispose()
    await registry.dispose()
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
