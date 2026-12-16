import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  open: vi.fn(),
  wasmPromise: Promise.resolve({}),
}))

vi.mock('@src/lib/boot', () => ({
  useApp: () => ({
    wasmPromise: mocks.wasmPromise,
    commands: {
      useState: () => ({ context: { argumentsToSubmit: {} } }),
    },
  }),
}))
vi.mock('@src/lib/openWindow', () => ({
  openExternalBrowserIfDesktop: vi.fn(),
}))

import CommandBarPathInput from '@src/components/CommandBar/CommandBarPathInput'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  mocks.open.mockReset()
})

async function renderInput(picker?: 'project') {
  const onSubmit = vi.fn()
  await act(async () => {
    render(
      <CommandBarPathInput
        arg={{
          inputType: 'path',
          name: 'files',
          required: true,
          picker,
          filters: [],
        }}
        stepBack={vi.fn()}
        onSubmit={onSubmit}
      />
    )
  })
  return onSubmit
}

describe('CommandBarPathInput', () => {
  it('opens the browser picker on mount and keeps the selection after cancel', async () => {
    vi.stubGlobal('electron', undefined)
    const click = vi.spyOn(HTMLInputElement.prototype, 'click')
    const onSubmit = await renderInput()
    const picker = screen.getByLabelText('Choose a file')
    expect(click).toHaveBeenCalledOnce()
    expect(onSubmit).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Open file' }))
    expect(click).toHaveBeenCalledTimes(2)
    expect(onSubmit).not.toHaveBeenCalled()

    fireEvent.change(picker, { target: { files: [] } })
    fireEvent.submit(screen.getByRole('textbox'))
    expect(onSubmit).not.toHaveBeenCalled()

    const file = new File(['local KCL'], 'part.kcl')
    fireEvent.change(picker, { target: { files: [file] } })
    fireEvent.change(picker, { target: { files: [] } })
    expect(screen.getByRole('textbox')).toHaveValue('part.kcl')
    fireEvent.submit(screen.getByRole('textbox'))
    expect(onSubmit).toHaveBeenCalledWith(file)
  })

  it('keeps native desktop paths and does not submit when opening the dialog', async () => {
    vi.stubGlobal('electron', {
      process: { env: { NODE_ENV: 'test' } },
      open: mocks.open,
    })
    mocks.open.mockResolvedValue({
      canceled: false,
      filePaths: ['/tmp/part.kcl'],
    })
    const onSubmit = await renderInput()

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Open file' }))
    })
    expect(mocks.open).toHaveBeenCalledOnce()
    expect(screen.getByRole('textbox')).toHaveValue('/tmp/part.kcl')
    expect(onSubmit).not.toHaveBeenCalled()

    fireEvent.submit(screen.getByRole('textbox'))
    expect(onSubmit).toHaveBeenCalledWith('/tmp/part.kcl')

    fireEvent.change(screen.getByRole('textbox'), {
      target: { value: '/tmp/typed.kcl' },
    })
    fireEvent.submit(screen.getByRole('textbox'))
    expect(onSubmit).toHaveBeenLastCalledWith('/tmp/typed.kcl')
  })

  it('chooses a folder or ZIP from the same location and still accepts drops on desktop', async () => {
    vi.stubGlobal('electron', {
      process: { env: { NODE_ENV: 'test' } },
      open: mocks.open,
    })
    const click = vi.spyOn(HTMLInputElement.prototype, 'click')
    const onSubmit = await renderInput('project')
    const browse = screen.getByRole('button', { name: 'Browse location' })
    const picker = screen.getByLabelText<HTMLInputElement>(
      'Choose a folder to browse'
    )
    const form = screen.getByRole('form', { name: 'Project source' })
    expect(picker.webkitdirectory).toBe(true)

    const main = new File([''], 'main.kcl')
    Object.defineProperty(main, 'webkitRelativePath', {
      value: 'Downloads/Bracket/main.kcl',
    })
    const archive = new File([''], 'Exported.ZIP')
    Object.defineProperty(archive, 'webkitRelativePath', {
      value: 'Downloads/Exported.ZIP',
    })
    const files = [main, archive]

    fireEvent.click(browse)
    expect(click.mock.contexts[0]).toBe(picker)
    fireEvent.change(picker, { target: { files } })
    const choices = within(
      screen.getByRole('list', { name: 'Project sources in Downloads' })
    )
    expect(choices.getByRole('button', { name: archive.name })).toBeVisible()
    fireEvent.submit(form)
    expect(onSubmit).not.toHaveBeenCalled()

    fireEvent.click(choices.getByRole('button', { name: 'Bracket' }))
    fireEvent.submit(form)
    expect(onSubmit).toHaveBeenLastCalledWith({
      kind: 'folder',
      name: 'Bracket',
      rootPath: 'Downloads/Bracket',
      files: [main],
    })

    fireEvent.click(browse)
    fireEvent.change(picker, { target: { files } })
    fireEvent.click(screen.getByRole('button', { name: archive.name }))
    fireEvent.change(picker, { target: { files: [] } })
    expect(screen.getByRole('textbox')).toHaveValue(archive.name)
    fireEvent.submit(form)
    expect(onSubmit).toHaveBeenLastCalledWith({
      kind: 'zip',
      name: archive.name,
      file: archive,
    })

    expect(mocks.open).not.toHaveBeenCalled()

    const dropped = new File([''], 'Dropped.zip')
    const dataTransfer = new DataTransfer()
    dataTransfer.items.add(dropped)
    Object.defineProperty(dataTransfer, 'types', { value: ['Files'] })
    fireEvent.drop(form, { dataTransfer })
    expect(screen.getByRole('textbox')).toHaveValue('Dropped.zip')
    fireEvent.submit(form)
    expect(onSubmit).toHaveBeenLastCalledWith({
      kind: 'zip',
      name: 'Dropped.zip',
      file: dropped,
    })
  })
})
