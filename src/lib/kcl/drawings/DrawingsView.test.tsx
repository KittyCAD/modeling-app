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
  waitFor,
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
  const paper = screen.getByRole('img', {
    name: 'assembly - Assembly drawing sheet',
  })
  expect(paper).toHaveStyle({
    width: '816px',
    height: '960px',
  })
  expect(
    screen.queryByRole('tab', { name: 'unrelated' })
  ).not.toBeInTheDocument()

  // A centered sheet should end above the controls, even in a wide pane.
  const panel = within(screen.getByRole('tabpanel'))
  const canvas = panel.getByLabelText('Drawing canvas')
  Object.defineProperties(canvas, {
    clientWidth: { value: 900 },
    clientHeight: { value: 800 },
  })
  const controls = panel.getByRole('group', { name: 'Drawing navigation' })
  Object.defineProperty(controls, 'offsetTop', { value: 744 })
  fireEvent.click(within(controls).getByText('Fit sheet'))
  await waitFor(() => {
    const scale = Number(
      paper.parentElement?.style.transform.match(/scale\(([^)]+)\)/)?.[1]
    )
    const fittedHeight = Number.parseFloat(paper.style.height) * scale
    expect((canvas.clientHeight + fittedHeight) / 2).toBeLessThan(
      controls.offsetTop
    )
  })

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
