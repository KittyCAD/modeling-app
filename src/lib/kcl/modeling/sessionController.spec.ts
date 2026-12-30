import { beforeAll, expect, it, vi } from 'vitest'
import { buildTheWorldAndNoEngineConnection } from '@src/unitTestUtils'
import { sceneControls } from '@src/lib/kcl/scene/controls'
import { createModelingSession } from '@src/lib/kcl/modeling/sessionController'

let world: Awaited<ReturnType<typeof buildTheWorldAndNoEngineConnection>>
beforeAll(async () => {
  world = await buildTheWorldAndNoEngineConnection()
})

function setup() {
  const {
    kclManager,
    engineCommandManager,
    rustContext,
    machineManager,
    instance,
    commandBarActor,
  } = world
  const setPlanes = vi.fn()
  const session = createModelingSession(
    {
      geometry: kclManager,
      sketchModel: kclManager,
      fields: kclManager,
      selectionEditor: kclManager,
      results: kclManager,
      sketchDocument: kclManager,
      captureOutput: () => () => true,
      output: kclManager,
      engineCommandManager,
      rustContext,
      machineManager,
      wasmInstance: instance,
      isCommandOpen: () => !commandBarActor.getSnapshot().matches('Closed'),
    },
    {
      controls: {
        ...sceneControls({ fields: kclManager, engineCommandManager }),
        restoreScene: vi.fn(),
        setPlanes,
      },
    }
  )
  return { session, setPlanes }
}

it('finishes publishing each phase before handling a command from a subscriber', async () => {
  const { session } = setup()
  session.send({ type: 'Artifact graph emptied' })
  session.phase.subscribe((phase) => {
    if (phase === 'showingPlanes')
      session.send({ type: 'Artifact graph populated' })
  })
  const seen: string[] = []
  session.phase.subscribe((phase) => seen.push(phase))
  const ready = session.until((phase) => phase === 'showingPlanes')
  session.start()
  await ready
  expect(seen).toEqual(['idle', 'showingPlanes', 'idle'])
  session.stop()
})
it('discards queued and late input and releases pending waits when setup is cancelled', async () => {
  const { session, setPlanes } = setup()
  session.send({ type: 'Artifact graph emptied' })
  const closed = session.until((phase) => phase === 'sketching')
  session.stop()
  session.start()
  session.send({ type: 'Artifact graph populated' })
  session.stop()
  await closed
  expect(session.phase.peek()).toBe('stopped')
  expect(setPlanes).not.toHaveBeenCalled()
})
