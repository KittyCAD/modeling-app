import { createActor, fromPromise, waitFor } from 'xstate'
import { expect, it, vi, onTestFinished } from 'vitest'
vi.mock('@src/lib/boot', () => ({
  app: {},
  useApp: vi.fn(),
  useSingletons: vi.fn(),
}))
import { modelingMachine } from '@src/machines/modelingMachine'
import { buildTheWorldAndNoEngineConnection } from '@src/unitTestUtils'

it.each(['scene', 'document'] as const)(
  'waits for both legacy sketch cleanup tasks when %s finishes first',
  async (first) => {
    const scene = Promise.withResolvers<undefined>()
    const document = Promise.withResolvers<undefined>()
    const machine = modelingMachine.provide({
      actors: {
        sketchExit: fromPromise(async () => {
          await scene.promise
        }),
        'AST-undo-startSketchOn': fromPromise(() => document.promise),
      },
      actions: {
        'restore modeling camera controls': () => {},
        'reset client scene mouse handlers': () => {},
        'hide default planes': () => {},
      },
    })
    const world = await buildTheWorldAndNoEngineConnection()
    world.sceneInfra.renderer.forceContextLoss = vi.fn()
    onTestFinished(() => {
      world.kclManager.close()
      world.rustContext.destroy()
      world.sceneInfra.dispose()
      world.settingsActor.stop()
      world.commandBarActor.stop()
    })
    const input = { ...world, wasmInstance: world.instance }
    const initial = createActor(machine, { input }).getSnapshot()
    const actor = createActor(machine, {
      input,
      snapshot: machine.resolveState({
        value: { Sketch: { SketchIdle: 'scene drawn' } },
        context: initial.context,
      }),
    }).start()
    try {
      actor.send({ type: 'Cancel' })
      const completed = first === 'scene' ? scene : document
      const pending = first === 'scene' ? document : scene
      completed.resolve(undefined)
      await completed.promise
      await Promise.resolve(undefined)
      expect(actor.getSnapshot().matches('Sketch')).toBe(true)
      pending.resolve(undefined)
      await waitFor(actor, (snapshot) => snapshot.matches('idle'), {
        timeout: 1000,
      })
    } finally {
      scene.resolve(undefined)
      document.resolve(undefined)
      actor.stop()
    }
  }
)
