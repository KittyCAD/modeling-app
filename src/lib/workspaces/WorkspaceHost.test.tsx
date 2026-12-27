import { settingsLink } from '@src/lib/settings/navigation'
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
import { useContext, useState } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { ArrangeBarProvider } from '@src/lib/workspaces/ArrangeBarTarget'
import { AreaPresentationContext } from '@src/lib/workspaces/AreaPresentationContext'
import { AreaMenu } from '@src/lib/workspaces/AreaMenu'
import { ReduceMotionContext } from '@src/lib/settings/ReduceMotionContext'
import { WorkspaceOptions } from '@src/lib/workspaces/WorkspacePicker'
import { WorkspaceHost } from '@src/lib/workspaces/WorkspaceHost'
import {
  createArrangement,
  leaves,
  type Arrangement,
  type Layout,
} from '@src/lib/workspaces/layout'
import { createWorkspaceTabs } from '@src/lib/workspaces/tabs'
import { area } from '@src/lib/workspaces/presets'
import { empty } from '@src/lib/workspaces/geometry'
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
it('composes navigation and settings per Area in a custom Workspace', async () => {
  const user = userEvent.setup()
  const arrangement = createArrangement({
    id: 'user.global.custom',
    label: 'Custom',
    defaultVersion: 1,
    defaultScope: 'global',
    areas: {
      welcome: { config: { mode: 'compact' }, shortcuts: [{ id: 'usage' }] },
      usage: {},
    },
    layout: {
      kind: 'split',
      id: 'root',
      direction: 'horizontal',
      sizes: [50, 50],
      children: [
        area('a', 'global', 'welcome'),
        { ...area('b', 'global', 'welcome'), config: { mode: 'expanded' } },
      ],
    },
  })
  const welcome = {
    id: 'welcome',
    label: 'Welcome',
    scope: 'global' as const,
    icon: 'person' as const,
    Component: function Welcome() {
      const { config } = useContext(AreaPresentationContext)
      return <span>{config?.mode}</span>
    },
  }
  function Example({ available }: { available: boolean }) {
    useSignals()
    return (
      <WorkspaceHost
        arrangement={arrangement}
        layout={arrangement.get()}
        update={arrangement.set}
        areas={available ? [welcome, areas[1]] : [welcome]}
        context={{ scope: 'global' }}
      />
    )
  }
  const mounted = render(<Example available />)
  expect(screen.getByText('compact')).toBeVisible()
  expect(screen.getByText('expanded')).toBeVisible()
  const shortcuts = () => screen.queryAllByRole('button', { name: 'Usage' })
  expect(shortcuts()).toHaveLength(2)
  mounted.rerender(<Example available={false} />)
  expect(shortcuts()).toHaveLength(0)
  mounted.rerender(<Example available />)
  expect(leaves(arrangement.get())).toHaveLength(2)
  await user.click(shortcuts()[0])
  expect(await screen.findByText('API calls')).toBeVisible()
  await user.click(shortcuts()[1])
  expect(
    leaves(arrangement.get()).filter((item) => item.areaId === 'usage')
  ).toHaveLength(1)
})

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

function workspaceView(
  tabs: ReturnType<typeof createWorkspaceTabs>,
  id: string,
  globalId?: string,
  content = 'welcome'
) {
  const arrangement = createArrangement({
    id,
    globalId,
    label: globalId ?? id,
    defaultScope: 'global',
    defaultVersion: 1,
    layout: area(content, 'global'),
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

it('keeps Design still across project and file contexts and animates only new Areas', () => {
  const animate = vi.spyOn(HTMLElement.prototype, 'animate')
  const tabs = createWorkspaceTabs()
  const view = render(workspaceView(tabs, 'design'))
  view.rerender(workspaceView(tabs, 'project', 'design'))
  view.rerender(workspaceView(tabs, 'modeling', 'design'))
  expect(animate).not.toHaveBeenCalled()
  view.rerender(workspaceView(tabs, 'code', 'design', 'usage'))
  expect(animate.mock.contexts).toEqual([
    screen.getByRole('region', { name: 'Usage' }),
  ])
  animate.mockClear()
  view.rerender(workspaceView(tabs, 'manufacture'))
  expect(animate.mock.contexts).toEqual([
    view.container.querySelector('[data-layout-surface]'),
  ])
})

it('slides the whole Workspace in opposite directions when switching back and forth', () => {
  const animate = vi.spyOn(HTMLElement.prototype, 'animate')
  const tabs = createWorkspaceTabs()
  const view = render(workspaceView(tabs, 'home.composer'))
  expect(animate).not.toHaveBeenCalled()
  view.rerender(workspaceView(tabs, 'home'))
  expect(animate.mock.contexts).toEqual([
    view.container.querySelector('[data-layout-surface]'),
  ])
  expect(animate.mock.calls[0][0]).toMatchObject([
    { transform: expect.stringMatching(/^translateX\([1-9]/) },
    { transform: 'translateX(0)' },
  ])
  view.rerender(workspaceView(tabs, 'home.composer'))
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
    ['analysis', 'Analysis'],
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
  expect(within(list).getByRole('group', { name: 'Other' })).toHaveTextContent(
    'Analysis'
  )
  expect(
    within(list)
      .getAllByRole('group')
      .map((group) => group.getAttribute('aria-label'))
  ).toEqual([
    'Universal',
    'Design',
    'Manufacture',
    'Interface',
    'Account',
    'Other',
  ])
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
    await screen.findByRole('menuitem', { name: 'Move or swap…' })
  )
  await user.click(screen.getByRole('button', { name: 'below Usage' }))
  expect(screen.getByText('Getting started')).toBe(content)
  expect(
    screen.getAllByRole('region').map((el) => el.getAttribute('aria-label'))
  ).toEqual(['Usage', 'Welcome'])
})

function WorkspaceWithHeader({ current }: { current: Arrangement }) {
  useSignals()
  return (
    <ArrangeBarProvider>
      <header aria-label="Workspace">
        <WorkspaceOptions
          arrangement={current}
          workspace={current.definition}
          options={[current.definition]}
          select={vi.fn()}
          settings={settingsLink({ pathname: '/home', search: '' })}
        />
      </header>
      <WorkspaceHost
        arrangement={current}
        layout={current.get()}
        update={current.set}
        areas={areas}
        context={{ scope: 'global' }}
      />
    </ArrangeBarProvider>
  )
}

it('uses the inline header for a one-off move without starting an Arrange draft', async () => {
  const user = userEvent.setup()
  const current = createArrangement({
    id: 'move',
    label: 'Move',
    defaultVersion: 1,
    defaultScope: 'global',
    layout: {
      kind: 'split',
      id: 'row',
      direction: 'horizontal',
      sizes: [1, 1],
      children: [area('welcome', 'global'), area('usage', 'global')],
    },
  })
  render(<WorkspaceWithHeader current={current} />)
  const header = within(screen.getByRole('banner', { name: 'Workspace' }))
  const name = within(
    screen.getByRole('region', { name: 'Welcome' })
  ).getByRole('combobox', { name: 'Area type' })
  async function start() {
    await user.pointer({
      target: name,
      keys: '[MouseRight]',
    })
    const menu = within(await screen.findByRole('menu'))
    expect(
      menu.getAllByRole('menuitem').map((button) => button.textContent)
    ).toEqual([
      'Move or swap…',
      'Duplicate to right',
      'Duplicate below',
      'Close Area',
    ])
    await user.click(menu.getByRole('menuitem', { name: 'Move or swap…' }))
    expect(header.getByText('Moving Welcome')).toBeVisible()
    expect(
      screen.getByText('Getting started').closest('[inert]')
    ).not.toBeNull()
    expect(screen.getByText('API calls').closest('[inert]')).not.toBeNull()
    expect(header.queryByRole('button', { name: 'Arrange' })).toBeNull()
    expect(current.arranging.value).toBe(false)
  }
  await start()
  await user.click(header.getByRole('button', { name: 'Cancel move' }))
  expect(header.getByRole('button', { name: 'Arrange' })).toBeVisible()
  expect(current.canUndo()).toBe(false)
  expect(screen.getByText('Getting started').closest('[inert]')).toBeNull()
  act(() => name.focus())
  await user.keyboard('{Shift>}{F10}{/Shift}')
  await waitFor(() => expect(screen.getByRole('menu')).toHaveFocus())
  await user.keyboard('{ArrowDown}{Enter}')
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'left Usage' })).toHaveFocus()
  )
  await user.keyboard('{Escape}')
  expect(name).toHaveFocus()
  expect(header.queryByText('Moving Welcome')).toBeNull()
  await start()
  await user.click(screen.getByRole('button', { name: 'swap Usage' }))
  expect(leaves(current.get()).map((item) => item.id)).toEqual([
    'usage',
    'welcome',
  ])
  expect(header.getByRole('button', { name: 'Arrange' })).toBeVisible()
  expect(current.arranging.value).toBe(false)
})

it('identifies a collapsed ribbon as a swap target only while moving', async () => {
  const user = userEvent.setup()
  render(<Example />)
  await user.click(screen.getByRole('button', { name: 'Collapse Usage' }))
  const ribbon = screen.getByRole('button', { name: 'Expand Usage' })
  const name = screen.getByDisplayValue('Welcome')
  act(() => name.focus())
  await user.keyboard('{Shift>}{F10}{/Shift}')
  await waitFor(() => expect(screen.getByRole('menu')).toHaveFocus())
  await user.keyboard('{ArrowDown}{Enter}')
  await waitFor(() => expect(ribbon).toHaveFocus())
  expect(ribbon).toHaveAccessibleName('Swap with Usage')
  expect(ribbon).toHaveAttribute('title', 'Swap with Usage')
  await user.keyboard('{Escape}')
  expect(ribbon).toHaveAccessibleName('Expand Usage')
  expect(name).toHaveFocus()
})

it('expands a collapsed Area moved beside a visible one through the header menu', async () => {
  const user = userEvent.setup()
  render(<Example direction="vertical" />)
  await user.click(screen.getByRole('button', { name: 'Collapse Usage' }))
  await user.pointer({
    target: screen.getByRole('button', { name: 'Expand Usage' }),
    keys: '[MouseRight]',
  })
  await user.click(
    await screen.findByRole('menuitem', { name: 'Move or swap…' })
  )
  await user.click(screen.getByRole('button', { name: 'left Welcome' }))
  expect(screen.getByRole('region', { name: 'Usage' })).toBeVisible()
  expect(screen.getByRole('button', { name: 'Collapse Usage' })).toBeVisible()
})

it('keeps empty-space commands in Arrange and distinguishes replacing an Area from closing it', async () => {
  const user = userEvent.setup()
  const current = createArrangement({
    id: 'groups',
    label: 'Groups',
    defaultVersion: 1,
    defaultScope: 'global',
    layout: area('welcome', 'global'),
  })
  current.begin()
  render(<WorkspaceWithHeader current={current} />)
  async function openMenu() {
    await user.click(screen.getByRole('button', { name: 'Arrange Welcome' }))
    return within(await screen.findByRole('menu'))
  }
  const single = await openMenu()
  expect(single.queryByRole('menuitem', { name: 'Move or swap…' })).toBeNull()
  expect(single.queryByRole('menuitem', { name: 'Close Area' })).toBeNull()
  await user.click(
    single.getByRole('menuitem', { name: 'Insert space to right' })
  )
  expect(current.get()).toMatchObject({ direction: 'horizontal' })
  expect(screen.getByRole('button', { name: 'Remove space' })).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Remove space' }))
  expect(screen.queryByRole('region', { name: 'Empty Area' })).toBeNull()
  await user.click(
    (await openMenu()).getByRole('menuitem', { name: 'Insert space below' })
  )
  expect(current.get()).toMatchObject({ direction: 'vertical' })
  act(() => current.undo())
  await user.click(
    (await openMenu()).getByRole('menuitem', { name: 'Duplicate below' })
  )
  const first = screen.getAllByRole('button', { name: 'Arrange Welcome' })[0]
  await user.click(first)
  await user.click(
    await screen.findByRole('menuitem', { name: 'Replace with empty space' })
  )
  expect(screen.getByRole('region', { name: 'Empty Area' })).toBeVisible()
  expect(leaves(current.get())).toHaveLength(2)
  act(() => current.undo())
  await user.click(
    screen.getAllByRole('button', { name: 'Arrange Welcome' })[0]
  )
  await user.click(await screen.findByRole('menuitem', { name: 'Close Area' }))
  expect(screen.queryByRole('region', { name: 'Empty Area' })).toBeNull()
  expect(leaves(current.get())).toHaveLength(1)
})

it('cancels a move when the layout command undoes the duplicate being moved', async () => {
  const user = userEvent.setup()
  const current = createArrangement({
    id: 'undo-duplicate',
    label: 'Undo duplicate',
    defaultScope: 'global',
    defaultVersion: 1,
    layout: area('welcome', 'global'),
  })
  current.begin()
  render(<WorkspaceWithHeader current={current} />)
  await user.click(screen.getByRole('button', { name: 'Arrange Welcome' }))
  await user.click(
    await screen.findByRole('menuitem', { name: 'Duplicate below' })
  )
  await user.click(
    screen.getAllByRole('button', { name: 'Arrange Welcome' })[1]
  )
  await user.click(
    await screen.findByRole('menuitem', { name: 'Move or swap…' })
  )
  expect(screen.getByText('Moving Welcome')).toBeVisible()
  act(() => current.undo())
  expect(screen.queryByText('Moving Welcome')).toBeNull()
  expect(screen.getByRole('button', { name: 'Done' })).toBeVisible()
  expect(leaves(current.get())).toHaveLength(1)
  expect(current.canRedo()).toBe(true)
})

it('keeps focus between Arrange and Done while the toolbar replaces workspace options', async () => {
  const user = userEvent.setup()
  const current = createArrangement({
    id: 'keyboard',
    label: 'Keyboard',
    defaultVersion: 1,
    defaultScope: 'global',
    layout: area('welcome', 'global'),
  })
  render(<WorkspaceWithHeader current={current} />)
  const header = within(screen.getByRole('banner', { name: 'Workspace' }))
  await user.tab()
  expect(header.getByRole('button', { name: 'Arrange' })).toHaveFocus()
  await user.keyboard('{Enter}')
  expect(header.getByRole('button', { name: 'Done' })).toHaveFocus()
  expect(header.queryByRole('button', { name: 'Workspace options' })).toBeNull()
  const updated = area('usage', 'global')
  act(() => current.set(updated))
  await user.keyboard(' ')
  expect(header.getByRole('button', { name: 'Arrange' })).toHaveFocus()
  await user.tab()
  expect(
    header.getByRole('button', { name: 'Workspace options' })
  ).toHaveFocus()
  expect(current.get()).toEqual(updated)
})

it('edits the layout from the header while keeping Area content mounted and inert', async () => {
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
  render(<WorkspaceWithHeader current={current} />)
  const header = within(screen.getByRole('banner', { name: 'Workspace' }))
  const content = screen.getByText('Getting started')
  const action = screen.getByRole('button', { name: 'Start tour' })
  const back = () => header.getByRole('button', { name: 'Back' })
  const forward = () => header.getByRole('button', { name: 'Forward' })
  expect(back()).toBeDisabled()
  expect(forward()).toBeDisabled()
  await user.click(header.getByRole('button', { name: 'Arrange' }))
  const tools = within(header.getByRole('toolbar', { name: 'Arrange layout' }))
  expect(content.closest('[inert]')).not.toBeNull()
  expect(action.closest('[inert]')).not.toBeNull()
  expect(screen.getByText('Welcome')).toBeVisible()
  await user.click(tools.getByRole('button', { name: 'Add Area' }))
  await user.click(tools.getByText('Usage'))
  expect(tools.getByText('Placing Usage')).toBeVisible()
  expect(screen.queryByText('API calls')).toBeNull()
  expect(screen.queryByRole('button', { name: 'swap Welcome' })).toBeNull()
  expect(back()).toBeDisabled()
  await user.click(screen.getByRole('button', { name: 'below Welcome' }))
  expect(current.get()).toMatchObject({ direction: 'vertical' })
  expect(screen.getByText('API calls').closest('[inert]')).not.toBeNull()
  await user.click(tools.getByRole('button', { name: 'Back' }))
  expect(screen.queryByText('API calls')).toBeNull()
  await user.click(tools.getByRole('button', { name: 'Forward' }))
  expect(screen.queryByRole('button', { name: 'Move Welcome' })).toBeNull()
  await user.click(screen.getByRole('button', { name: 'Arrange Welcome' }))
  await screen.findByRole('menuitem', { name: 'Move or swap…' })
  await user.keyboard('{ArrowDown}{Enter}')
  expect(tools.getByRole('button', { name: 'Cancel move' })).toBeVisible()
  expect(
    screen.getByRole('button', { name: 'swap Usage' }).closest('[inert]')
  ).toBeNull()
  await user.click(tools.getByRole('button', { name: 'Cancel move' }))
  await user.click(tools.getByRole('button', { name: 'Done' }))
  expect(header.getByRole('button', { name: 'Arrange' })).toBeVisible()
  expect(screen.getByText('API calls')).toBeVisible()
  expect(screen.getByText('Getting started')).toBe(content)
  expect(content.closest('[inert]')).toBeNull()
  expect(action.closest('[inert]')).toBeNull()
  expect(action).toBeVisible()
  await user.click(back())
  expect(screen.queryByText('API calls')).toBeNull()
  expect(back()).toBeDisabled()
  await user.click(forward())
  expect(screen.getByText('API calls')).toBeVisible()
  expect(forward()).toBeDisabled()

  const changed = vi.fn()
  await act(async () => {
    current.automate(
      current.definition.layout,
      current.statusBar.peek(),
      changed
    )
  })
  await user.click(back())
  expect(screen.getByText('API calls')).toBeVisible()
  expect(changed).toHaveBeenLastCalledWith(false)
  await user.click(forward())
  expect(screen.queryByText('API calls')).toBeNull()
  expect(changed).toHaveBeenLastCalledWith(true)
})

it('resets to the selected Workspace defaults as one reversible Arrange edit', async () => {
  const user = userEvent.setup()
  const storage = { getItem: () => null, setItem: vi.fn() }
  const current = createArrangement(
    {
      id: 'user.reviews',
      label: 'Reviews',
      defaultVersion: 1,
      defaultScope: 'global',
      layout: area('usage', 'global'),
    },
    undefined,
    storage
  )
  const workspace = { ...current.definition, layout: area('welcome', 'global') }
  const selection = signal({
    tabId: 'one',
    workspace,
    arrangement: current,
    options: [workspace],
    select: vi.fn(),
  })
  function Draft() {
    useSignals()
    return (
      <WorkspaceHost
        arrangement={current}
        selection={selection}
        layout={current.get()}
        update={current.set}
        areas={areas}
        context={{ scope: 'global' }}
      />
    )
  }
  current.begin()
  render(<Draft />)
  const tools = () =>
    within(screen.getByRole('toolbar', { name: 'Arrange layout' }))
  const click = (name: string) =>
    user.click(tools().getByRole('button', { name }))
  await click('Reset layout')
  expect(screen.getByText('Getting started')).toBeVisible()
  expect(tools().getByRole('button', { name: 'Reset layout' })).toBeDisabled()
  await click('Back')
  expect(screen.getByText('API calls')).toBeVisible()
  expect(tools().getByRole('button', { name: 'Back' })).toBeDisabled()
  await click('Forward')
  await click('Cancel')
  expect(screen.getByText('API calls')).toBeVisible()
  expect(storage.setItem).not.toHaveBeenCalled()
  await act(async () => current.begin())
  await click('Reset layout')
  await click('Done')
  expect(current.get()).toEqual(workspace.layout)
  expect(storage.setItem).toHaveBeenCalledOnce()
})

it('resizes an Area through a nested empty column, cancels a preview, and undoes in one step', async () => {
  const current = createArrangement({
    id: 'resize',
    label: 'Resize',
    defaultScope: 'global',
    defaultVersion: 1,
    layout: {
      kind: 'split',
      id: 'row',
      direction: 'horizontal',
      sizes: [1, 1],
      children: [
        area('welcome', 'global'),
        {
          kind: 'split',
          id: 'column',
          direction: 'vertical',
          sizes: [1, 1],
          children: [empty(), empty()],
        },
      ],
    },
  })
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
  const view = render(<Draft />)
  const surface = view.container.querySelector('[data-layout-surface]')
  if (!surface) throw new Error('Missing surface')
  vi.spyOn(surface, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(10, 40, 806, 600)
  )
  const content = screen.getByText('Getting started')
  const edge = screen.getByRole('separator', {
    name: 'Resize Welcome right edge',
  })
  expect(view.container.querySelectorAll('[data-resize]')).toHaveLength(8)
  expect(screen.getAllByRole('region', { name: 'Empty Area' })).toHaveLength(1)
  const corner = view.container.querySelector<HTMLElement>(
    '[data-resize="top-right"]'
  )
  if (!corner) throw new Error('Missing corner')
  corner.setPointerCapture = vi.fn()
  corner.hasPointerCapture = () => false
  const pointer = {
    pointerId: 1,
    button: 0,
    isPrimary: true,
    clientX: 408,
    clientY: 44,
  }
  fireEvent.pointerDown(edge, pointer)
  fireEvent.pointerUp(edge, { ...pointer, clientX: 300 })
  expect(current.canUndo()).toBe(false)
  fireEvent.pointerDown(corner, pointer)
  fireEvent.pointerMove(corner, { ...pointer, clientX: 815 })
  expect(screen.getByText('· Resize')).toBeVisible()
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(current.canUndo()).toBe(false)
  expect(screen.queryByText('· Resize')).toBeNull()
  fireEvent.pointerDown(corner, pointer)
  fireEvent.pointerUp(corner, { ...pointer, clientX: 815 })
  expect(screen.queryByRole('region', { name: 'Empty Area' })).toBeNull()
  expect(screen.getByText('Getting started')).toBe(content)
  await act(async () => current.undo())
  expect(
    await screen.findByRole('region', { name: 'Empty Area' })
  ).toBeVisible()
  expect(current.canUndo()).toBe(false)
  fireEvent.keyDown(edge, { key: 'ArrowLeft' })
  expect(current.canUndo()).toBe(true)
  await act(async () => current.cancel())
  expect(view.container.querySelector('[data-resize]')).toBeNull()
})

it.each(['body', 'header', 'name'] as const)(
  'drags from the Area %s to a collapsed ribbon and clears the preview on Escape',
  (from) => {
    const current = createArrangement({
      id: 'test',
      label: 'Test',
      defaultScope: 'global',
      defaultVersion: 1,
      layout: {
        kind: 'split',
        id: 'row',
        direction: 'horizontal',
        sizes: [1, 1],
        children: [
          area('welcome', 'global', 'welcome', true),
          area('usage', 'global'),
        ],
      },
    })
    current.begin()
    const view = render(
      <WorkspaceHost
        arrangement={current}
        layout={current.get()}
        update={current.set}
        areas={areas}
        context={{ scope: 'global' }}
      />
    )
    const surface = view.container.querySelector('[data-layout-surface]')
    if (!surface) throw new Error('Missing layout surface')
    const ribbon = screen.getByRole('toolbar', { name: 'Collapsed areas' })
    const source = screen.getByRole('region', { name: 'Usage' })
    const start = {
      body: within(source)
        .getByText('Usage')
        .closest<HTMLElement>('[aria-hidden="true"]'),
      header: source.querySelector('header'),
      name: within(source).getByDisplayValue('Usage'),
    }[from]
    if (!start) throw new Error('Missing drag surface')
    vi.spyOn(surface, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(10, 40, 800, 600)
    )
    vi.spyOn(ribbon, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(10, 40, 36, 600)
    )
    start.setPointerCapture = vi.fn()
    start.hasPointerCapture = () => false
    const pointer = { pointerId: 1, button: 0, isPrimary: true }
    fireEvent.pointerDown(start, { ...pointer, clientX: 68, clientY: 58 })
    fireEvent.pointerMove(start, { ...pointer, clientX: 28, clientY: 420 })
    expect(screen.getByText('· swap')).toBeVisible()
    expect(source).toHaveAttribute('data-drag-source')
    expect(
      within(ribbon).getByRole('button', { name: 'Expand Welcome' })
    ).toBeVisible()
    expect(current.canUndo()).toBe(false)
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(source).not.toHaveAttribute('data-drag-source')
    expect(screen.queryByText('· swap')).toBeNull()
    expect(current.canUndo()).toBe(false)
  }
)

const pickerAreas: AreaContribution[] = [
  ...areas,
  {
    id: 'docs',
    label: 'Docs',
    icon: 'file',
    scope: 'global',
    Component: () => null,
  },
  {
    id: 'editors.code',
    label: 'Code',
    icon: 'code',
    scope: 'global',
    Component: () => null,
  },
]

it('opens the code editor without scaling its scroll anchor', () => {
  const animate = vi.spyOn(HTMLElement.prototype, 'animate')
  const view = (id: string) => (
    <WorkspaceHost
      layout={area(id, 'global')}
      update={vi.fn()}
      areas={pickerAreas}
      context={{ scope: 'global' }}
    />
  )
  const { rerender } = render(view('usage'))
  rerender(view('editors.code'))
  expect(animate.mock.calls[0][0]).toMatchObject([
    { transform: expect.not.stringContaining('scale') },
    { transform: 'none' },
  ])
  rerender(view('usage'))
  expect(animate.mock.calls[1][0]).toMatchObject([
    { transform: expect.stringContaining('scale') },
    { transform: 'none' },
  ])
})

it('fills or removes a specific empty space directly', async () => {
  const user = userEvent.setup()
  const first = empty('first')
  const second = empty('second')
  const current = createArrangement({
    id: 'empty-spaces',
    label: 'Empty spaces',
    defaultScope: 'global',
    defaultVersion: 1,
    layout: {
      kind: 'split',
      id: 'row',
      direction: 'horizontal',
      sizes: [1, 1, 1],
      children: [first, area('welcome', 'global'), second],
    },
  })
  current.begin()
  function Draft() {
    useSignals()
    return (
      <WorkspaceHost
        arrangement={current}
        layout={current.get()}
        update={current.set}
        areas={pickerAreas}
        context={{ scope: 'global' }}
      />
    )
  }
  render(<Draft />)
  const space = within(screen.getAllByRole('region', { name: 'Empty Area' })[1])
  const add = space.getByRole('button', { name: 'Add Area' })
  await user.click(add)
  expect(screen.getByRole('combobox', { name: 'Search Areas' })).toHaveFocus()
  const list = within(screen.getByRole('listbox'))
  expect(
    list.getAllByRole('group').map((group) => group.getAttribute('aria-label'))
  ).toEqual(['Universal', 'Design', 'Other'])
  expect(list.queryByText('Files')).toBeNull()
  await user.keyboard('{Escape}')
  expect(add).toHaveFocus()
  expect(screen.queryByRole('listbox')).toBeNull()
  expect(current.canUndo()).toBe(false)
  await user.click(add)
  await user.keyboard('usage')
  await user.click(screen.getByRole('option', { name: 'Usage' }))
  expect(screen.getByRole('region', { name: 'Usage' })).toHaveAttribute(
    'data-area-instance',
    'second'
  )
  expect(screen.getAllByRole('region', { name: 'Empty Area' })).toHaveLength(1)
  expect(screen.queryByRole('listbox')).toBeNull()
  act(() => current.undo())
  expect(screen.getAllByRole('region', { name: 'Empty Area' })).toHaveLength(2)
  expect(current.canUndo()).toBe(false)
  const gaps = screen.getAllByRole('region', { name: 'Empty Area' })
  await user.click(
    within(gaps[1]).getByRole('button', { name: 'Remove space' })
  )
  expect(screen.queryByRole('menu')).toBeNull()
  expect(leaves(current.get()).map((item) => item.id)).toEqual([
    'first',
    'welcome',
  ])
  act(() => current.undo())
  expect(screen.getAllByRole('region', { name: 'Empty Area' })).toHaveLength(2)
})

it('lets a toolbar addition pick a specific gap and cancel without touching history', async () => {
  const user = userEvent.setup()
  const current = createArrangement({
    id: 'place',
    label: 'Place',
    defaultScope: 'global',
    defaultVersion: 1,
    layout: {
      kind: 'split',
      id: 'row',
      direction: 'horizontal',
      sizes: [1, 2, 3, 1],
      children: [
        empty('first'),
        area('welcome', 'global'),
        empty('last'),
        area('docs', 'global', 'usage', true),
      ],
    },
  })
  current.begin()
  render(<WorkspaceWithHeader current={current} />)
  const tools = within(screen.getByRole('toolbar', { name: 'Arrange layout' }))
  async function start() {
    await user.click(tools.getByRole('button', { name: 'Add Area' }))
    await user.click(tools.getByRole('option', { name: 'Usage' }))
    expect(screen.getAllByRole('button', { name: 'Place here' })).toHaveLength(
      2
    )
    expect(screen.queryByRole('button', { name: /swap/i })).toBeNull()
    expect(current.canUndo()).toBe(false)
  }
  await start()
  await user.click(tools.getByRole('button', { name: 'Cancel placement' }))
  await start()
  await user.click(screen.getAllByRole('button', { name: 'Place here' })[1])
  expect(current.get()).toMatchObject({
    sizes: [1, 2, 3, 1],
    children: [
      { id: 'first' },
      { id: 'welcome' },
      { areaId: 'usage' },
      { id: 'docs', collapsed: true },
    ],
  })
  await user.click(tools.getByRole('button', { name: 'Back' }))
  expect(leaves(current.get()).map((item) => item.id)).toEqual([
    'first',
    'welcome',
    'last',
    'docs',
  ])
  expect(current.canUndo()).toBe(false)
})

it('offers a place for a new Area even when only a collapsed ribbon remains', async () => {
  const user = userEvent.setup()
  const current = createArrangement({
    id: 'collapsed',
    label: 'Collapsed',
    defaultScope: 'global',
    defaultVersion: 1,
    layout: area('welcome', 'global', 'welcome', true),
  })
  current.begin()
  render(<WorkspaceWithHeader current={current} />)
  await user.click(screen.getByRole('button', { name: 'Add Area' }))
  await user.click(screen.getByRole('option', { name: 'Usage' }))
  await user.click(screen.getByRole('button', { name: 'Place here' }))
  expect(leaves(current.get())).toMatchObject([
    { areaId: 'welcome', collapsed: true },
    { areaId: 'usage', collapsed: false },
  ])
  expect(screen.getByRole('region', { name: 'Usage' })).toBeVisible()
})

it('groups compatible Areas for Add Area and adds only a confirmed selection', async () => {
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
        areas={pickerAreas}
        context={{ scope: 'global' }}
      />
    )
  }
  render(<Draft />)
  await user.click(screen.getByRole('button', { name: 'Arrange Welcome' }))
  expect(
    await screen.findByRole('menuitem', { name: 'Duplicate below' })
  ).toBeVisible()
  await user.keyboard('{Escape}')
  const toolbar = within(
    screen.getByRole('toolbar', { name: 'Arrange layout' })
  )
  const add = toolbar.getByRole('button', { name: 'Add Area' })
  await user.hover(add)
  expect(toolbar.queryByRole('listbox')).toBeNull()
  await user.click(add)
  await user.unhover(add)
  expect(toolbar.getByRole('listbox')).toBeVisible()
  await user.click(add)
  expect(toolbar.queryByRole('listbox')).toBeNull()
  await user.click(add)
  expect(toolbar.queryByText('Files')).toBeNull()
  expect(toolbar.getByText('Welcome')).toBeVisible()
  const list = within(toolbar.getByRole('listbox'))
  expect(
    list.getAllByRole('group').map((group) => group.getAttribute('aria-label'))
  ).toEqual(['Universal', 'Design', 'Other'])
  const search = toolbar.getByRole('combobox', { name: 'Search Areas' })
  await waitFor(() => expect(search).toHaveFocus())
  await user.keyboard('{ArrowDown}')
  expect(search).toHaveAttribute(
    'aria-activedescendant',
    list.getByRole('option', { name: 'Code' }).id
  )
  await user.tab()
  expect(toolbar.queryByRole('listbox')).toBeNull()
  expect(current.canUndo()).toBe(false)
  await user.click(add)
  await waitFor(() => expect(toolbar.getByRole('combobox')).toHaveFocus())
  await user.keyboard('usage')
  expect(toolbar.getByText('Usage')).toBeVisible()
  expect(toolbar.queryByText('Welcome')).toBeNull()
  await user.keyboard('{Enter}')
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'left Welcome' })).toHaveFocus()
  )
  expect(current.canUndo()).toBe(false)
  const left = screen.getByRole('button', { name: 'left Welcome' })
  const surface = left.closest('[data-layout-surface]')
  expect(surface).toHaveAttribute('data-keyboard-targets')
  await user.hover(screen.getByRole('button', { name: 'below Welcome' }))
  expect(surface).not.toHaveAttribute('data-keyboard-targets')
  await user.tab()
  expect(screen.getByRole('button', { name: 'right Welcome' })).toHaveFocus()
  expect(surface).toHaveAttribute('data-keyboard-targets')
  await user.keyboard('{Escape}')
  expect(toolbar.getByRole('button', { name: 'Add Area' })).toHaveFocus()
  expect(current.canUndo()).toBe(false)
  await user.click(toolbar.getByRole('button', { name: 'Add Area' }))
  await user.keyboard('usage{Enter}')
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'left Welcome' })).toHaveFocus()
  )
  await user.keyboard('{Enter}')
  expect(leaves(current.get()).map((item) => item.areaId)).toEqual([
    'usage',
    'welcome',
  ])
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
  await user.click(
    await screen.findByRole('menuitem', { name: 'Duplicate below' })
  )
  expect(screen.getAllByText('API calls')).toHaveLength(2)
  expect(screen.getByText('Getting started')).toBeVisible()
})

it('offers other Area types in the picker but omits them from the header menu', async () => {
  const user = userEvent.setup()
  render(
    <WorkspaceHost
      layout={area('welcome', 'global')}
      update={vi.fn()}
      areas={areas.map((a) =>
        a.scope === 'project' ? { ...a, Unbound: () => null } : a
      )}
      context={{ scope: 'global' }}
    />
  )
  const name = screen.getByDisplayValue('Welcome')
  await user.pointer({ target: name, keys: '[MouseRight]' })
  const menu = within(await screen.findByRole('menu'))
  expect(menu.getByRole('menuitem', { name: 'Duplicate below' })).toBeVisible()
  expect(menu.queryByText('Files')).toBeNull()
  expect(menu.queryByText(/project/i)).toBeNull()
  await user.keyboard('{Escape}')
  await user.click(name)
  expect(screen.getByRole('option', { name: 'Files' })).toBeVisible()
})

it('opens options from the Area picker by keyboard without changing the type', async () => {
  const user = userEvent.setup()
  render(<Example />)
  const picker = screen.getByDisplayValue('Welcome')
  await user.click(picker)
  await user.keyboard('{Shift>}{F10}{/Shift}')
  expect(
    await screen.findByRole('menuitem', { name: 'Move or swap…' })
  ).toBeVisible()
  await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull())
  const menu = screen.getByRole('menu')
  act(() => picker.focus())
  await waitFor(() => expect(menu).toHaveFocus())
  await user.keyboard('{Escape}')
  await waitFor(() => expect(picker).toHaveFocus())
  expect(screen.queryByRole('menu')).toBeNull()
})

it.each(['vertical', 'horizontal'] as const)(
  'keeps manual collapse and shows unread activity in a %s split',
  async (direction) => {
    const badge = signal(0)
    const chats: AreaContribution = {
      scope: 'global',
      id: 'recent',
      label: 'Recent Chats',
      icon: 'chat',
      Component: () => <div>History</div>,
      badge,
    }
    function ExampleChats() {
      const [layout, update] = useState<Layout>({
        id: 'split',
        direction,
        kind: 'split',
        sizes: [40, 60],
        children: [
          area('recent', 'global', 'recent', true),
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
    const control = screen.getByRole('button', {
      name: 'Expand Recent Chats',
    })
    await user.click(control)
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

it('hides unavailable panes until their contribution returns', () => {
  const layout: Layout = {
    kind: 'split',
    id: 'root',
    direction: 'horizontal',
    sizes: [40, 60],
    children: [area('welcome', 'global'), area('usage', 'global')],
  }
  const host = (installed: AreaContribution[]) => (
    <WorkspaceHost
      layout={layout}
      update={vi.fn()}
      context={{ scope: 'global' }}
      areas={installed}
    />
  )
  const view = render(host(areas.slice(0, 1)))
  expect(screen.getByText('Getting started')).toBeVisible()
  expect(screen.queryByTestId('area-usage')).toBeNull()
  view.rerender(host(areas))
  expect(screen.getByText('API calls')).toBeVisible()
  view.rerender(host([]))
  expect(screen.getAllByText(/is unavailable/)).toHaveLength(2)
})
