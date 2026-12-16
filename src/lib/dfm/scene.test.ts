import type { ModelingCmd, OkModelingCmdResponse } from '@kittycad/lib'
import { signal } from '@preact/signals-core'
import { expect, test, vi } from 'vitest'
import { bindDfmSource } from '@src/lib/dfm/source'
import { sceneFocus } from '@src/lib/dfm/scene'
import type { ModelingSceneAccess } from '@src/lib/kcl/registry/contract'
import type {
  SceneSelection,
  SelectionModel,
} from '@src/lib/kcl/scene/selection'

function sceneFixture() {
  const model = signal<SelectionModel | null>({
    sceneId: Symbol(),
    executionId: Symbol(),
  })
  const dialogOpen = signal(false)
  const displayed = signal<readonly SceneSelection[]>([])
  let selected: string[] = []
  const send = vi.fn(async (cmd: ModelingCmd) => {
    let response: OkModelingCmdResponse
    if (cmd.type === 'select_entity') {
      selected = cmd.entities.flatMap((ref) =>
        ref.type === 'face' ? [ref.face_id] : []
      )
      response = { type: 'select_entity', data: {} }
    } else if (cmd.type === 'select_clear') {
      selected = []
      response = { type: 'select_clear', data: {} }
    } else if (cmd.type === 'select_get') {
      response = { type: 'select_get', data: { entity_ids: selected } }
    } else if (cmd.type === 'scene_get_entity_ids') {
      response = { type: 'scene_get_entity_ids', data: { entity_ids: [[]] } }
    } else {
      throw new Error(cmd.type)
    }
    return {
      success: true,
      resp: { type: 'modeling', data: { modeling_response: response } },
    }
  })
  const scene = {
    isConnected: () => true,
    selection: { model, displayed, dialogOpen },
    commands: {
      sendSceneCommand: ({ cmd }: { cmd: ModelingCmd }) => send(cmd),
    },
  } as unknown as ModelingSceneAccess
  return { scene, model, displayed, send, dialogOpen }
}

test('clears report highlight when the report becomes stale on the displayed model', async () => {
  const { scene, model, displayed, send } = sceneFixture()
  const selected = { type: 'face', face_id: 'viewer-face' } as const
  displayed.value = [{ model: model.peek()!, reference: selected }]
  let current = true
  const focus = sceneFocus(scene, () => current)
  await focus.focus(['report-face'])
  current = false
  await focus.clearFocus()
  expect(send.mock.calls.map(([cmd]) => cmd)).toEqual([
    {
      type: 'select_entity',
      entities: [{ type: 'face', face_id: 'report-face' }],
    },
    { type: 'select_get' },
    { type: 'select_entity', entities: [selected] },
  ])
})

test('leaves a newer viewport pick or a replacement model alone', async () => {
  const { scene, model, send } = sceneFixture()
  const focus = sceneFocus(scene, () => true)
  await focus.focus(['report-face'])
  await send({
    type: 'select_entity',
    entities: [{ type: 'face', face_id: 'picked-face' }],
  })
  send.mockClear()
  await focus.clearFocus()
  expect(send.mock.calls.map(([cmd]) => cmd.type)).toEqual(['select_get'])

  await focus.focus(['report-face'])
  send.mockClear()
  model.value = { sceneId: model.peek()!.sceneId, executionId: Symbol() }
  await focus.clearFocus()
  expect(send).not.toHaveBeenCalled()
})

test('restores a completed review only for its captured model and context', async () => {
  const { scene, send } = sceneFixture()
  let current = true
  const openArea = bindDfmSource(
    scene,
    'fixture-token',
    'https://api.test',
    () => current
  )
  const source = openArea()
  const { signal } = new AbortController()
  const publish = vi.fn()
  expect(source.cachedReview?.()).toBeUndefined()
  await source.review(signal, publish)
  expect(publish).toHaveBeenCalledWith([])
  expect(openArea().cachedReview?.()).toEqual([])
  expect(send).toHaveBeenCalledTimes(1)

  current = false
  expect(source.cachedReview?.()).toBeUndefined()
  expect(await source.review(signal, publish)).toBeInstanceOf(Error)
  expect(send).toHaveBeenCalledTimes(1)
})

test('keeps a report highlight owned by another pane', async () => {
  const { scene, send } = sceneFixture()
  const first = sceneFocus(scene, () => true)
  const second = sceneFocus(scene, () => true)
  await first.focus(['first-face'])
  await second.focus(['second-face'])
  send.mockClear()
  await first.clearFocus()
  expect(send).not.toHaveBeenCalled()
  await second.clearFocus()
  expect(send.mock.calls.map(([cmd]) => cmd.type)).toEqual([
    'select_get',
    'select_clear',
  ])
})

test('reports a blocked selection while a modeling dialog owns the viewport', async () => {
  const { scene, dialogOpen, send } = sceneFixture()
  dialogOpen.value = true
  await expect(
    sceneFocus(scene, () => true).focus(['report-face'])
  ).rejects.toThrow('cannot accept')
  expect(send).not.toHaveBeenCalled()
})
