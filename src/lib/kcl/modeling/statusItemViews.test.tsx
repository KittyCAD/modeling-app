import { UnitsMenuView } from '@src/components/UnitsMenuView'
import { defaultSelectionFilter } from '@src/lib/selectionFilterUtils'
import { SelectionFilterControlsView } from '@src/registry/extensions/engineScene/SelectionFilterControlsView'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { expect, it, vi } from 'vitest'

it.each([
  ['selection-filter-status', 'Bodies', ['solid3d']],
  ['units-menu', 'Meters', 'm'],
] as const)(
  'hides the %s tooltip while its menu is open',
  async (id, option, value) => {
    const onChange = vi.fn()
    render(
      <>
        <SelectionFilterControlsView
          filter={defaultSelectionFilter}
          onChange={onChange}
        />
        <UnitsMenuView currentUnit="mm" onUnitChange={onChange} />
      </>
    )
    const trigger = screen.getByTestId(id)
    const hint = () => within(trigger).queryByRole('tooltip')
    expect(hint()).toBeInTheDocument()
    fireEvent.mouseEnter(trigger)
    fireEvent.click(trigger)
    const last = await screen.findByRole('button', { name: option })
    expect(hint()).toBeNull()
    fireEvent.click(last)
    expect(onChange).toHaveBeenCalledWith(value)
    expect(last).not.toBeInTheDocument()
    expect(hint()).toBeInTheDocument()
  }
)
