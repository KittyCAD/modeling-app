import { projectFsManager } from '@src/lang/std/fileSystemManager'
import { assertParse } from '@src/lang/wasm'
import { activateSceneEntityAtPoint } from '@src/lib/kcl/scene/activateEntity'
import { sendQueryEntityTypeWithPointFromSceneClick } from '@src/lib/kcl/scene/picking'
import { buildModelingMachineInput } from '@src/unitTestUtils'
import { afterEach, assert, expect, it, vi } from 'vitest'

vi.mock('@src/lib/kcl/scene/picking', () => ({
  sendQueryEntityTypeWithPointFromSceneClick: vi.fn(),
}))

afterEach(() => vi.restoreAllMocks())

it('only edits viewport notes from the active file at matching offsets', async () => {
  const input = await buildModelingMachineInput()
  const { kclManager, rustContext, wasmInstance, commandBarActor } = input
  const main = `@settings(kclVersion = 3.0)
import width from "part.kcl"
side = gdt::note(note = "in main")`
  const part = `@settings(kclVersion = 3.0)
export width = 12.5mm + 25mm
side = gdt::note(note = "in part")`
  vi.spyOn(projectFsManager, 'readFile').mockImplementation(
    vi.fn().mockResolvedValue(Buffer.from(part))
  )
  vi.spyOn(projectFsManager, 'exists').mockResolvedValue(true)
  kclManager.path = '/project/main.kcl'
  kclManager.updateCodeEditor(main, {
    shouldExecute: false,
    shouldWriteToDisk: false,
  })
  const ast = assertParse(main, wasmInstance)
  const result = await rustContext.executeMock(ast, {}, kclManager.path, false)
  kclManager.adoptExecution(main, ast, result)
  const notes = [...result.artifactGraph.values()].filter(
    (a) => a.type === 'gdtAnnotation'
  )
  const local = notes.find((a) => a.codeRef.range[2] === 0)
  const imported = notes.find((a) => a.codeRef.range[2] !== 0)
  assert(local && imported)
  expect(imported.codeRef.range.slice(0, 2)).toEqual(
    local.codeRef.range.slice(0, 2)
  )
  const send = vi.spyOn(commandBarActor, 'send').mockImplementation(() => {})
  const clickNote = async (id: string) => {
    vi.mocked(sendQueryEntityTypeWithPointFromSceneClick).mockResolvedValueOnce(
      {
        reference: { type: 'annotation', annotation_id: id },
      }
    )
    await activateSceneEntityAtPoint(
      { clientX: 0, clientY: 0 },
      document.body,
      {
        ...input,
        send: vi.fn(),
        acceptsInput: () => true,
      }
    )
  }
  await clickNote(imported.id)
  expect(send).not.toHaveBeenCalled()
  await clickNote(local.id)
  expect(send).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      data: expect.objectContaining({
        argDefaultValues: expect.objectContaining({ note: 'in main' }),
      }),
    })
  )
})
