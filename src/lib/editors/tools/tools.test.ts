import { Effect } from 'effect'
import { runOperation } from '@src/lib/commands/operation'
import { signal } from '@preact/signals-core'
import { createEditorDocument } from '@src/lib/editors/document'
import {
  editorRefactorings,
  editorTools,
} from '@src/lib/editors/tools/registry/contract'
import {
  createAreaTools,
  type ToolSnapshot,
} from '@src/lib/editors/tools/tools'
import { observeService } from '@src/registry/inputs'
import { contribute, factory, provide, Registry, service, slot } from 'plankton'
import { assert, expect, it, vi } from 'vitest'

const list = contribute(editorTools, () => ({
  id: 'list',
  title: 'Bulleted List',
  area: 'markdown',
  refactoring: 'bullets',
  collect: (_, range) => range,
}))
const bullets = contribute(editorRefactorings, () => ({
  id: 'bullets',
  async plan({ source }, end) {
    if (typeof end !== 'number') return new Error('Select paragraphs.')
    return source.slice(0, end).replace(/^(.+)/gm, '- $1') + source.slice(end)
  },
}))

const slideIndex = service<{ end: (snapshot: ToolSnapshot) => number }>(
  'slides.index'
)
const slides = factory({
  dependencies: { index: observeService(slideIndex) },
  create({ index }) {
    return {
      items: [
        contribute(editorTools, () => ({
          id: 'slide',
          title: 'Add Slide',
          area: 'presentation',
          refactoring: 'insert',
          collect: (snapshot) => index.required().end(snapshot),
        })),
        contribute(editorRefactorings, () => ({
          id: 'insert',
          async plan({ source }, end) {
            if (typeof end !== 'number') return new Error('Missing slide.')
            return source.slice(0, end) + '\n---\n' + source.slice(end)
          },
        })),
      ],
    }
  },
})

async function setup(afterEdit?: () => Promise<void>) {
  const document = createEditorDocument('a\n**b**\nc')
  const editor = Object.assign(document.document, {
    id: Symbol(),
    src: signal('file.md'),
    readOnly: signal(false),
    classification: signal(undefined),
  })
  const registry = new Registry()
  const provider = slot([bullets])
  const end = vi.fn((snapshot: ToolSnapshot) => snapshot.source.length)
  await registry.configure([
    list,
    provider,
    slides,
    provide(slideIndex, { end }),
  ])
  const selection = signal(0)
  const bind = (area: string) =>
    createAreaTools(
      {
        tools: registry.observe(editorTools),
        refactorings: registry.observe(editorRefactorings),
      },
      { editor, area, areaId: Symbol(), selection, afterEdit }
    )
  const markdown = bind('markdown')
  const presentation = bind('presentation')
  return {
    registry,
    provider,
    end,
    editor,
    markdown,
    presentation,
    selection,
    close: document.dispose,
    dispose: async () => {
      document.dispose()
      await registry.dispose()
    },
  }
}

it('previews independent tools in sibling Areas and rejects the older preview after a single undoable commit', async () => {
  const f = await setup()
  try {
    const list = await f.markdown.preview('list', 7)
    assert(!(list instanceof Error))
    expect(list.after).toBe('- a\n- **b**\nc')
    expect(list.edit.documentChanges[0]).toMatchObject({
      textDocument: { version: list.version },
      edits: [
        { range: { start: { line: 0, character: 0 } }, newText: '- ' },
        { range: { start: { line: 1, character: 0 } }, newText: '- ' },
      ],
    })
    expect(f.end).not.toHaveBeenCalled()
    const slide = await f.presentation.preview('slide')
    assert(!(slide instanceof Error))
    expect(slide.after).toBe('a\n**b**\nc\n---\n')
    expect(f.end).toHaveBeenCalledWith(
      expect.objectContaining({
        areaId: f.presentation.areaId,
        editorId: f.editor.id,
      })
    )
    expect(f.editor.contents.peek()).toBe(list.before)
    expect(await runOperation(list.apply)).toBeUndefined()
    expect(f.editor.contents.peek()).toBe(list.after)
    expect(f.editor.undo()).toBe(true)
    expect(f.editor.contents.peek()).toBe(list.before)
    expect(await runOperation(slide.apply)).toBeInstanceOf(Error)
    expect(await runOperation(list.apply)).toBeInstanceOf(Error)
  } finally {
    await f.dispose()
  }
})

it.each([
  'cancel',
  'close Area',
  'close Editor',
  'change file',
  'change selection',
  'lose write access',
  'replace provider',
] as const)('revokes a preview on %s', async (change) => {
  const f = await setup()
  try {
    const result = await f.markdown.preview('list', 1)
    assert(!(result instanceof Error))
    switch (change) {
      case 'cancel':
        result.cancel()
        break
      case 'close Area':
        f.markdown.dispose()
        break
      case 'close Editor':
        f.close()
        break
      case 'change file':
        f.editor.src.value = 'other.md'
        f.editor.src.value = 'file.md'
        break
      case 'change selection':
        f.selection.value++
        break
      case 'lose write access':
        f.editor.readOnly.value = true
        f.editor.readOnly.value = false
        break
      case 'replace provider':
        await f.registry.replace(f.provider, [])
        break
    }
    expect(await runOperation(result.apply)).toBeInstanceOf(Error)
    expect(f.editor.contents.peek()).toBe(result.before)
  } finally {
    await f.dispose()
  }
})

it('prepares a lazy editor operation and rejects a stale commit', async () => {
  const f = await setup()
  try {
    const operation = f.markdown.operation('list')
    const edit = await Effect.runPromise(operation.prepare(7))
    expect(f.editor.contents.peek()).toBe('a\n**b**\nc')
    f.selection.value++
    expect(await runOperation(edit)).toBeInstanceOf(Error)
    const fresh = await Effect.runPromise(operation.prepare(7))
    await Effect.runPromise(fresh)
    expect(f.editor.contents.peek()).toBe('- a\n- **b**\nc')
    expect(await runOperation(fresh)).toBeInstanceOf(Error)
  } finally {
    await f.dispose()
  }
})

it('returns the exact committed edit while retaining its undo entry', async () => {
  const f = await setup()
  try {
    const receipt = await f.markdown.runWithReceipt('list', 7)
    assert(!(receipt instanceof Error))
    expect(receipt).toEqual({
      src: 'file.md',
      version: 0,
      before: 'a\n**b**\nc',
      after: '- a\n- **b**\nc',
      changed: true,
    })
    expect(f.editor.undo()).toBe(true)
    expect(f.editor.contents.peek()).toBe(receipt.before)
  } finally {
    await f.dispose()
  }
})

it('cancels an in-flight command plan without changing the document', async () => {
  const f = await setup()
  try {
    const entered = Promise.withResolvers<undefined>()
    const release = Promise.withResolvers<string>()
    await f.registry.replace(f.provider, [
      contribute(editorRefactorings, () => ({
        id: 'bullets',
        async plan() {
          entered.resolve(undefined)
          return release.promise
        },
      })),
    ])
    const controller = new AbortController()
    const pending = f.markdown.runWithReceipt('list', 7, controller.signal)
    await entered.promise
    controller.abort()
    expect(await pending).toBeInstanceOf(Error)
    release.resolve('late edit')
    await Promise.resolve()
    expect(f.editor.contents.peek()).toBe('a\n**b**\nc')
    expect(f.editor.undo()).toBe(false)
    expect(
      await f.markdown.runWithReceipt('list', 7, controller.signal)
    ).toBeInstanceOf(Error)
  } finally {
    await f.dispose()
  }
})

it('reports an edit that committed before cancellation', async () => {
  const committed = Promise.withResolvers<undefined>()
  const release = Promise.withResolvers<undefined>()
  const f = await setup(async () => {
    committed.resolve(undefined)
    await release.promise
  })
  try {
    const controller = new AbortController()
    const pending = f.markdown.runWithReceipt('list', 7, controller.signal)
    await committed.promise
    controller.abort()
    release.resolve(undefined)
    const receipt = await pending
    assert(!(receipt instanceof Error))
    expect(receipt.changed).toBe(true)
    expect(f.editor.contents.peek()).toBe(receipt.after)
  } finally {
    await f.dispose()
  }
})
