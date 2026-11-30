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
    enter: vi.fn(async () => {}),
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
    await host.enter('sketch')
    expect(first.enter).toHaveBeenCalledWith('sketch')
    expect(host.selection.peek()).toBe(first.selection.peek())
    await registry.replace(implementation, [
      provide(modelingBehaviorService, replacement),
    ])
    expect(host.presentation.peek()).toBeUndefined()
    await vi.waitFor(() => expect(first.dispose).toHaveBeenCalledOnce())
    expect(replacement.create).not.toHaveBeenCalled()
    cleanup.resolve(undefined)
    await host.enter('circle')
    expect(second.enter).toHaveBeenCalledWith('circle')
    expect(host.presentation.peek()).toBe(second.presentation.peek())
    expect(first.enter).toHaveBeenCalledOnce()
  } finally {
    cleanup.resolve(undefined)
    await host.dispose()
    await registry.dispose()
    view.dispose()
  }
})

it('disposes a late acquisition after withdrawal without publishing it or accepting commands', async () => {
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
    const command = host.enter('sketch')
    const closing = host.dispose()
    expect(host.dispose()).toBe(closing)
    pending.resolve(acquired)
    await Promise.all([closing, command])
    expect(acquired.dispose).toHaveBeenCalledOnce()
    expect(acquired.enter).not.toHaveBeenCalled()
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
    await host.enter('sketch')
    expect(host.error.peek()).toBeUndefined()
    expect(next.enter).toHaveBeenCalledWith('sketch')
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
})
