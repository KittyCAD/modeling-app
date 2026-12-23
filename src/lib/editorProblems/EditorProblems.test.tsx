import { MemoryRouter } from 'react-router-dom'
import { Text } from '@codemirror/state'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { EditorProblems } from '@src/lib/editorProblems/EditorProblems'
import { signal } from '@preact/signals-core'
import { render, screen, waitFor, fireEvent, act } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Registry, contribute, provide, slot } from 'plankton'
import { it, expect, vi } from 'vitest'
import { diagnosticSources } from '@src/lib/editorProblems/registry/contract'
import problems from '@src/lib/editorProblems/registry'
import editorsExtension from '@src/lib/editors/registry'
import {
  editorsService,
  workspaceAreasFacet,
} from '@src/lib/editors/registry/contract'
import { requireSuccess } from '@src/lib/editors/testViews'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import { createProjectSessionService } from '@src/lib/projectSession/next/session'
import { testFileOperations } from '@src/lib/fileSystem/testScheduler'
import { StatusBar } from '@src/lib/statusBar/StatusBar'
import { statusBarGlobalItemsFacet } from '@src/lib/statusBar/registry/contract'
import { createArrangement, leaves } from '@src/lib/workspaces/layout'
import { area } from '@src/lib/workspaces/presets'

it('reveals missing Code, selects the error and offers searchable recovery while providers change', async () => {
  await using registry = new Registry()
  const projects = createProjectSessionService(testFileOperations)
  const user = userEvent.setup()
  const draft = vi.fn()
  const error = {
    from: 4,
    to: 7,
    severity: 'error',
    message: 'Invalid size',
  } as const
  const warning = {
    from: 0,
    to: 3,
    severity: 'warning',
    message: 'Unused',
  } as const
  const clean = signal(false)
  const lint = signal(false)
  const suggestion = {
    ...warning,
    message: 'Identifiers should be lowerCamelCase',
    severity: 'info',
  } as const
  const source = slot([
    contribute(diagnosticSources, () => ({
      kind: 'execution' as const,
      read: () => [error, warning],
    })),
  ])
  await registry.configure([
    editorsExtension,
    problems,
    source,
    provide(projectSessionService, projects),
    contribute(diagnosticSources, () => ({
      kind: 'language' as const,
      read: () =>
        lint.value
          ? [
              suggestion,
              {
                ...suggestion,
                severity: 'hint' as const,
                message: 'Part of the error backtrace',
              },
            ]
          : clean.value
            ? []
            : [warning, { ...error, message: 'Short error' }],
    })),
    contribute(workspaceAreasFacet, () => ({
      id: 'chat',
      scope: 'project' as const,
      label: 'Chat',
      icon: 'sparkles' as const,
      Component: () => null,
      fixer: { priority: -1, fix: draft },
    })),
  ])
  const opening = projects.openProject({
    metadata: { title: 'Part', readWriteAccess: true },
    contents: { path: '/one', name: 'one', children: [] },
  })
  const editors = registry.required(editorsService)
  const editor = requireSuccess(
    editors.openEditor('/one/main.kcl', 'abc\nbad', opening)
  )
  const active = requireSuccess(editors.createAreaGroup(editor))
  const arrangement = createArrangement({
    id: 'test',
    label: 'Test',
    defaultScope: 'project',
    defaultVersion: 1,
    layout: area('chat', 'project'),
  })
  const workspace = {
    tabId: 'file',
    arrangement,
    opening,
    active,
    areas: registry.get(workspaceAreasFacet),
    companions: [],
  }
  const bar = (selected = true) => (
    <StatusBar
      workspace={{ ...workspace, active: selected ? active : undefined }}
      globalItems={registry.get(statusBarGlobalItemsFacet)}
      localItems={[]}
    />
  )
  const mounted = render(bar(false), { wrapper: MemoryRouter })
  try {
    expect(screen.queryByRole('button', { name: /error/ })).toBeNull()
    mounted.rerender(bar())
    const button = screen.getByRole('button', {
      name: /1 error, 1 warning.*Fix in Text Editor/,
    })
    await user.hover(button)
    const preview = await screen.findByRole('tooltip')
    expect(preview).toHaveTextContent('Line 2, column 1')
    expect(preview).toHaveTextContent('Invalid size')
    expect(preview).toHaveTextContent('Unused')
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('tooltip')).toBeNull()
    await user.click(button)
    expect(leaves(arrangement.get()).map((a) => a.areaId)).toContain(
      'editors.code'
    )
    const view = active.codeView.peek()!
    mounted.container.append(view.dom)
    await waitFor(() =>
      expect(
        view.state.sliceDoc(
          view.state.selection.main.from,
          view.state.selection.main.to
        )
      ).toBe('bad')
    )
    fireEvent.contextMenu(button)
    const search = screen.getByRole('combobox', { name: 'Fix in' })
    await user.type(search, 'cha')
    expect(screen.queryByRole('option', { name: /Text Editor/ })).toBeNull()
    await user.click(screen.getByRole('option', { name: /Chat/ }))
    expect(draft).toHaveBeenCalledWith(
      expect.objectContaining({ group: active, problems: [error, warning] })
    )
    await act(() => registry.replace(source, []))
    fireEvent.focus(button)
    const updated = await screen.findByRole('tooltip')
    expect(updated).toHaveTextContent('Short error')
    expect(updated).not.toHaveTextContent('Invalid size')
    fireEvent.contextMenu(button)
    expect(screen.getByRole('combobox', { name: 'Fix in' })).toBeVisible()
    act(() => {
      clean.value = true
    })
    expect(button).toBeDisabled()
    expect(button).not.toHaveAccessibleName(/informational/)
    act(() => {
      lint.value = true
    })
    expect(button).toHaveAccessibleName(
      /0 errors, 0 warnings, 1 informational message/
    )
    await user.hover(button)
    const info = await screen.findByRole('tooltip')
    expect(info).toHaveTextContent('Identifiers should be lowerCamelCase')
    expect(info).not.toHaveTextContent('Part of the error backtrace')
    act(() => {
      lint.value = false
    })
    expect(button).not.toHaveAccessibleName(/informational/)
    act(() => {
      clean.value = false
    })
    expect(screen.queryByRole('combobox', { name: 'Fix in' })).toBeNull()
    const other = requireSuccess(
      editors.openEditor('/one/other.kcl', 'other', opening)
    )
    const locked = requireSuccess(editors.createAreaGroup(other))
    const pinned = area('locked', 'file', 'editors.code')
    arrangement.set(pinned)
    arrangement.fileLocks.lock(pinned, opening, locked)
    await user.click(button)
    expect(leaves(arrangement.get())).toHaveLength(2)
    expect(arrangement.reveal.peek()?.placementId).not.toBe('locked')
    expect(
      arrangement.fileLocks.get(opening, 'locked', 'editors.code')?.view
    ).toBe(locked)
    const compact = (id: string) => (
      <EditorProblems
        workspace={workspace}
        editors={editors}
        reports={registry.observe(diagnosticSources)}
        compact={area('here', 'file', id)}
      />
    )
    mounted.rerender(compact('modeling'))
    const badge = screen.getByRole('button', { name: /Fix in Text Editor/ })
    fireEvent.contextMenu(badge)
    expect(screen.queryByRole('combobox')).toBeNull()
    const model = area('here', 'file', 'modeling')
    arrangement.set(model)
    arrangement.fileLocks.lock(model, opening, active)
    await user.click(badge)
    expect(leaves(arrangement.get()).map((a) => a.areaId)).toContain(
      'editors.code'
    )
    const target = leaves(arrangement.get()).find(
      (item) => item.areaId === 'editors.code'
    )!
    expect(
      arrangement.fileLocks.get(opening, target.id, target.areaId)?.view
    ).toBe(active)
    const collapsed = area('here', 'file', 'editors.code', true)
    arrangement.set(collapsed)
    mounted.rerender(
      <EditorProblems
        workspace={workspace}
        editors={editors}
        reports={registry.observe(diagnosticSources)}
        compact={collapsed}
      />
    )
    await user.click(
      screen.getByRole('button', { name: /^Text Editor.*Fix in Text Editor/ })
    )
    expect(arrangement.reveal.peek()?.placementId).toBe('here')
    expect(leaves(arrangement.get())[0].collapsed).toBe(false)
    mounted.rerender(compact('chat'))
    await user.click(screen.getByRole('button', { name: /Fix in Chat/ }))
    expect(draft).toHaveBeenCalledTimes(2)
    act(() => {
      clean.value = true
    })
    expect(screen.queryByRole('button', { name: /error/ })).toBeNull()
  } finally {
    mounted.unmount()
  }
})

it('keeps the importer open while selecting the failing range in a reusable locked editor', async () => {
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
  await using registry = new Registry()
  const user = userEvent.setup()
  const source = '// π\nvalue = missing'
  const path = '/one/broken.kcl'
  const readFile = vi.fn(async () => new TextEncoder().encode(source))
  const projects = createProjectSessionService({
    readFile,
    writeFile: vi.fn(async () => {}),
  })
  const origin = {
    path,
    doc: Text.of(source.split('\n')),
    from: source.indexOf('missing'),
    to: source.length,
  }
  await registry.configure([
    editorsExtension,
    problems,
    provide(projectSessionService, projects),
    contribute(diagnosticSources, () => ({
      kind: 'execution' as const,
      read: () => [
        {
          from: 0,
          to: 6,
          severity: 'error' as const,
          message: 'Missing name\n\nBacktrace:\nimport broken.kcl',
          origin,
        },
      ],
    })),
  ])
  const opening = projects.openProject({
    metadata: { title: 'Part', readWriteAccess: true },
    contents: {
      path: '/one',
      name: 'one',
      children: [{ path, name: 'broken.kcl', children: null }],
    },
  })
  const editors = registry.required(editorsService)
  const importer = requireSuccess(
    editors.openEditor(
      '/one/main.kcl',
      'import value from "broken.kcl"',
      opening
    )
  )
  const active = requireSuccess(editors.createAreaGroup(importer))
  const arrangement = createArrangement({
    id: 'test',
    label: 'Test',
    defaultScope: 'project',
    defaultVersion: 1,
    layout: area('main', 'file', 'editors.code'),
  })
  const workspace = {
    tabId: 'file',
    arrangement,
    opening,
    active,
    areas: registry.get(workspaceAreasFacet),
    companions: [],
  }
  const mounted = render(
    <StatusBar
      workspace={workspace}
      globalItems={registry.get(statusBarGlobalItemsFacet)}
      localItems={[]}
    />,
    { wrapper: MemoryRouter }
  )
  try {
    const button = screen.getByRole('button', { name: /Fix in Text Editor/ })
    await user.hover(button)
    const panel = await screen.findByRole('tooltip')
    expect(panel).toHaveTextContent('broken.kcl')
    expect(panel).toHaveTextContent('Line 2, column 9')
    expect(panel).toHaveTextContent('Backtrace: import broken.kcl')
    fireEvent.contextMenu(button)
    await user.click(screen.getByRole('option', { name: /Text Editor/ }))
    await waitFor(() => expect(leaves(arrangement.get())).toHaveLength(2))
    const id = arrangement.reveal.peek()!.placementId
    const lock = arrangement.fileLocks.get(opening, id, 'editors.code')!
    expect(lock.view.editor.src.peek()).toBe(path)
    expect(
      arrangement.fileLocks.get(opening, 'main', 'editors.code')
    ).toBeUndefined()
    expect(editors.areaToReveal.peek()).toBeUndefined()
    const view = lock.view.codeView.peek()!
    mounted.container.append(view.dom)
    await waitFor(() =>
      expect(
        view.state.sliceDoc(
          view.state.selection.main.from,
          view.state.selection.main.to
        )
      ).toBe('missing')
    )
    await user.click(button)
    expect(leaves(arrangement.get())).toHaveLength(2)
    expect(arrangement.reveal.peek()?.placementId).toBe(id)
    expect(readFile).toHaveBeenCalledTimes(1)
  } finally {
    mounted.unmount()
  }
})
