import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import type { Item } from '@src/lib/modelTree/model'
import { ModelTree } from '@src/lib/modelTree/ModelTree'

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
const button = (name: string) => screen.getByRole('button', { name })
const click = (name: string) => fireEvent.click(button(name))
const fill = (name: string, value: string) =>
  fireEvent.change(screen.getByLabelText(name), { target: { value } })

function openTree() {
  const save = vi.fn<(item: Item) => undefined | Error>(() => undefined)
  const tree = (parts: Item[], busy = false) => (
    <ModelTree
      items={[
        { id: 'p', kind: 'Project', tag: 'P', name: 'Plant' },
        { id: 'hall', parent: 'p', kind: 'Building', tag: 'H', name: 'Hall' },
        ...parts,
      ]}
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
