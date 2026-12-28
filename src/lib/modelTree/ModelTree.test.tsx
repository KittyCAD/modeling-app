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
  const save = vi.fn<(item: Item) => undefined | Error>(() => undefined)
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
  expect(save).toHaveBeenCalledWith({
    ...feed,
    properties: { Material: '316L' },
  })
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
  expect(save).toHaveBeenCalledWith({
    ...feed,
    properties: { Finish: 'Paint' },
  })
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
  expect(save).toHaveBeenCalledWith({
    ...feed,
    properties: { Material: 'Steel', Pressure: ' 10 bar ' },
  })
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
