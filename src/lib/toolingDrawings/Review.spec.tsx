import { beforeAll, expect, it, vi, afterEach } from 'vitest'
import {
  project,
  type ViewSpec,
  type Projection,
} from '@src/lib/kcl/drawings/mesh/project'
import type { Model } from '@src/lib/kcl/drawings/mesh/model'
import JSZip from 'jszip'
import {
  render,
  screen,
  fireEvent,
  waitFor,
  cleanup,
  within,
} from '@testing-library/react'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { createTestKclExecutionSettings } from '@src/lib/kcl/scene/executionSettingsTestUtils'
import { createSettings } from '@src/lib/settings/initialSettings'
import { loadWasm } from '@src/unitTestUtils'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import { Review } from '@src/lib/toolingDrawings/Review'

vi.mock('@src/lib/boot', () => ({ useApp: vi.fn() }))
let wasm: Promise<ModuleType>
beforeAll(async () => {
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
  wasm = loadWasm()
  await wasm
}, 15000)
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

class LocalWorker {
  model?: Model
  onmessage?: (e: { data: { key: string; drawing: Projection } }) => void
  postMessage({
    model,
    spec,
    key,
  }: {
    model?: Model
    spec?: ViewSpec
    key: string
  }) {
    if (model) this.model = model
    if (spec && this.model)
      this.onmessage?.({ data: { key, drawing: project(this.model, spec) } })
  }
  terminate() {
    this.model = undefined
  }
}

it('renders the drawing, edits a child section, and undoes the change', async () => {
  const settings = createTestKclExecutionSettings(() => createSettings())
  vi.stubGlobal('Worker', LocalWorker)
  const artifacts: Blob[] = []
  vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
    if (blob instanceof Blob) artifacts.push(blob)
    return 'blob:local'
  })
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  render(<Review wasm={wasm} settings={settings.configuration.peek()} />)
  const drawing = await screen.findByLabelText(
    'Tooling layout drawing',
    {},
    { timeout: 7000 }
  )
  const save = screen.getByRole('button', { name: 'Export SVG' })
  await waitFor(() => expect(save).toBeEnabled(), { timeout: 8000 })
  expect(within(drawing).getByText('H1-100-02')).toBeTruthy()
  expect(within(drawing).getByText('SECTION H-H')).toBeTruthy()
  fireEvent.click(save)
  const exported = await artifacts.at(-1)?.text()
  expect(exported).toContain('REFERENCE ONLY')
  expect(exported).not.toContain('data-ui')
  fireEvent.click(screen.getByRole('button', { name: 'Export pair' }))
  await waitFor(() => expect(artifacts).toHaveLength(2))
  const zip = await JSZip.loadAsync(await artifacts[1].arrayBuffer())
  expect(Object.keys(zip.files).sort()).toEqual([
    'hammer1.glb',
    'hammer1.kcl',
    'turned.kcl',
  ])
  fireEvent.click(screen.getByRole('button', { name: 'Project' }))
  await waitFor(() => expect(artifacts).toHaveLength(3))
  const bytes = await artifacts[2].arrayBuffer()
  const projectFiles = await JSZip.loadAsync(bytes)
  expect(
    Object.keys(projectFiles.files).filter((file) => file.endsWith('.glb'))
  ).toHaveLength(8)
  expect(await projectFiles.file('main.kcl')?.async('string')).toContain(
    'import die4 from "die4.kcl"'
  )
  const first = await zip.file('hammer1.kcl')?.async('string')
  if (!first) throw new Error('Missing assembly')
  zip.file('hammer1.kcl', first.replace('H1-100-02', 'H1-104-03'))
  const update = await zip.generateAsync({ type: 'blob' })
  fireEvent.change(screen.getByLabelText('Import drawing ZIP'), {
    target: { files: [new File([update], 'hammer1.zip')] },
  })
  await waitFor(
    () => expect(within(drawing).getByText('H1-104-03')).toBeTruthy(),
    { timeout: 5000 }
  )
  expect(within(drawing).getByText('D2-100-03')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Section F-F' }))
  expect(screen.getByRole('button', { name: 'die2.kcl' })).toBeTruthy()
  const slider = screen.getByRole('slider', { name: 'Cut position' })
  fireEvent.change(slider, { target: { value: '30' } })
  fireEvent.keyUp(slider, { key: 'ArrowLeft' })
  await waitFor(() => expect(save).toBeEnabled(), { timeout: 5000 })
  expect(slider).toHaveValue('30')
  expect(within(drawing).getByText('D2-100-03')).toBeTruthy()
  expect(within(drawing).queryByText('D2-139-03')).toBeNull()
  fireEvent.change(screen.getByLabelText('Pair scale'), {
    target: { value: '0.5' },
  })
  await within(drawing).findByText('SECTION F-F (1:2)', {}, { timeout: 4000 })
  fireEvent.click(screen.getByLabelText('GD&T'))
  await waitFor(
    () => expect(within(drawing).queryByText('D2-100-03')).toBeNull(),
    { timeout: 4000 }
  )
  expect(within(drawing).getByText('H1-104-03')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
  await waitFor(
    () => expect(within(drawing).getByText('D2-100-03')).toBeTruthy(),
    { timeout: 4000 }
  )
  fireEvent.click(
    screen.getByRole('button', { name: 'Edit title block & revisions' })
  )
  expect(screen.getByLabelText('KCL file')).toHaveValue('border.kcl')
}, 30000)
