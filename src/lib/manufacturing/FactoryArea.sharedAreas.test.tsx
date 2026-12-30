import {
  checkBodies,
  clickButton,
  fillField,
  chooseSupportingPdf,
  chooseModel,
  cloudPart,
  assemblyResponse,
  linkedAreas,
  mockCloudQuote,
} from '@src/lib/manufacturing/FactoryAreaFixtures'
import { EngineUnavailableError } from '@src/lib/manufacturing/part'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'

it('protects invalid and stale edits when switching parts', async () => {
  const files = ['pin.kcl', 'bracket.kcl']
  const { panes, pane } = await linkedAreas(files, files)
  render(panes())
  const left = pane('Left')
  const right = pane('Right')
  fireEvent.click(await left.findByRole('button', { name: 'Edit pin.kcl' }))
  fillField('Quantity', '0', left)
  clickButton('Edit bracket.kcl', left)
  clickButton('Save and continue')
  expect(left.getByLabelText('Quantity')).toBeInvalid()
  clickButton('Edit bracket.kcl', left)
  clickButton('Discard changes')
  expect(left.getByLabelText('Quantity')).toHaveValue(3)
  clickButton('Edit pin.kcl', left)
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(left.getByLabelText('Quantity')).toHaveValue(3)
  fillField('Quantity', '4', right)
  const quantity = right.getByLabelText('Quantity')
  clickButton('Edit bracket.kcl', left)
  expect(screen.getByRole('dialog')).toBeVisible()
  fireEvent.change(quantity, { target: { value: '8' } })
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(left.getByLabelText('Quantity')).toHaveValue(8)
})

it('uses the exact model path when two filenames differ only in whitespace', async () => {
  const entry = 'plate  A.kcl'
  const files = ['pin.kcl', 'plate A.kcl', entry]
  const { panes, pane } = await linkedAreas(files)
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => assemblyResponse(files))
  )
  render(panes())
  const left = pane('Left')
  fireEvent.click(await left.findByRole('button', { name: 'Add a Part' }))
  const picker = await left.findByRole<HTMLSelectElement>('combobox', {
    name: 'Project Files',
  })
  expect(
    Array.from(picker.options, (option) => option.getAttribute('value'))
  ).toContain(entry)
  await chooseModel(entry, left)
  await left.findByLabelText('Material')
  expect(picker).toHaveValue(entry)
})

it('shares pending part specs across Areas and blocks Shipping while either Area has unsaved edits', async () => {
  const files = ['pin.kcl', 'dimensions.pdf']
  const { panes, pane } = await linkedAreas(files)
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => assemblyResponse(files))
  )
  const first = render(panes())
  fireEvent.click(
    await pane('Left').findByRole('button', { name: 'Add a Part' })
  )
  await chooseModel('pin.kcl', pane('Left'))
  await pane('Left').findByLabelText('Material')
  fillField('Material', 'Aluminum', pane('Left'))
  fillField('Finish', 'Anodized', pane('Left'))
  fillField('Quantity', '7', pane('Left'))
  fillField('Notes (optional)', 'Deburr edges', pane('Right'))
  fireEvent.click(chooseSupportingPdf('dimensions.pdf', pane('Left')))
  expect(
    pane('Right').getByRole('combobox', { name: 'Project Files' })
  ).toHaveValue('pin.kcl')
  expect(pane('Right').getByLabelText('Quantity')).toHaveValue(7)
  expect(pane('Left').getByLabelText('Notes (optional)')).toHaveValue(
    'Deburr edges'
  )
  expect(chooseSupportingPdf('dimensions.pdf', pane('Right'))).toBeChecked()
  expect(screen.queryByRole('button', { name: 'Edit pin.kcl' })).toBeNull()

  first.unmount()
  render(panes())
  expect(await pane('Right').findByLabelText('Quantity')).toHaveValue(7)
  expect(pane('Right').getByLabelText('Notes (optional)')).toHaveValue(
    'Deburr edges'
  )
  expect(chooseSupportingPdf('dimensions.pdf', pane('Right'))).toBeChecked()
  clickButton('Done', pane('Right'))
  const row = await pane('Left').findByRole('button', { name: 'Edit pin.kcl' })
  expect(row.closest('li')).toHaveTextContent('dimensions.pdf')
  expect(
    screen.queryAllByRole('combobox', { name: 'Project Files' })
  ).toHaveLength(0)
  expect(screen.getAllByText('All models are in this job.')).toHaveLength(2)
  fireEvent.click(row)
  fillField('Quantity', '12', pane('Left'))
  expect(pane('Right').getByLabelText('Quantity')).toHaveValue(12)
  clickButton('Next: Shipping', pane('Right'))
  expect(await pane('Right').findByRole('alert')).toHaveTextContent(
    /save or cancel/i
  )
  expect(screen.queryByLabelText('Recipient')).toBeNull()
  expect(pane('Left').getByLabelText('Quantity')).toHaveValue(12)
  clickButton('Update Part', pane('Left'))
  expect(pane('Right').queryByRole('alert')).toBeNull()
  clickButton('Edit pin.kcl', pane('Left'))
  fillField('Quantity', '7', pane('Right'))
  fillField('Quantity', '12', pane('Right'))
  clickButton('Next: Shipping', pane('Left'))
  await waitFor(() =>
    expect(screen.getAllByLabelText('Recipient')).toHaveLength(2)
  )
})

it.each(['succeeds', 'fails'])(
  'shows a pending part read in both Areas and pauses Next until it %s',
  async (outcome) => {
    const files = ['pin.kcl', 'spacer.kcl']
    const { panes, pane } = await linkedAreas(files, ['pin.kcl'])
    const response = Promise.withResolvers<Response>()
    const request = vi.fn<typeof fetch>(() => response.promise)
    vi.stubGlobal('fetch', request)
    render(panes())
    const left = pane('Left')
    const right = pane('Right')
    fireEvent.click(await left.findByRole('button', { name: 'Add a Part' }))
    await chooseModel('spacer.kcl', left)

    for (const pane of [left, right]) {
      expect(await pane.findByText('Analyzing…')).toBeVisible()
      const next = pane.getByRole('button', { name: 'Next: Shipping' })
      expect(next).toBeDisabled()
      fireEvent.click(next)
      expect(pane.queryByLabelText('Recipient')).toBeNull()
    }
    expect(
      right.getByRole('combobox', { name: 'Project Files' })
    ).toBeDisabled()
    await chooseModel('spacer.kcl', right)
    expect(request).toHaveBeenCalledOnce()

    await act(async () => {
      if (outcome === 'succeeds') response.resolve(assemblyResponse(files))
      else response.reject(new Error('Offline'))
    })
    for (const pane of [left, right]) {
      expect(pane.queryByText('Analyzing…')).toBeNull()
      expect(pane.getByRole('button', { name: 'Next: Shipping' })).toBeEnabled()
    }
    if (outcome === 'fails') {
      expect(await left.findByRole('alert')).toHaveTextContent(
        'Could not read the part.'
      )
      expect(
        right.getByRole('combobox', { name: 'Project Files' })
      ).toHaveValue('')
      return
    }
    for (const pane of [left, right]) {
      expect(pane.getByRole('combobox', { name: 'Project Files' })).toHaveValue(
        'spacer.kcl'
      )
    }
    clickButton('Next: Shipping', right)
    expect(right.getByLabelText('Material')).toHaveFocus()
    expect(right.queryByLabelText('Recipient')).toBeNull()
  }
)

it.each(['switching files', 'closing the Area'])(
  'releases an aborted part read in both Areas immediately after %s',
  async (change) => {
    const files = ['pin.kcl', 'spacer.kcl', 'plate.kcl']
    const { panes, pane } = await linkedAreas(files, ['pin.kcl'])
    const canceledRead = Promise.withResolvers<Response>()
    const activeRead = Promise.withResolvers<Response>()
    const request = vi
      .fn<typeof fetch>()
      .mockReturnValueOnce(canceledRead.promise)
      .mockReturnValueOnce(activeRead.promise)
    vi.stubGlobal('fetch', request)

    const view = render(panes())
    const left = pane('Left')
    const right = pane('Right')
    fireEvent.click(await left.findByRole('button', { name: 'Add a Part' }))
    await chooseModel('spacer.kcl', left)
    expect(await right.findByText('Analyzing…')).toBeVisible()
    view.rerender(panes(change === 'switching files' ? 'spacer.kcl' : null))

    expect(right.queryByText('Analyzing…')).toBeNull()
    expect(right.getByRole('button', { name: 'Next: Shipping' })).toBeEnabled()
    expect(right.getByRole('combobox', { name: 'Project Files' })).toHaveValue(
      ''
    )
    await chooseModel('plate.kcl', right)
    expect(await right.findByText('Analyzing…')).toBeVisible()
    await act(async () => {
      canceledRead.resolve(assemblyResponse(files))
      await canceledRead.promise
    })
    expect(right.getByText('Analyzing…')).toBeVisible()
    expect(right.getByRole('button', { name: 'Next: Shipping' })).toBeDisabled()
    expect(right.queryByLabelText('Quantity')).toBeNull()

    await act(async () => {
      activeRead.resolve(assemblyResponse(files))
      await activeRead.promise
    })
    expect(right.queryByText('Analyzing…')).toBeNull()
    expect(right.getByRole('combobox', { name: 'Project Files' })).toHaveValue(
      'plate.kcl'
    )
    expect(await right.findByLabelText('Quantity')).toHaveValue(1)
    expect(request).toHaveBeenCalledTimes(2)
  }
)

it('retries only the failed part with a fresh read and keeps the other parts', async () => {
  const files = ['pin.kcl', 'bracket.kcl']
  const { panes, pane } = await linkedAreas(files, ['pin.kcl'])
  let revision = 'first-save'
  const { request } = mockCloudQuote(() => assemblyResponse(files, revision))
  const retry = Promise.withResolvers<Awaited<ReturnType<typeof checkBodies>>>()
  checkBodies
    .mockResolvedValueOnce(new EngineUnavailableError(cloudPart('bracket.kcl')))
    .mockReturnValueOnce(retry.promise)
  render(panes())
  const left = pane('Left')
  const right = pane('Right')
  fireEvent.click(await left.findByRole('button', { name: 'Add a Part' }))
  await chooseModel('bracket.kcl', left)
  const alert = await left.findByRole('alert')
  expect(alert).toHaveTextContent(/modeling engine is temporarily unavailable/i)
  expect(left.queryByText('Invalid model')).toBeNull()
  expect(left.getByText('Incomplete')).toBeVisible()
  expect(alert).toHaveTextContent('bracket.kcl')
  expect(
    left.getByRole('combobox', { name: 'Project Files' })
  ).not.toBeInvalid()
  expect(right.getByRole('button', { name: 'Retry' })).toBeEnabled()
  expect(checkBodies).toHaveBeenCalledOnce()

  revision = 'next-save'
  clickButton('Retry', left)
  await waitFor(() => expect(checkBodies).toHaveBeenCalledTimes(2))
  expect(left.queryByRole('button', { name: 'Retry' })).toBeNull()
  expect(right.getByRole('button', { name: 'Next: Shipping' })).toBeDisabled()
  expect(
    checkBodies.mock.calls.map(([, , parts]) =>
      parts.map(({ entry, project }) => [entry, project.version])
    )
  ).toEqual([[['bracket.kcl', 'first-save']], [['bracket.kcl', 'next-save']]])
  await act(async () => retry.resolve(new Map()))
  expect(await left.findByLabelText('Material')).toBeEnabled()
  expect(left.queryByRole('alert')).toBeNull()
  expect(right.getByRole('combobox', { name: 'Project Files' })).toHaveValue(
    'bracket.kcl'
  )
  expect(
    left.getByRole('button', { name: 'Edit pin.kcl' }).closest('li')
  ).toHaveTextContent('Qty 3')
  expect(request.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(
    false
  )
})
