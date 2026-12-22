import { signal } from '@preact/signals-core'
import type { KclValueView } from '@rust/kcl-lib/bindings/KclValueView'
import { emptyExecState } from '@src/lang/wasm'
import { DrawingsView } from '@src/lib/kcl/drawings/DrawingsView'
import type { KclSession } from '@src/lib/kcl/modeling/session'
import type { KclViewExecutionState } from '@src/lib/kcl/modeling/viewExecution'
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'

function sheet(
  size: string,
  width: number,
  height: number,
  widthUnit: 'mm' | 'in' = 'mm',
  heightUnit: 'mm' | 'cm' = 'mm'
): KclValueView {
  return {
    type: 'Sheet',
    value: {
      sizeSource: { kind: 'custom' },
      name: size,
      orientation: 'Portrait',
      width: {
        n: width,
        ty: { type: 'Known', value: { type: 'Length', value: widthUnit } },
      },
      height: {
        n: height,
        ty: { type: 'Known', value: { type: 'Length', value: heightUnit } },
      },
    },
  }
}
afterEach(cleanup)

it('shows evaluated sheets as tabs and recovers when execution removes the selected sheet', async () => {
  const execution = signal<KclViewExecutionState>({
    running: false,
    stale: false,
    result: {
      ...emptyExecState(),
      variables: {
        detail: sheet('A4', 210, 297),
        assembly: sheet('Assembly', 8.5, 25.4, 'in', 'cm'),
        unrelated: { type: 'String', value: 'not a drawing' },
      },
    },
  })
  const session = {
    state: signal<KclSession['state']['value']>({ type: 'ready' }),
    reconnect: () => {},
  }
  render(<DrawingsView execution={execution} session={session} />)
  const assembly = await screen.findByRole('tab', { name: 'assembly' })
  expect(
    screen.getByRole('img', { name: 'Top ruler in millimeters' })
  ).toBeVisible()
  expect(screen.getByText('mm')).toBeVisible()

  fireEvent.click(assembly)
  const topRuler = screen.getByRole('img', { name: 'Top ruler in inches' })
  const rightRuler = screen.getByRole('img', {
    name: 'Right ruler in centimeters',
  })
  expect(within(topRuler).getByText('in')).toBeVisible()
  expect(within(rightRuler).getByText('cm')).toBeVisible()
  expect(screen.getByText('mixed')).toBeVisible()
  expect(assembly).toHaveAttribute('title', 'Assembly: 8.5 in x 25.4 cm')
  expect(
    screen.getByRole('img', { name: 'assembly - Assembly drawing sheet' })
  ).toHaveStyle({
    width: '816px',
    height: '960px',
  })
  expect(
    screen.queryByRole('tab', { name: 'unrelated' })
  ).not.toBeInTheDocument()
  act(() => {
    execution.value = {
      running: false,
      stale: false,
      result: {
        ...emptyExecState(),
        variables: { detail: sheet('A3', 297, 420) },
      },
    }
  })
  expect(
    await screen.findByRole('img', { name: 'detail - A3 drawing sheet' })
  ).toBeVisible()
  expect(
    screen.queryByRole('tab', { name: 'assembly' })
  ).not.toBeInTheDocument()
  act(() => {
    execution.value = { running: false, stale: false, result: emptyExecState() }
  })
  expect(
    await screen.findByText(/No drawing sheets in this file/)
  ).toBeVisible()
  expect(screen.getByText(/@settings/)).toBeVisible()
  expect(screen.getByText('kclVersion = "4.0-preview"')).toBeVisible()
  expect(
    screen.getByText(
      'sheet = drawing::standardSheet(size = drawing::SheetSize::IsoA4, orientation = drawing::SheetOrientation::Portrait)'
    )
  ).toBeVisible()
})
