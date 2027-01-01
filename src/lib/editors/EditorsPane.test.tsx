import { useSignals } from '@preact/signals-react/runtime'
import { EditorsPane } from '@src/lib/editors/EditorsPane'
import editorsExtension from '@src/lib/editors/registry'
import {
  type Editor,
  type EditorsService,
  editorsService,
  workspaceAreasFacet,
} from '@src/lib/editors/registry/contract'
import { codeSurface, requireSuccess } from '@src/lib/editors/testViews'
import { defineEditorArea } from '@src/lib/editors/areas'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { createModelingSourceNavigation } from '@src/lib/kcl/modeling/revealSource'
import { testFileOperations } from '@src/lib/fileSystem/testScheduler'
import { LayoutType } from '@src/lib/layout/types'
import { openSearchPanel } from '@codemirror/search'
import { StateEffect } from '@codemirror/state'
import { showTooltip } from '@codemirror/view'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import {
  factory as defineFactory,
  contribute,
  slot as createSlot,
  Registry,
  type InputOf,
} from 'plankton'
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'

// Panel buttons use navigation helpers; these tests need no application runtime.
vi.mock('@src/lib/paths', () => ({
  PATHS: {
    INDEX: '/',
  },
}))
function FormView({ editor }: { editor: Editor }) {
  useSignals()
  return (
    <textarea
      aria-label="Form buffer"
      value={editor.contents.value}
      onChange={(event) =>
        editor.dispatch({
          changes: {
            from: 0,
            to: editor.state.doc.length,
            insert: event.target.value,
          },
        })
      }
    />
  )
}
const layout = {
  id: 'editors',
  label: 'Editors',
  type: LayoutType.Simple,
  areaType: 'editors',
} as const
describe('EditorsPane', () => {
  const extraViews = createSlot([], Symbol())
  let registry: Registry
  let service: EditorsService
  function openView(src: string, contents: string) {
    const editor = requireSuccess(service.openEditor(src, contents))
    requireSuccess(service.createAreaGroup(editor))
    return editor
  }
  beforeAll(async () => {
    await moduleFsViaModuleImport({
      type: StorageName.NodeFS,
      options: {},
    })
  })
  beforeEach(async () => {
    registry = new Registry()
    await registry.configure([
      editorsExtension,
      defineFactory({
        ...extraViews,
        create: () => ({
          items: [],
        }),
      }),
    ])
    service = registry.required(editorsService)
  })
  afterEach(async () => {
    cleanup()
    await registry.dispose()
  })
  it('keeps a composed character separate from an earlier dimension edit on Undo', () => {
    const editor = openView('/project/main.kcl', 'rib = 4mm\n// touch')
    const view = codeSurface(service, editor)
    view.dispatch({ changes: { from: 6, to: 7, insert: '8' } })

    // Firefox can finish the composition before CodeMirror reports its first change.
    fireEvent.compositionStart(view.contentDOM)
    fireEvent.compositionEnd(view.contentDOM)
    view.dispatch({
      changes: { from: view.state.doc.length, insert: 'é' },
      userEvent: 'input.type.compose',
    })

    editor.undo()
    expect(editor.contents.peek()).toBe('rib = 8mm\n// touch')
    editor.redo()
    expect(editor.contents.peek()).toBe('rib = 8mm\n// touché')
  })

  it('shows CodeMirror tooltips outside the pane only while the Code view is mounted', () => {
    const editor = openView('/project/model.kcl', 'extr')
    const view = codeSurface(service, editor)
    const pane = render(<EditorsPane editors={service} layout={layout} />)
    const dom = document.createElement('div')
    view.dispatch({
      effects: StateEffect.appendConfig.of(
        showTooltip.of({
          pos: 0,
          create: () => ({ dom }),
        })
      ),
    })
    expect(document.body).toContainElement(dom)
    expect(pane.container).not.toContainElement(dom)
    pane.unmount()
    expect(dom).not.toBeInTheDocument()
  })

  it('reveals the existing Code view and selects the executed source range', async () => {
    const source = '// résumé\r\nanswer = 42'
    const document = openView('/project/model.kcl', source)
    const code = codeSurface(service, document)
    const other = openView('/project/other.kcl', 'other = 0')
    render(<EditorsPane editors={service} layout={layout} />)
    expect(screen.getByRole('tabpanel')).toContainElement(
      codeSurface(service, other).dom
    )

    const reveal = createModelingSourceNavigation({
      editor: document,
      editors: service,
      projects: undefined,
      files: testFileOperations,
      onDispose: () => {},
    })
    await act(() =>
      reveal({ range: [13, 19, 0], source, isCurrent: () => true })
    )

    expect(screen.getByRole('tabpanel')).toContainElement(code.dom)
    const selection = code.state.selection.main
    expect(code.state.sliceDoc(selection.from, selection.to)).toBe('answer')
    expect(service.areaGroups.peek()).toHaveLength(2)
  })

  it('opens a separate Code tab when the only Code surface belongs to another mode', async () => {
    const source = 'answer = 42'
    const editor = openView('/project/model.kcl', source)
    const first = service.areaGroups.peek()[0]
    const cachedCode = first.codeView.peek()
    const form: InputOf<typeof workspaceAreasFacet> = defineEditorArea({
      id: 'test.form',
      label: 'Form',
      matches: '.kcl',
      Component: FormView,
    })
    await registry.replace(extraViews, [
      contribute(workspaceAreasFacet, () => form),
    ])
    requireSuccess(service.selectArea(first.id, 'test.form'))
    expect(first.codeView.peek()).toBe(cachedCode)
    render(<EditorsPane editors={service} layout={layout} />)
    expect(screen.getByRole('textbox', { name: 'Form buffer' })).toBeVisible()

    const reveal = createModelingSourceNavigation({
      editor,
      editors: service,
      projects: undefined,
      files: testFileOperations,
      onDispose: () => {},
    })
    await act(() => reveal({ range: [0, 6, 0], source, isCurrent: () => true }))

    const views = service.areaGroups.peek()
    expect(views).toHaveLength(2)
    expect(views[1].editor).toBe(editor)
    expect(service.areaState(first).peek().selected?.id).toBe('test.form')
    const code = views[1].codeView.peek()!
    expect(screen.getByRole('tabpanel')).toContainElement(code.dom)
    const selection = code.state.selection.main
    expect(code.state.sliceDoc(selection.from, selection.to)).toBe('answer')
  })

  it('switches contributed surfaces without replacing the buffer, history, or saved view choice', async () => {
    const editor = openView('/project/notes.md', 'original')
    const destroy = vi.spyOn(codeSurface(service, editor), 'destroy')
    const codeArea: InputOf<typeof workspaceAreasFacet> = defineEditorArea({
      id: 'test.form',
      label: 'Form',
      matches: '.md',
      Component: FormView,
    })
    await registry.replace(extraViews, [
      [contribute(workspaceAreasFacet, () => codeArea)],
    ])
    const pane = render(<EditorsPane editors={service} layout={layout} />)
    fireEvent.change(
      screen.getByRole('textbox', {
        name: 'Form buffer',
      }),
      {
        target: {
          value: 'edited in form',
        },
      }
    )
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Mode for notes.md',
      })
    )
    await act(async () => {
      fireEvent.click(
        await screen.findByRole('button', {
          name: 'Text Editor',
        })
      )
    })
    expect(screen.getByRole('tabpanel')).toContainElement(
      codeSurface(service, editor).dom
    )
    expect(codeSurface(service, editor).state.doc.toString()).toBe(
      'edited in form'
    )
    pane.unmount()
    render(<EditorsPane editors={service} layout={layout} />)
    expect(screen.getByRole('tabpanel')).toContainElement(
      codeSurface(service, editor).dom
    )
    act(() => {
      expect(editor.undo()).toBe(true)
    })
    expect(codeSurface(service, editor).state.doc.toString()).toBe('original')
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Mode for notes.md',
      })
    )
    await act(async () => {
      fireEvent.click(
        await screen.findByRole('button', {
          name: 'Form',
        })
      )
    })
    expect(
      screen.getByRole('textbox', {
        name: 'Form buffer',
      })
    ).toHaveValue('original')
    await act(async () => {
      await registry.replace(extraViews, [])
    })
    expect(screen.getByRole('tabpanel')).toContainElement(
      codeSurface(service, editor).dom
    )
    expect(destroy).not.toHaveBeenCalled()
  })
  it('keeps an incomplete regexp instead of restoring the selected text', () => {
    const source = 'markerProfile = 5\nmarkerArea = 6'
    const editor = openView('/project/model.kcl', source)
    const view = codeSurface(service, editor)
    render(<EditorsPane editors={service} layout={layout} />)
    act(() => {
      openSearchPanel(view)
    })
    const find = screen.getByRole('textbox', { name: 'Find' })
    const regexp = screen.getByRole('checkbox', { name: 'regexp' })
    const next = screen.getByRole('button', { name: 'next' })
    fireEvent.click(regexp)
    fireEvent.change(find, { target: { value: 'markerProfile' } })
    fireEvent.keyDown(find, { key: 'Enter', keyCode: 13 })
    const selected = () =>
      view.state.sliceDoc(
        view.state.selection.main.from,
        view.state.selection.main.to
      )
    expect(selected()).toBe('markerProfile')
    fireEvent.change(find, { target: { value: 'markerArea[' } })
    act(() => {
      next.focus()
      next.click()
    })
    expect(find).toHaveValue('markerArea[')
    expect(find).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByText('Invalid regular expression')).toBeVisible()
    expect(next).toBeDisabled()
    expect(screen.getByRole('button', { name: 'replace all' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'close' })).toBeEnabled()
    const replace = screen.getByRole('textbox', { name: 'Replace' })
    replace.focus()
    fireEvent.keyDown(replace, { key: 'Enter', keyCode: 13 })
    expect(find).toHaveValue('markerArea[')
    regexp.focus()
    fireEvent.keyDown(regexp, { key: 'F3', keyCode: 114 })
    expect(find).toHaveValue('markerArea[')
    fireEvent.click(regexp)
    expect(next).toBeEnabled()
    expect(screen.queryByText('Invalid regular expression')).toBeNull()
    fireEvent.click(regexp)
    expect(next).toBeDisabled()
    fireEvent.change(find, { target: { value: 'markerArea' } })
    fireEvent.click(next)
    expect(selected()).toBe('markerArea')
    expect(view.state.doc.toString()).toBe(source)
  })
  it('finds the full dropped query on the first Enter', () => {
    const source = 'markerProfile = 5\nmarkerArea = 6'
    const editor = openView('/project/model.kcl', source)
    const view = codeSurface(service, editor)
    render(<EditorsPane editors={service} layout={layout} />)
    act(() => {
      openSearchPanel(view)
    })
    const find = screen.getByRole('textbox', { name: 'Find' })
    fireEvent.input(find, { target: { value: 'marker' } })
    fireEvent.keyUp(find, { key: 'r' })
    fireEvent.input(find, {
      target: { value: 'markerArea' },
      inputType: 'insertFromDrop',
    })
    fireEvent.keyDown(find, { key: 'Enter', keyCode: 13 })
    const { from, to } = view.state.selection.main
    expect(view.state.sliceDoc(from, to)).toBe('markerArea')
    expect(view.state.doc.toString()).toBe(source)
  })
  it('keeps Code and Form tabs on one document with independent modes', async () => {
    const _editorViewsContribution2: InputOf<typeof workspaceAreasFacet> =
      defineEditorArea({
        id: 'test.form',
        label: 'Form',
        matches: '*',
        Component: FormView,
      })
    await registry.replace(extraViews, [
      [contribute(workspaceAreasFacet, () => _editorViewsContribution2)],
    ])
    const editor = requireSuccess(service.createEditor('original'))
    const code = requireSuccess(service.createAreaGroup(editor, 'editors.code'))
    requireSuccess(service.createAreaGroup(editor, 'test.form'))
    render(<EditorsPane editors={service} layout={layout} />)
    fireEvent.change(
      screen.getByRole('textbox', {
        name: 'Form buffer',
      }),
      {
        target: {
          value: 'from form',
        },
      }
    )
    fireEvent.click(
      screen.getAllByRole('tab', {
        name: 'Untitled',
      })[0]
    )
    expect(screen.getByRole('tabpanel')).toContainElement(
      code.codeView.peek()!.dom
    )
    expect(code.codeView.peek()!.state.doc.toString()).toBe('from form')
    fireEvent.click(
      screen.getAllByRole('tab', {
        name: 'Untitled',
      })[1]
    )
    expect(
      screen.getByRole('textbox', {
        name: 'Form buffer',
      })
    ).toHaveValue('from form')
    fireEvent.click(
      screen.getAllByRole('button', {
        name: 'Close Untitled',
      })[0]
    )
    expect(editor.signal.aborted).toBe(false)
    expect(
      screen.getByRole('textbox', {
        name: 'Form buffer',
      })
    ).toHaveValue('from form')
  })
  it('creates independent unnamed buffers and updates their tabs after naming', () => {
    render(<EditorsPane editors={service} layout={layout} />)
    fireEvent.click(
      screen.getByRole('button', {
        name: 'New editor',
      })
    )
    const first = service.editors.value[0]
    expect(
      screen.getByRole('tab', {
        name: 'Untitled',
      })
    ).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('tabpanel')).toContainElement(
      codeSurface(service, first).dom
    )
    fireEvent.click(
      screen.getByRole('button', {
        name: 'New editor',
      })
    )
    const second = service.editors.value[1]
    expect(second).not.toBe(first)
    act(() => {
      requireSuccess(service.setSource(second.id, '/project/new.md'))
    })
    expect(
      screen.getByRole('tab', {
        name: 'new.md',
      })
    ).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('tabpanel')).toContainElement(
      codeSurface(service, second).dom
    )
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Close Untitled',
      })
    )
    expect(service.editors.value).toEqual([second])
  })
  it('offers an open-editor action even when no editors are open', () => {
    const onOpenEditor = vi.fn()
    render(
      <EditorsPane
        editors={service}
        layout={layout}
        onOpenEditor={onOpenEditor}
      />
    )
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Open editor',
      })
    )
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Open a file',
      })
    )
    expect(onOpenEditor).toHaveBeenCalledTimes(2)
    expect(service.editors.value).toEqual([])
  })
  it('reacts to opening and closing editors, including the empty state', async () => {
    const open = vi.fn()
    render(
      <EditorsPane editors={service} layout={layout} onOpenEditor={open} />
    )
    expect(
      screen.getByRole('heading', {
        level: 2,
      })
    ).toBeVisible()
    let editor: Editor
    await act(async () => {
      editor = openView('/project/main.kcl', '')
    })
    expect(
      screen.getByRole('tab', {
        name: 'main.kcl',
      })
    ).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('tabpanel')).toContainElement(
      codeSurface(service, editor!).dom
    )
    expect(screen.getByRole('tablist')).not.toContainElement(
      screen.getByRole('button', {
        name: 'Open editor',
      })
    )
    const destroy = vi.spyOn(codeSurface(service, editor!), 'destroy')
    await act(async () => {
      fireEvent.click(
        screen.getByRole('button', {
          name: 'Close /project/main.kcl',
        })
      )
    })
    expect(destroy).toHaveBeenCalledOnce()
    expect(
      screen.getByRole('heading', {
        level: 2,
      })
    ).toBeVisible()
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Open editor',
      })
    )
    expect(open).toHaveBeenCalledOnce()
  })
  it('restores both scroll axes when a workspace detaches before cleanup', () => {
    const editor = openView('/project/main.kcl', 'x = 1')
    const scroller = codeSurface(service, editor).scrollDOM
    const pane = <EditorsPane editors={service} layout={layout} />
    const { container, unmount } = render(pane)
    scroller.scrollTop = 450
    scroller.scrollLeft = 70
    fireEvent.scroll(scroller)
    // The workspace removes the portal before the editor cleans up.
    container.remove()
    scroller.scrollTop = 0
    scroller.scrollLeft = 0
    unmount()
    render(pane)
    expect(scroller).toBeInTheDocument()
    expect(scroller.scrollTop).toBe(450)
    expect(scroller.scrollLeft).toBe(70)
  })
  it('switches the same views without losing edits, selection or history', () => {
    const first = openView('/project/main.kcl', '')
    const second = openView('cloud:project/notes.md', '')
    codeSurface(service, first).dispatch({
      changes: {
        from: 0,
        insert: 'saved edit',
      },
      selection: {
        anchor: 3,
      },
    })
    const destroy = vi.spyOn(codeSurface(service, first), 'destroy')
    const { unmount } = render(
      <EditorsPane editors={service} layout={layout} />
    )
    expect(screen.getByRole('tabpanel')).toContainElement(
      codeSurface(service, second).dom
    )
    fireEvent.click(
      screen.getByRole('tab', {
        name: 'main.kcl',
      })
    )
    expect(screen.getByRole('tabpanel')).toContainElement(
      codeSurface(service, first).dom
    )
    fireEvent.click(
      screen.getByRole('tab', {
        name: 'notes.md',
      })
    )
    fireEvent.click(
      screen.getByRole('tab', {
        name: 'main.kcl',
      })
    )
    expect(codeSurface(service, first).state.doc.toString()).toBe('saved edit')
    expect(codeSurface(service, first).state.selection.main.anchor).toBe(3)
    act(() => {
      expect(first.undo()).toBe(true)
    })
    expect(codeSurface(service, first).state.doc.toString()).toBe('')
    unmount()
    expect(destroy).not.toHaveBeenCalled()
    expect(codeSurface(service, first).dom.isConnected).toBe(false)
    expect(service.editors.value).toEqual([first, second])
    render(<EditorsPane editors={service} layout={layout} />)
    fireEvent.click(
      screen.getByRole('tab', {
        name: 'main.kcl',
      })
    )
    expect(screen.getByRole('tabpanel')).toContainElement(
      codeSurface(service, first).dom
    )
  })
  it('keeps a manual tab choice after a reveal and selects its nearest neighbor on close', () => {
    const first = openView('/project/first.kcl', '')
    const second = openView('/project/second.kcl', '')
    openView('/project/third.kcl', '')
    openView('/project/fourth.kcl', '')
    render(<EditorsPane editors={service} layout={layout} />)
    act(() => service.revealArea(service.areaGroups.peek()[0].id))
    const tab = (name: string) => screen.getByRole('tab', { name })
    expect(tab('first.kcl')).toHaveAttribute('aria-selected', 'true')
    fireEvent.click(tab('second.kcl'))
    act(() => {
      service.closeEditor(first.id)
    })
    expect(tab('second.kcl')).toHaveAttribute('aria-selected', 'true')
    act(() => {
      service.closeEditor(second.id)
    })
    expect(tab('third.kcl')).toHaveAttribute('aria-selected', 'true')
  })

  it('keeps selection by editor identity when another tab closes', async () => {
    const first = openView('/project/first.kcl', '')
    const second = openView('/project/second.kcl', '')
    const third = openView('/project/third.kcl', '')
    render(<EditorsPane editors={service} layout={layout} />)
    fireEvent.click(
      screen.getByRole('tab', {
        name: 'second.kcl',
      })
    )
    await act(async () => service.closeEditor(first.id))
    expect(screen.getByRole('tabpanel')).toContainElement(
      codeSurface(service, second).dom
    )
    await act(async () => service.closeEditor(second.id))
    expect(screen.getByRole('tabpanel')).toContainElement(
      codeSurface(service, third).dom
    )
    await act(async () => {
      openView('/project/new.kcl', '')
    })
    expect(
      screen.getByRole('tab', {
        name: 'new.kcl',
      })
    ).toHaveAttribute('aria-selected', 'true')
  })
  it('distinguishes repeated sources and lets Headless UI navigate tabs by keyboard', async () => {
    const first = openView('/project/main.kcl', '')
    const second = openView('/project/main.kcl', '')
    const onClose = vi.fn()
    render(<EditorsPane editors={service} layout={layout} onClose={onClose} />)
    const tabs = screen.getAllByRole('tab', {
      name: 'main.kcl',
    })
    expect(tabs).toHaveLength(2)
    expect(screen.getByRole('tabpanel')).toContainElement(
      codeSurface(service, second).dom
    )
    act(() => tabs[1].focus())
    fireEvent.keyDown(tabs[1], {
      key: 'ArrowLeft',
    })
    expect(tabs[0]).toHaveFocus()
    expect(screen.getByRole('tabpanel')).toContainElement(
      codeSurface(service, first).dom
    )
    await act(async () => {
      fireEvent.keyDown(tabs[0], {
        key: 'Delete',
      })
    })
    expect(service.editors.value).toEqual([second])
    expect(screen.getByRole('tabpanel')).toContainElement(
      codeSurface(service, second).dom
    )
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Close Editors pane',
      })
    )
    expect(onClose).toHaveBeenCalledOnce()
    expect(service.editors.value).toEqual([second])
  })
})
