import { createProjectSessionService } from '@src/lib/projectSession/next/session'
import { signal } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { AreaMenu } from '@src/lib/workspaces/AreaMenu'
import { ReduceMotionContext } from '@src/lib/settings/ReduceMotionContext'
import { WorkspaceHost } from '@src/lib/workspaces/WorkspaceHost'
import { createArrangement, type Layout } from '@src/lib/workspaces/layout'
import { createWorkspaceTabs } from '@src/lib/workspaces/tabs'
import { area } from '@src/lib/workspaces/presets'
import type { AreaContribution } from '@src/lib/workspaces/registry/contract'

afterEach(cleanup)
afterEach(() => vi.restoreAllMocks())

const areas: AreaContribution[] = [
  {
    scope: 'global',
    id: 'welcome',
    label: 'Welcome',
    icon: 'person',
    Component: () => (
      <>
        <AreaMenu>
          <button>Start tour</button>
        </AreaMenu>
        Getting started
      </>
    ),
  },
  {
    scope: 'global',
    id: 'usage',
    label: 'Usage',
    icon: 'logs',
    Component: () => (
      <>
        <AreaMenu>
          <button>Refresh</button>
        </AreaMenu>
        API calls
      </>
    ),
  },
  {
    scope: 'project',
    id: 'files',
    label: 'Files',
    icon: 'folder',
    Component: () => null,
  },
]
function Example({
  direction = 'horizontal',
}: {
  direction?: 'horizontal' | 'vertical'
}) {
  const [layout, update] = useState<Layout>({
    kind: 'split',
    id: 'root',
    direction,
    sizes: [40, 60],
    children: [area('welcome', 'global'), area('usage', 'global')],
  })
  return (
    <WorkspaceHost
      layout={layout}
      update={update}
      areas={areas}
      context={{ scope: 'global' }}
    />
  )
}

it('animates only the Area that opens, keeping the initial layout still', async () => {
  const user = userEvent.setup()
  const animate = vi.spyOn(HTMLElement.prototype, 'animate')
  render(<Example />)
  await user.click(screen.getByRole('button', { name: 'Collapse Usage' }))
  expect(animate).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: 'Expand Usage' }))
  expect(animate.mock.contexts).toEqual([
    screen.getByRole('region', { name: 'Usage' }),
  ])
})

it('slides the whole Workspace in opposite directions when switching back and forth', () => {
  const animate = vi.spyOn(HTMLElement.prototype, 'animate')
  const tabs = createWorkspaceTabs()
  function workspace(id: string) {
    const arrangement = createArrangement({
      id,
      label: id,
      defaultScope: 'global',
      defaultVersion: 1,
      layout: area('welcome', 'global'),
    })
    return (
      <WorkspaceHost
        key={id}
        selection={tabs.selection}
        arrangement={arrangement}
        layout={arrangement.get()}
        update={arrangement.set}
        areas={areas}
        context={{ scope: 'global' }}
      />
    )
  }
  const view = render(workspace('home.composer'))
  expect(animate).not.toHaveBeenCalled()
  view.rerender(workspace('home'))
  expect(animate.mock.contexts).toEqual([
    view.container.querySelector('[data-layout-surface]'),
  ])
  expect(animate.mock.calls[0][0]).toMatchObject([
    { transform: expect.stringMatching(/^translateX\([1-9]/) },
    { transform: 'translateX(0)' },
  ])
  view.rerender(workspace('home.composer'))
  expect(animate.mock.calls[1][0]).toMatchObject([
    { transform: expect.stringMatching(/^translateX\(-/) },
    { transform: 'translateX(0)' },
  ])
})

it('skips Area entrances when Reduce motion is enabled in Settings', async () => {
  const user = userEvent.setup()
  const animate = vi.spyOn(HTMLElement.prototype, 'animate')
  render(
    <ReduceMotionContext.Provider value={true}>
      <Example />
    </ReduceMotionContext.Provider>
  )
  await user.click(screen.getByRole('button', { name: 'Collapse Usage' }))
  await user.click(screen.getByRole('button', { name: 'Expand Usage' }))
  expect(screen.getByText('API calls')).toBeVisible()
  expect(animate).not.toHaveBeenCalled()
})

it('respects reduced motion when expanding an Area', async () => {
  const user = userEvent.setup()
  const animate = vi.spyOn(HTMLElement.prototype, 'animate')
  const media = window.matchMedia('(prefers-reduced-motion: reduce)')
  vi.spyOn(media, 'matches', 'get').mockReturnValue(true)
  vi.spyOn(window, 'matchMedia').mockReturnValue(media)
  render(<Example />)
  await user.click(screen.getByRole('button', { name: 'Collapse Usage' }))
  await user.click(screen.getByRole('button', { name: 'Expand Usage' }))
  expect(screen.getByText('API calls')).toBeVisible()
  expect(animate).not.toHaveBeenCalled()
})

it('renders the contributed empty view under the same picker identity', async () => {
  const user = userEvent.setup()
  const browser: AreaContribution = {
    scope: 'project',
    id: 'files',
    label: 'Project Files',
    icon: 'folder',
    pinnable: true,
    Unbound: () => <p>Choose a project</p>,
    Component: () => <p>Bound</p>,
  }
  render(
    <WorkspaceHost
      areas={[browser]}
      layout={area('pane', 'project', 'files')}
      update={vi.fn()}
      context={{ scope: 'global' }}
    />
  )
  expect(screen.getByText('Choose a project')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Show area types' }))
  expect(screen.getAllByRole('option', { name: 'Project Files' })).toHaveLength(
    1
  )
})

it('groups available Area types and moves the highlight across groups before confirming', async () => {
  const user = userEvent.setup()
  const update = vi.fn()
  const options = [
    ['account.billing', 'Billing'],
    ['api.tokens', 'API tokens'],
    ['interface', 'Interface'],
    ['assembly-guide', 'Assembly Guide'],
    ['assembly-guide.start', 'Assembly Guide'],
    ['assembly-instructions', 'Assembly Instructions'],
    ['assembly-instructions.guide', 'Assembly Instructions'],
    ['manufacturing', 'Manufacturing'],
    ['editors.code', 'Code'],
    ['cad', 'Projects'],
  ] as const
  render(
    <WorkspaceHost
      layout={area('cad', 'global')}
      update={update}
      areas={options.map(([id, label]) => ({
        id,
        label,
        scope: 'global',
        icon: 'layout',
        Component: () => null,
      }))}
      context={{ scope: 'global' }}
    />
  )
  const picker = screen.getByRole('combobox', { name: 'Area type' })
  await user.click(picker)
  const list = screen.getByRole('listbox')
  expect(screen.queryByRole('button', { name: 'Area options' })).toBeNull()
  expect(
    within(list).queryAllByRole('option', { name: /^Assembly / })
  ).toHaveLength(0)
  expect(
    within(list)
      .getAllByRole('group')
      .map((group) => group.getAttribute('aria-label'))
  ).toEqual(['Universal', 'Design', 'Manufacture', 'Interface', 'Account'])
  const universal = within(list).getByRole('group', { name: 'Universal' })
  expect(
    within(universal).getByRole('option', { name: 'Interface' })
  ).toBeVisible()
  const projects = within(list).getByRole('option', { name: 'Projects' })
  const code = within(list).getByRole('option', { name: 'Code' })
  fireEvent.wheel(projects, { deltaY: 100 })
  await waitFor(() =>
    expect(picker).toHaveAttribute('aria-activedescendant', code.id)
  )
  fireEvent.wheel(projects, { deltaY: -100 })
  await waitFor(() =>
    expect(picker).toHaveAttribute('aria-activedescendant', projects.id)
  )
  expect(update).not.toHaveBeenCalled()
  await user.keyboard('cod')
  expect(within(list).getAllByRole('group')).toHaveLength(1)
  expect(within(list).getByRole('group', { name: 'Design' })).toHaveTextContent(
    'Code'
  )
  await user.keyboard('{Enter}')
  expect(update).toHaveBeenCalledWith(
    expect.objectContaining({ areaId: 'editors.code' })
  )
})

it('offers only types in the current scope and replaces the content and menu together', async () => {
  const user = userEvent.setup()
  render(<Example />)
  const first = within(screen.getByRole('region', { name: 'Welcome' }))
  const picker = first.getByRole<HTMLInputElement>('combobox', {
    name: 'Area type',
  })
  await user.click(first.getByRole('button', { name: 'Show area types' }))
  expect(picker).toHaveFocus()
  expect(picker).toHaveValue('')
  expect(picker).toHaveAttribute('placeholder', 'Search area type')
  expect(screen.queryByRole('option', { name: 'Files' })).toBeNull()
  await user.click(screen.getByRole('option', { name: 'Usage' }))
  expect(first.queryByText('Getting started')).toBeNull()
  expect(first.getByText('API calls')).toBeVisible()
  expect(first.queryByRole('button', { name: 'Start tour' })).toBeNull()
  expect(first.getByRole('button', { name: 'Refresh' }).closest('header')).toBe(
    picker.closest('header')
  )
  expect(
    screen.getAllByRole('button', { name: 'Collapse Usage' })
  ).toHaveLength(2)
})

it.each(['horizontal', 'vertical'] as const)(
  'turns a collapsed %s Split into one rail and restores each Area separately',
  async (direction) => {
    const user = userEvent.setup()
    render(<Example direction={direction} />)
    const click = (name: string) =>
      user.click(screen.getByRole('button', { name }))
    expect(screen.getByTestId('area-welcome')).toHaveAttribute(
      'data-area-instance',
      'welcome'
    )
    expect(screen.getByTestId('area-toggle-welcome')).toHaveAttribute(
      'aria-expanded',
      'true'
    )
    await click('Collapse Welcome')
    expect(screen.getByText('API calls')).toBeVisible()
    if (direction === 'vertical') {
      const closed = screen.getByDisplayValue('Welcome')
      expect(closed).toBeVisible()
      expect(screen.queryByText('Getting started')).toBeNull()
    }
    await click('Collapse Usage')
    const rail = screen.getByRole('toolbar', { name: 'Collapsed areas' })
    expect(rail).toHaveAttribute('aria-orientation', direction)
    const expand = within(rail).getByRole('button', { name: 'Expand Welcome' })
    expect(screen.getByTestId('area-toggle-welcome')).toBe(expand)
    expect(expand).toHaveAttribute('data-area-instance', 'welcome')
    expect(expand).toHaveAttribute('title', 'Welcome')
    if (direction === 'vertical')
      expect(expand).not.toHaveTextContent('Welcome')
    else expect(expand).toHaveTextContent('Welcome')
    await user.click(expand)
    expect(screen.getByText('Getting started')).toBeVisible()
    expect(screen.queryByText('API calls')).toBeNull()
    await click('Expand Usage')
    expect(screen.getByText('API calls')).toBeVisible()
    expect(screen.queryByRole('toolbar')).toBeNull()
  }
)

it.each(['horizontal', 'vertical'] as const)(
  'follows vertical writing in a %s rail',
  async (direction) => {
    const user = userEvent.setup()
    render(
      <div style={{ writingMode: 'vertical-rl' }}>
        <Example direction={direction} />
      </div>
    )
    for (const name of ['Collapse Welcome', 'Collapse Usage'])
      await user.click(screen.getByRole('button', { name }))
    const expand = screen.getByRole('button', { name: 'Expand Usage' })
    if (direction === 'vertical') expect(expand).toHaveTextContent('Usage')
    else expect(expand).not.toHaveTextContent('Usage')
  }
)

it('keeps keyboard focus when another Area opens beside the focused Area', async () => {
  const welcome = area('welcome', 'global')
  function workspace(layout: Layout) {
    return (
      <WorkspaceHost
        layout={layout}
        update={vi.fn()}
        areas={areas}
        context={{ scope: 'global' }}
      />
    )
  }
  const view = render(workspace(welcome))
  const button = screen.getByRole('button', { name: 'Start tour' })
  button.focus()
  view.rerender(
    workspace({
      kind: 'split',
      id: 'root',
      direction: 'horizontal',
      sizes: [25, 75],
      children: [area('usage', 'global'), welcome],
    })
  )
  await waitFor(() => expect(button).toHaveFocus())
})

it('moves an existing presentation across Splits without remounting it', async () => {
  const user = userEvent.setup()
  render(<Example />)
  const content = screen.getByText('Getting started')
  expect(screen.queryByRole('button', { name: 'Arrange Welcome' })).toBeNull()
  await user.click(screen.getByDisplayValue('Welcome'))
  await user.keyboard('Usage{ArrowDown}')
  await user.keyboard('{Shift>}{F10}{/Shift}')
  await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull())
  await user.click(
    await screen.findByRole('menuitem', { name: 'Move or swap' })
  )
  await user.click(screen.getByRole('button', { name: 'below Usage' }))
  expect(screen.getByText('Getting started')).toBe(content)
  expect(
    screen.getAllByRole('region').map((el) => el.getAttribute('aria-label'))
  ).toEqual(['Usage', 'Welcome'])
})

it('searches compatible Areas and adds a keyboard selection to the draft', async () => {
  const user = userEvent.setup()
  const current = createArrangement(
    {
      id: 'test',
      label: 'Test',
      defaultVersion: 1,
      defaultScope: 'global',
      layout: area('welcome', 'global'),
    },
    undefined,
    { getItem: () => null, setItem: vi.fn() }
  )
  current.begin()
  function Draft() {
    useSignals()
    return (
      <WorkspaceHost
        arrangement={current}
        layout={current.get()}
        update={current.set}
        areas={areas}
        context={{ scope: 'global' }}
      />
    )
  }
  render(<Draft />)
  await user.click(screen.getByRole('button', { name: 'Arrange Welcome' }))
  expect(
    await screen.findByRole('menuitem', { name: 'Split below' })
  ).toBeVisible()
  await user.keyboard('{Escape}')
  const toolbar = within(
    screen.getByRole('toolbar', { name: 'Arrange layout' })
  )
  await user.hover(toolbar.getByRole('button', { name: 'Add Area' }))
  expect(toolbar.queryByText('Files')).toBeNull()
  expect(toolbar.getByText('Welcome')).toBeVisible()
  const search = toolbar.getByRole('textbox', { name: 'Search Areas' })
  await user.click(toolbar.getByRole('button', { name: 'Add Area' }))
  await waitFor(() => expect(search).toHaveFocus())
  await user.keyboard('usage')
  expect(toolbar.getByText('Usage')).toBeVisible()
  expect(toolbar.queryByText('Welcome')).toBeNull()
  await user.keyboard('{Enter}')
  expect(screen.getByText('API calls')).toBeVisible()
  await user.click(toolbar.getByRole('button', { name: 'Cancel' }))
  expect(screen.queryByText('API calls')).toBeNull()
  expect(screen.getByText('Getting started')).toBeVisible()
})

it('opens options for the right-clicked header, including contributed controls', async () => {
  const user = userEvent.setup()
  render(<Example />)
  await user.pointer({
    target: screen.getByRole('button', { name: 'Refresh' }),
    keys: '[MouseRight]',
  })
  await user.click(await screen.findByRole('menuitem', { name: 'Split below' }))
  expect(screen.getAllByText('API calls')).toHaveLength(2)
  expect(screen.getByText('Getting started')).toBeVisible()
})

it('opens options from the Area picker by keyboard without changing the type', async () => {
  const user = userEvent.setup()
  render(<Example />)
  const picker = screen.getByDisplayValue('Welcome')
  await user.click(picker)
  await user.keyboard('{Shift>}{F10}{/Shift}')
  expect(
    await screen.findByRole('menuitem', { name: 'Move or swap' })
  ).toBeVisible()
  await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull())
  await user.keyboard('{Escape}')
  await waitFor(() => expect(picker).toHaveFocus())
  expect(screen.queryByRole('menu')).toBeNull()
})

it('restarts the scrollbar fade only on the element being scrolled', () => {
  render(<Example />)
  const first = screen.getByText('Getting started')
  const second = screen.getByText('API calls')
  const fade = { playState: 'running', currentTime: 150 }
  const animate = vi.fn(() => fade)
  const other = vi.fn()
  Object.assign(first, { animate })
  Object.assign(second, { animate: other })
  fireEvent.scroll(first)
  fireEvent.scroll(first)
  expect(animate).toHaveBeenCalledTimes(1)
  expect(fade.currentTime).toBe(0)
  expect(other).not.toHaveBeenCalled()
  fade.playState = 'finished'
  fireEvent.scroll(first)
  expect(animate).toHaveBeenCalledTimes(2)
})

it.each(['vertical', 'horizontal'] as const)(
  'keeps manual collapse and shows unread activity in a %s split',
  async (direction) => {
    const empty = signal(true)
    const badge = signal(0)
    const chats: AreaContribution = {
      scope: 'global',
      id: 'recent',
      label: 'Recent Chats',
      icon: 'chat',
      Component: () => <div>History</div>,
      empty,
      badge,
    }
    function ExampleChats() {
      const [layout, update] = useState<Layout>({
        id: 'split',
        direction,
        kind: 'split',
        sizes: [40, 60],
        children: [
          { ...area('recent', 'global', 'recent', true), autoCollapse: true },
          area('usage', 'global'),
        ],
      })
      return (
        <WorkspaceHost
          layout={layout}
          update={update}
          areas={[chats, ...areas]}
          context={{ scope: 'global' }}
        />
      )
    }
    const user = userEvent.setup()
    render(<ExampleChats />)
    expect(
      screen.getByRole('button', { name: 'Expand Recent Chats' })
    ).toBeVisible()
    act(() => {
      empty.value = false
    })
    await user.click(
      await screen.findByRole('button', { name: 'Collapse Recent Chats' })
    )
    act(() => {
      badge.value = 3
    })
    expect(
      await screen.findByRole('button', { name: 'Expand Recent Chats' })
    ).toHaveTextContent('3')
    await user.click(
      screen.getByRole('button', { name: 'Expand Recent Chats' })
    )
    expect(screen.getByText('History')).toBeVisible()
  }
)

it('follows the chosen open project until Unpin or source closure', async () => {
  const user = userEvent.setup()
  const tabs = createWorkspaceTabs()
  const projects = createProjectSessionService({
    readFile: vi.fn(),
    writeFile: vi.fn(),
  })
  const path = '/bracket'
  const opening = projects.openProject({
    contents: { name: path, path, children: [] },
    metadata: { title: 'Bracket', readWriteAccess: true },
  })
  tabs.visitProject(
    { scope: 'project', project: { kind: 'local', path } },
    opening,
    projects.retain
  )
  const id = tabs.activeId.peek()
  if (!id) throw Error('Expected a source')
  tabs.visitHome('/home', 'home')
  const layout = area('pane', 'project', 'files')
  const arrangement = createArrangement(
    {
      id: 'test',
      label: 'Test',
      defaultVersion: 1,
      defaultScope: 'global',
      layout,
    },
    undefined,
    { getItem: () => null, setItem: vi.fn() }
  )
  function Host() {
    useSignals()
    return (
      <WorkspaceHost
        tabs={tabs}
        arrangement={arrangement}
        layout={arrangement.get()}
        update={arrangement.set}
        areas={[
          {
            scope: 'project',
            id: 'files',
            label: 'Files',
            icon: 'folder',
            pinnable: true,
            Unbound: () => <p>Choose a project</p>,
            Component: ({ opening }) => (
              <p>Files for {opening.project.value.metadata.title}</p>
            ),
          },
        ]}
        context={{ scope: 'global' }}
      />
    )
  }
  render(<Host />)
  await user.click(screen.getByRole('button', { name: 'Show area types' }))
  await user.click(
    screen.getByRole('option', { name: 'Follow project selection' })
  )
  expect(arrangement.get()).toEqual({ ...layout, binding: 'selection' })
  async function pin() {
    await user.click(screen.getByRole('button', { name: 'Show area types' }))
    await user.click(screen.getByRole('option', { name: 'Bracket' }))
    expect(screen.getByText('Files for Bracket')).toBeVisible()
    expect(arrangement.get()).toEqual({ ...layout, binding: 'tab' })
  }
  await pin()
  await user.click(screen.getByRole('button', { name: 'Unpin Files' }))
  expect(screen.getByText('Choose a project')).toBeVisible()
  await pin()
  act(() => tabs.close(id))
  expect(screen.getByText('Choose a project')).toBeVisible()
  tabs.dispose()
})

it.each([
  { titles: ['Bracket'], mouse: false },
  { titles: ['Bracket', 'Plate'], mouse: false },
  { titles: ['Bracket', 'Plate'], mouse: true },
])(
  'selects Files from Home with $titles open (mouse $mouse)',
  async ({ titles, mouse }) => {
    const user = userEvent.setup()
    const tabs = createWorkspaceTabs()
    const projects = createProjectSessionService({
      readFile: vi.fn(),
      writeFile: vi.fn(),
    })
    for (const title of titles) {
      const path = '/' + title
      const opening = projects.openProject({
        contents: { name: path, path, children: [] },
        metadata: { title, readWriteAccess: true },
      })
      tabs.visitProject(
        { scope: 'project', project: { kind: 'local', path } },
        opening,
        projects.retain
      )
    }
    tabs.visitHome('/home', 'home')
    const layout = area('pane', 'global', 'welcome')
    const arrangement = createArrangement(
      {
        id: 'test',
        label: 'Test',
        defaultVersion: 1,
        defaultScope: 'global',
        layout,
      },
      undefined,
      { getItem: () => null, setItem: vi.fn() }
    )
    function Host() {
      useSignals()
      return (
        <WorkspaceHost
          tabs={tabs}
          arrangement={arrangement}
          layout={arrangement.get()}
          update={arrangement.set}
          areas={[
            ...areas,
            {
              scope: 'project',
              id: 'files',
              label: 'Files',
              icon: 'folder',
              pinnable: true,
              Unbound: () => <p>Choose a project</p>,
              Component: ({ opening }) => (
                <p>Files for {opening.project.value.metadata.title}</p>
              ),
            },
          ]}
          context={{ scope: 'global' }}
        />
      )
    }
    render(<Host />)
    await user.click(screen.getByRole('button', { name: 'Show area types' }))
    if (mouse) await user.click(screen.getByRole('option', { name: 'Files' }))
    else await user.keyboard('Files{Enter}')
    if (titles.length > 1) {
      const group = await screen.findByRole('group', {
        name: 'Files source',
      })
      expect(screen.getByText('Choose a project')).toBeVisible()
      expect(within(group).getByRole('option', { name: 'Plate' })).toBeVisible()
      await user.keyboard('Bracket{Enter}')
    }
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(screen.getByText('Files for Bracket')).toBeVisible()
    tabs.dispose()
  }
)
