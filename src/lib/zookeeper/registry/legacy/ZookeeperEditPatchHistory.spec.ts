import { openMachineTestView } from '@src/lib/kcl/machine/hostTestUtils'
import { ZookeeperEditPatchHistory } from '@src/lib/zookeeper/registry/legacy/ZookeeperEditPatchHistory'
import { createTwoFilesPatch } from 'diff'
import { expect, it, vi } from 'vitest'

vi.mock('@src/lib/boot', () => ({
  app: {},
  useApp: vi.fn(),
  useSingletons: vi.fn(),
}))

const original = '@settings(kclVersion = 3.0)\nheight = 42'
const before = original.replace('42', '10')
const projectPath = '/project'
const activeFilePath = '/project/main.kcl'

async function savedEdit(after: string) {
  const opened = await openMachineTestView('streamed', original, {
    sourcePath: activeFilePath,
  })
  const model = opened.owner.model
  const editor = opened.view.editor
  const history = new ZookeeperEditPatchHistory(model, {
    readFile: async () => new TextEncoder().encode(after),
  })
  const write = {
    activeFilePath,
    projectPath,
    exchangeId: 0,
    patch: {
      run_id: 'edit',
      changed_files: [
        {
          path: 'main.kcl',
          status: 'modified' as const,
          diff: createTwoFilesPatch('a/main.kcl', 'b/main.kcl', before, after),
        },
      ],
    },
  }
  model.updateCodeEditor(before)
  await history.begin(write)
  model.updateCodeEditor(after, {
    shouldAddToHistory: false,
    shouldWriteToDisk: false,
  })
  await history.complete({
    ...write,
    activeFileDeleted: false,
    activeFileRequestedCode: after,
    requestIsCurrent: () => true,
  })
  model.scheduleCurrentCodeExecution(false)
  return {
    model,
    editor,
    history,
    owner: opened.owner,
    dispose: opened.dispose,
  }
}

it.each([
  { edit: 'adding a stem', after: before + '\nstemLength = 20mm' },
  { edit: 'changing a dimension', after: before.replace('10', '20') },
])(
  'keeps Modeling and Undo in sync when $edit finishes saving before the reply ends',
  async ({ after }) => {
    const { model, editor, history, dispose } = await savedEdit(after)
    try {
      const changes: string[] = []
      editor.subscribe((update) => {
        if (update.docChanged) changes.push(update.state.doc.toString())
      })
      const execute = vi
        .spyOn(model, 'executeCode')
        .mockResolvedValue(undefined)
      history.finishPending()
      await model.flushPendingEditorExecution()
      expect(model.code).toBe(after)
      expect(editor.contents.peek()).toBe(after)
      expect(changes).toEqual([])
      expect(execute).toHaveBeenCalledWith(after, {})

      model.undo()
      expect(model.code).toBe(before)
      model.undo()
      expect(model.code).toBe(original)
      model.redo()
      model.redo()
      expect(model.code).toBe(after)
      expect(editor.contents.peek()).toBe(after)
    } finally {
      await dispose()
    }
  }
)

it('keeps the edit undoable when Modeling remounts before the reply ends', async () => {
  const after = before + '\nstemLength = 20mm'
  const { owner, editor, history, dispose } = await savedEdit(after)
  try {
    await owner.dispose()
    history.finishPending()
    expect(editor.contents.peek()).toBe(after)
    expect(editor.undo()).toBe(true)
    expect(editor.contents.peek()).toBe(before)
    expect(editor.redo()).toBe(true)
    expect(editor.contents.peek()).toBe(after)
  } finally {
    await dispose()
  }
})

it('keeps a newer edit when a delayed Zookeeper reply finishes', async () => {
  const after = before + '\nstemLength = 20mm'
  const { model, editor, history, dispose } = await savedEdit(after)
  try {
    const newer = after + '\nstemRadius = 8mm'
    model.updateCodeEditor(newer)
    history.finishPending()
    expect(model.code).toBe(newer)
    expect(editor.contents.peek()).toBe(newer)
    model.undo()
    expect(model.code).toBe(after)
  } finally {
    await dispose()
  }
})
