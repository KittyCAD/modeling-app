import { ModelTree } from '@src/lib/modelTree/ModelTree'
import { ModelTreeSurface } from '@src/lib/modelTree/ModelTreeSurface'
import type { Geometry, Item } from '@src/lib/modelTree/model'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { expect, it, vi } from 'vitest'

const feed: Item = {
  id: 'a',
  parent: 'hall',
  kind: 'Tank',
  tag: 'A',
  name: 'Feed',
  body: 'solid-a',
  properties: { Material: 'Steel' },
}
const buffer: Item = {
  id: 'b',
  parent: 'hall',
  kind: 'Tank',
  tag: 'B',
  name: 'Buffer',
  body: 'solid-b',
}
const structure: Item[] = [
  { id: 'p', kind: 'Project', tag: 'P', name: 'Plant' },
  { id: 'hall', parent: 'p', kind: 'Building', tag: 'H', name: 'Hall' },
]
const button = (name: string) => screen.getByRole('button', { name })
const click = (name: string) => fireEvent.click(button(name))
const fill = (name: string, value: string) =>
  fireEvent.change(screen.getByLabelText(name), { target: { value } })

function openTree() {
  const save = vi.fn(() => undefined)
  const tree = (parts: Item[], busy = false) => (
    <ModelTree
      items={[...structure, ...parts]}
      scene={{}}
      busy={busy}
      readOnly={false}
      save={save}
      write={vi.fn()}
    />
  )
  const { rerender } = render(tree([feed, buffer]))
  click('Expand all')
  click('Feed A')
  click('Edit properties')
  return {
    save,
    executing: () => rerender(tree([feed, buffer], true)),
    update: (...parts: Item[]) => rerender(tree(parts)),
  }
}

it('keeps separate drafts across row and group selection until discarded or applied', () => {
  const { save, update, executing } = openTree()
  fill('Property value 1', '316L')
  click('Buffer B')
  fill('Tag', 'B2')
  click('IfcTank 2')
  click('Feed A')
  click('Edit properties')
  expect(screen.getByLabelText('Property value 1')).toHaveValue('316L')
  expect(save).not.toHaveBeenCalled()
  click('Apply to KCL')
  expect(save).toHaveBeenCalledWith(
    {
      ...feed,
      properties: { Material: '316L' },
    },
    new Map([['Material', 'Material']])
  )
  executing()
  expect(screen.getByLabelText('Property value 1')).toHaveValue('316L')
  expect(button('Apply to KCL')).toBeDisabled()
  update(
    { ...feed, body: 'new-a', properties: { Material: '316L' } },
    { ...buffer, body: 'new-b' }
  )
  expect(button('Feed A')).toHaveAttribute('aria-pressed', 'true')
  expect(button('Buffer B')).toHaveAttribute('aria-pressed', 'false')
  click('Buffer B')
  expect(screen.getByLabelText('Tag')).toHaveValue('B2')
  click('Discard changes')
  expect(screen.getByLabelText('Tag')).toHaveValue('B')
  expect(save).toHaveBeenCalledOnce()
})

it('follows legacy scene picks without editing a previously selected object', () => {
  const save = vi.fn(() => undefined)
  const pane = (...ids: string[]) => (
    <ModelTree
      items={[...structure, feed, buffer]}
      scene={{ selectedBodies: new Set(ids), selectBodies: vi.fn() }}
      busy={false}
      readOnly={false}
      save={save}
      write={vi.fn()}
    />
  )
  const { rerender } = render(pane('solid-a'))
  click('Expand all')
  click('Feed A')
  click('Edit properties')
  fill('Tag', 'draft')
  rerender(pane('solid-b'))
  expect(button('Buffer B')).toHaveAttribute('aria-pressed', 'true')
  expect(screen.getByLabelText('Tag')).toHaveValue('B')
  fill('Tag', 'B2')
  click('Apply to KCL')
  expect(save).toHaveBeenCalledWith(
    { ...buffer, tag: 'B2', properties: {} },
    new Map()
  )
  rerender(pane('solid-a', 'solid-b'))
  expect(screen.queryByLabelText('Tag')).toBeNull()
  rerender(pane('solid-a'))
  expect(screen.getByLabelText('Tag')).toHaveValue('draft')
  rerender(pane())
  expect(screen.queryByLabelText('Tag')).toBeNull()
})

it('keeps same-named storeys separate and selects only visible parts', () => {
  const selectBodies = vi.fn(() => undefined)
  const ground: Item = {
    id: 'g1',
    parent: 'hall',
    kind: 'Storey',
    name: 'Ground',
    tag: 'G1',
  }
  const items: Item[] = [
    ...structure,
    ground,
    { ...structure[1], id: 'annex', name: 'Annex', tag: 'X' },
    { ...ground, id: 'g2', parent: 'annex', tag: 'G2' },
    { ...feed, parent: 'g1' },
    { ...buffer, parent: 'g2' },
    {
      ...feed,
      id: 'c',
      tag: 'C',
      name: 'Third',
      parent: 'g1',
      body: 'solid-c',
    },
  ]
  render(
    <ModelTree
      items={items}
      scene={{ selectBodies }}
      busy={false}
      readOnly={false}
      save={vi.fn()}
      write={vi.fn()}
    />
  )
  click('Storeys')
  click('Ground · Annex (G2) 1')
  expect(selectBodies).toHaveBeenLastCalledWith(['solid-b'])
  click('Ground · Hall (G1) 2')
  expect(selectBodies).toHaveBeenLastCalledWith(['solid-a', 'solid-c'])
  fill('Search model tree', 'Feed')
  click('Ground · Hall (G1) 1')
  expect(selectBodies).toHaveBeenLastCalledWith(['solid-a'])
})

it('keeps the same input when a property is renamed or a preceding row is removed', () => {
  const { save } = openTree()
  click('Add property')
  const name = screen.getByLabelText('Property name 2')
  name.focus()
  fill('Property name 2', 'Finish')
  fill('Property value 2', 'Paint')
  expect(name).toHaveFocus()
  click('Remove property 1')
  expect(screen.getByLabelText('Property name 1')).toBe(name)
  click('Apply to KCL')
  expect(save).toHaveBeenCalledWith(
    {
      ...feed,
      properties: { Finish: 'Paint' },
    },
    new Map()
  )
})

it('trims keys before checking duplicates and reserved names, preserving value whitespace', () => {
  const { save } = openTree()
  click('Add property')
  fill('Property name 2', ' Material ')
  fill('Property value 2', ' 10 bar ')
  click('Apply to KCL')
  expect(screen.getByRole('alert')).toHaveTextContent(
    'Duplicate property Material'
  )
  fill('Property name 2', ' EquipmentTag ')
  click('Apply to KCL')
  expect(screen.getByRole('alert')).toHaveTextContent(
    'Reserved IFC property EquipmentTag'
  )
  expect(save).not.toHaveBeenCalled()
  fill('Property name 2', ' Pressure ')
  click('Apply to KCL')
  expect(save).toHaveBeenCalledWith(
    {
      ...feed,
      properties: { Material: 'Steel', Pressure: ' 10 bar ' },
    },
    new Map([['Material', 'Material']])
  )
})

it('does not overwrite a newer KCL edit or transfer a removed selection to another object', () => {
  const { save, update } = openTree()
  fill('Tag', 'A2')
  update({ ...feed, tag: 'A3' }, buffer)
  expect(button('Apply to KCL')).toBeDisabled()
  click('Discard changes')
  expect(screen.getByLabelText('Tag')).toHaveValue('A3')
  update(buffer)
  expect(screen.queryByLabelText('Tag')).not.toBeInTheDocument()
  expect(button('Buffer B')).toHaveAttribute('aria-pressed', 'false')
  expect(save).not.toHaveBeenCalled()
})

it('explains a missing model and allows inspection without writes in a read-only file', () => {
  const props = {
    source: '',
    readOnly: true,
    stale: false,
    save: vi.fn(),
    exportGeometry: vi.fn(),
  }
  const { rerender } = render(<ModelTreeSurface {...props} />)
  expect(screen.getByRole('status')).toHaveTextContent('Reading model tree')
  rerender(<ModelTreeSurface {...props} variables={{}} />)
  expect(screen.getByRole('alert')).toHaveTextContent('Define an ifcModel')
  expect(screen.queryByRole('button', { name: 'Write IFC' })).toBeNull()
  expect(button('Copy example')).toBeEnabled()
  expect(screen.getByText(/ifcModel =/)).toBeVisible()
  expect(screen.getByText(/computed values and imported records/)).toBeVisible()
  rerender(
    <ModelTreeSurface {...props} executionError={new Error('Bad tag')} />
  )
  expect(screen.queryByRole('button', { name: 'Copy example' })).toBeNull()
  rerender(<ModelTreeSurface {...props} items={[...structure, feed]} />)
  click('Expand all')
  click('Feed A')
  click('View properties')
  expect(screen.getByLabelText('Tag')).toBeDisabled()
  expect(screen.queryByRole('button', { name: 'Apply to KCL' })).toBeNull()
  expect(button('Write IFC')).toBeEnabled()
})

it('keeps unsaved fields through failed execution and reconnect, and detects an intervening edit', () => {
  const surface = (executionError?: Error, tag = 'A', connecting = false) => (
    <ModelTreeSurface
      items={[...structure, { ...feed, tag }]}
      executionError={executionError}
      connection={connecting ? <span>Reconnecting</span> : undefined}
      source=""
      stale={false}
      readOnly={false}
      save={vi.fn()}
      exportGeometry={vi.fn()}
    />
  )
  const { rerender } = render(surface())
  click('Expand all')
  click('Feed A')
  click('Edit properties')
  fill('Tag', 'draft')
  rerender(surface(new Error('KCL failed')))
  expect(screen.getByRole('alert')).toHaveTextContent('KCL failed')
  rerender(surface(undefined, 'A', true))
  expect(screen.getByText('Reconnecting')).toBeVisible()
  rerender(surface())
  expect(screen.getByLabelText('Tag')).toHaveValue('draft')
  rerender(surface(undefined, 'B'))
  expect(button('Apply to KCL')).toBeDisabled()
  expect(screen.getByRole('alert')).toHaveTextContent('changed in KCL')
})

it('cancels a late IFC download when its own copy closes, leaving its sibling open', async () => {
  const pending = Promise.withResolvers<Geometry>()
  const exportGeometry = vi.fn(
    (_items: Item[], _signal: AbortSignal) => pending.promise
  )
  const copy = (key: string) => (
    <div key={key} data-testid={key}>
      <ModelTreeSurface
        items={[{ id: 'p', kind: 'Project', tag: 'P', name: 'Plant' }]}
        source=""
        stale={false}
        readOnly={false}
        save={vi.fn()}
        exportGeometry={exportGeometry}
      />
    </div>
  )
  const { rerender } = render(
    <>
      {copy('left')}
      {copy('right')}
    </>
  )
  const write = (id: string) =>
    within(screen.getByTestId(id)).getByRole('button', { name: 'Write IFC' })
  const download = vi
    .spyOn(HTMLAnchorElement.prototype, 'click')
    .mockImplementation(() => {})
  try {
    fireEvent.click(write('left'))
    const [, signal] = exportGeometry.mock.calls[0]
    expect(signal.aborted).toBe(false)
    rerender(copy('right'))
    expect(signal.aborted).toBe(true)
    pending.resolve(new Map())
    await pending.promise
    expect(download).not.toHaveBeenCalled()
    expect(write('right')).toBeEnabled()
  } finally {
    download.mockRestore()
  }
})

it('keeps expansion separate when an assembly ID matches a type group', () => {
  const rack: Item = {
    id: 'IfcBeam',
    parent: 'hall',
    kind: 'Assembly',
    name: 'Rack',
    tag: 'R',
  }
  render(
    <ModelTree
      items={[...structure, rack, { ...feed, kind: 'Beam', parent: rack.id }]}
      scene={{}}
      busy={false}
      readOnly={false}
      save={vi.fn()}
      write={vi.fn()}
    />
  )
  click('Expand IfcBeam')
  click('Relations')
  click('Collapse Rack')
  click('Collapse all')
  click('Types')
  expect(button('Collapse IfcBeam')).toHaveAttribute('aria-expanded', 'true')
  click('Storeys')
  expect(button('Collapse No storey assigned')).toHaveAttribute(
    'aria-expanded',
    'true'
  )
})

it('keeps ancestors of matches visible and drops unrelated siblings in Relations', () => {
  render(
    <ModelTree
      items={[...structure, feed, buffer]}
      scene={{}}
      busy={false}
      readOnly={false}
      save={vi.fn()}
      write={vi.fn()}
    />
  )
  click('Relations')
  click('Collapse all')
  fill('Search model tree', 'Feed')
  expect(button('Hall H')).toBeVisible()
  expect(button('Feed A')).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Buffer B' })).toBeNull()
})

it('preserves the original value types across label and value edits', () => {
  const save = vi.fn()
  const item = {
    ...feed,
    properties: { Capacity: 1.25, Active: true, Code: '007', Offset: 1 },
  }
  render(
    <ModelTree
      items={[...structure, item]}
      scene={{}}
      busy={false}
      readOnly={false}
      save={save}
      write={vi.fn()}
    />
  )
  click('Expand all')
  click('Feed A')
  click('Edit properties')
  fill('Property name 1', 'Ratio')
  fill('Property value 1', 'new')
  click('Apply to KCL')
  expect(screen.getByRole('alert')).toHaveTextContent('number')
  for (const value of ['1e-400', '9007199254740993', '0.10000000000000001']) {
    fill('Property value 1', value)
    click('Apply to KCL')
    expect(screen.getByRole('alert')).toHaveTextContent('precision')
    expect(save).not.toHaveBeenCalled()
  }
  fill('Property value 1', '-01.2500e-7')
  fill('Property value 2', 'false')
  fill('Property value 4', '0')
  click('Apply to KCL')
  expect(save.mock.calls[0][0].properties).toEqual({
    Ratio: -1.25e-7,
    Active: false,
    Code: '007',
    Offset: 0,
  })
})

it.each(['main.kcl', 'helper.kcl'])(
  'preserves a draft but blocks Apply after %s changes',
  (path) => {
    const save = vi.fn()
    const tree = (changed: string) => (
      <ModelTree
        items={[...structure, feed]}
        sources={{
          src: 'main.kcl',
          files: new Map(
            ['main.kcl', 'helper.kcl'].map((file) => [
              file,
              new Uint8Array([file === changed ? 2 : 1]),
            ])
          ),
        }}
        busy={false}
        readOnly={false}
        scene={{}}
        save={save}
        write={vi.fn()}
      />
    )
    const { rerender } = render(tree(''))
    click('Expand all')
    click('Feed A')
    click('Edit properties')
    fill('Tag', 'A2')
    rerender(tree(''))
    expect(button('Apply to KCL')).toBeEnabled()
    rerender(tree(path))
    expect(screen.getByLabelText('Tag')).toHaveValue('A2')
    expect(button('Apply to KCL')).toBeDisabled()
    click('Apply to KCL')
    expect(save).not.toHaveBeenCalled()
    click('Discard changes')
    expect(screen.getByLabelText('Tag')).toHaveValue('A')
  }
)

it('keeps selection and property edits local to each tree', () => {
  const pane = (name: string) => (
    <div data-testid={name}>
      <ModelTree
        items={[...structure, feed, buffer]}
        scene={{}}
        busy={false}
        readOnly={false}
        save={vi.fn()}
        write={vi.fn()}
      />
    </div>
  )
  render(
    <>
      {pane('left')}
      {pane('right')}
    </>
  )
  const edit = (name: string, part: string, value: string) => {
    const tree = within(screen.getByTestId(name))
    for (const label of ['Expand all', part, 'Edit properties'])
      fireEvent.click(tree.getByRole('button', { name: label }))
    fireEvent.change(tree.getByLabelText('Tag'), { target: { value } })
    return tree
  }
  const left = edit('left', 'Feed A', 'left draft')
  const right = edit('right', 'Buffer B', 'right draft')
  expect(left.getByLabelText('Tag')).toHaveValue('left draft')
  expect(right.getByLabelText('Tag')).toHaveValue('right draft')
  fireEvent.click(left.getByRole('button', { name: 'Discard changes' }))
  expect(right.getByLabelText('Tag')).toHaveValue('right draft')
})
