import {
  areaKeysService,
  toggleChord,
} from '@src/lib/workspaces/registry/areaShortcuts'
import { contribute, Registry } from 'plankton'
import { commandsFacet } from '@src/registry/contracts/commands'
import workspaces from '@src/lib/workspaces/registry'
import { placementKeys, type AreaKeys } from '@src/lib/workspaces/areaKeys'
import {
  act,
  fireEvent,
  cleanup,
  render,
  screen,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, expect, it } from 'vitest'
import { AreaMenu } from '@src/lib/workspaces/AreaMenu'
import { WorkspaceHost } from '@src/lib/workspaces/WorkspaceHost'
import type { Layout } from '@src/lib/workspaces/layout'
import { area } from '@src/lib/workspaces/presets'
import {
  keymapFacet,
  resolveKeymapItems,
  KEYMAP_SCHEMA_VERSION,
} from '@src/registry/contracts/keymap'
import {
  workspaceAreasFacet,
  type AreaContribution,
} from '@src/lib/workspaces/registry/contract'

afterEach(cleanup)

const areas: AreaContribution[] = [
  {
    scope: 'global',
    id: 'welcome',
    label: 'Welcome',
    mnemonic: 'w',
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
    mnemonic: 'u',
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
  duplicate = false,
  areaKeys,
  direction = 'horizontal',
}: {
  duplicate?: boolean
  areaKeys?: AreaKeys
  direction?: 'horizontal' | 'vertical'
}) {
  const [layout, update] = useState<Layout>({
    kind: 'split',
    id: 'root',
    direction,
    sizes: [40, 60],
    children: [
      area('welcome', 'global'),
      area('usage', 'global', duplicate ? 'welcome' : 'usage'),
    ],
  })
  return (
    <WorkspaceHost
      areaKeys={areaKeys}
      layout={layout}
      update={update}
      areas={areas}
      context={{ scope: 'global' }}
    />
  )
}

it('offers only types in the current scope and replaces the content and menu together', async () => {
  const user = userEvent.setup()
  render(<Example />)
  const first = within(screen.getByRole('region', { name: 'Welcome' }))
  const picker = first.getByRole<HTMLInputElement>('combobox', {
    name: 'Area type',
  })
  await user.click(first.getByRole('button', { name: 'Show area types' }))
  expect(picker).toHaveFocus()
  expect(picker.selectionStart).toBe(0)
  expect(picker.selectionEnd).toBe('Welcome'.length)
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
    expect(
      within(expand).getByRole('tooltip', { hidden: true })
    ).toHaveTextContent('Welcome')
    expect(within(expand).getAllByText('Welcome')).toHaveLength(
      direction === 'vertical' ? 1 : 2
    )
    expect(screen.getByTestId('area-toggle-welcome')).toBe(expand)
    expect(expand).toHaveAttribute('data-area-instance', 'welcome')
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
    expect(within(expand).getAllByText('Usage')).toHaveLength(
      direction === 'vertical' ? 2 : 1
    )
  }
)

it('keeps toggle keys stable from expanded Areas through a fully collapsed rail', async () => {
  const registry = new Registry()
  await registry.configure(workspaces)
  const controls = registry.required(areaKeysService)
  const view = render(<Example areaKeys={controls} />)
  async function begin() {
    const command = registry
      .get(commandsFacet)
      .find((c) => c.id === 'workspaces.toggleArea')
    if (!command?.onSubmit) throw new Error('Missing toggle command')
    await act(async () => {
      await command.onSubmit?.({})
    })
    expect(screen.getByText('w')).toBeVisible()
    expect(screen.getByText('u')).toBeVisible()
  }
  try {
    await begin()
    fireEvent.keyDown(window, { key: 'w' })
    expect(screen.getByRole('button', { name: 'Expand Welcome' })).toBeVisible()
    await begin()
    fireEvent.keyDown(window, { key: 'u' })
    const rail = screen.getByRole('toolbar', { name: 'Collapsed areas' })
    expect(rail).toHaveTextContent(controls.shortcut.peek() + ' W')
    await begin()
    expect(within(rail).queryByRole('tooltip', { hidden: true })).toBeNull()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByText('w')).toBeNull()
    expect(rail).toBeVisible()
    await begin()
    fireEvent.keyDown(window, { key: 'w' })
    expect(
      screen.getByRole('button', { name: 'Collapse Welcome' })
    ).toBeVisible()
  } finally {
    view.unmount()
    await registry.dispose()
  }
})

it('uses physical Control on desktop and avoids the browser location shortcut', () => {
  expect(toggleChord(true, true)).toBe('ctrl+l')
  expect(toggleChord(false, true)).toBe('mod+l')
  expect(toggleChord(false, false)).toBe('mod+;')
  expect(toggleChord(true, false)).toBe('ctrl+l')
})

it('keeps the type mnemonic when Areas move and numbers only the copies', () => {
  const welcome = area('welcome', 'global')
  const usage = area('usage', 'global')
  const copy = area('another', 'global', 'welcome', true)
  const keys = placementKeys([usage, welcome, copy], areas)
  expect([...keys.entries()].sort()).toEqual([
    ['another', 'w2'],
    ['usage', 'u'],
    ['welcome', 'w1'],
  ])
  expect(placementKeys([welcome, usage], areas).get('usage')).toBe('u')
  const ten = Array.from({ length: 10 }, (_, i) =>
    area(String(i), 'global', 'welcome')
  )
  expect(placementKeys(ten, areas).get('0')).toBe('w01')
  expect(placementKeys(ten, areas).get('9')).toBe('w10')
})

it('can toggle either copy from the mnemonic overlay or a named command', async () => {
  const registry = new Registry()
  await registry.configure([
    workspaces,
    ...areas.map((area) => contribute(workspaceAreasFacet, () => area)),
  ])
  const controls = registry.required(areaKeysService)
  const view = render(<Example areaKeys={controls} duplicate />)
  async function run(title: string) {
    const command = registry
      .get(commandsFacet)
      .find((c) => c.displayName === title)
    if (!command?.onSubmit) throw new Error('Missing ' + title)
    await act(async () => {
      await command.onSubmit?.({})
    })
  }
  try {
    expect(
      registry.get(commandsFacet).some((c) => c.displayName === 'Toggle Usage')
    ).toBe(false)
    await run('Toggle an Area')
    expect(screen.getByText('w1')).toBeVisible()
    expect(screen.getByText('w2')).toBeVisible()
    fireEvent.keyDown(window, { key: 'w' })
    expect(screen.getByText('2')).toBeVisible()
    fireEvent.keyDown(window, { key: '2' })
    expect(
      screen.getByRole('button', { name: 'Expand Welcome' })
    ).toHaveAttribute('data-area-instance', 'usage')
    await run('Toggle Welcome')
    expect(screen.getByText('1')).toBeVisible()
    fireEvent.keyDown(window, { key: '1' })
    expect(
      screen.getByRole('toolbar', { name: 'Collapsed areas' })
    ).toBeVisible()
    view.rerender(<Example key="single" areaKeys={controls} />)
    await run('Toggle Welcome')
    expect(screen.getByRole('button', { name: 'Expand Welcome' })).toBeVisible()
    expect(screen.queryByText('w')).toBeNull()
    const command = 'workspaces.toggleArea.welcome'
    const bindings = resolveKeymapItems(registry.get(keymapFacet).items, {
      version: KEYMAP_SCHEMA_VERSION,
      bindings: [{ command, keystrokes: ['mod+shift+9'] }],
    })
    expect(
      bindings
        .filter((item) => item.command === command)
        .map((item) => item.keystrokes)
    ).toEqual([['mod+shift+9']])
  } finally {
    view.unmount()
    await registry.dispose()
  }
})

it('keeps a plugin without a distinct mnemonic reachable by its named command', () => {
  const plugin = { ...areas[0], id: 'plugin', mnemonic: 'wa' }
  const items = [
    area('first', 'global', 'plugin'),
    area('second', 'global', 'plugin'),
  ]
  expect(placementKeys(items, [...areas, plugin]).size).toBe(0)
  expect([
    ...placementKeys(items, [...areas, plugin], 'plugin').values(),
  ]).toEqual(['1', '2'])
  expect(placementKeys(items, [{ ...plugin, mnemonic: undefined }]).size).toBe(
    0
  )
})
