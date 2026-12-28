import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { Registry } from 'plankton'
import { afterEach, beforeAll, expect, it, vi } from 'vitest'
import { browserSaveFile } from '@src/lib/browserSaveFile'
import editorsExtension from '@src/lib/editors/registry'
import { editorsService } from '@src/lib/editors/registry/contract'
import { presentation, requireSuccess } from '@src/lib/editors/testViews'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import pdf from '@src/lib/pdf/registry'

vi.mock('@src/lib/browserSaveFile', () => ({
  browserSaveFile: vi.fn(async () => {}),
}))
beforeAll(async () => {
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

it.each([
  ['plan.pdf', new TextEncoder().encode('%PDF-1.4\n1 0 obj\nendobj\n%%EOF')],
  ['detail.PDF', new Uint8Array([0x25, 0x50, 0x44, 0x46, 0, 255])],
] as const)(
  'opens %s read-only and downloads the original bytes',
  async (name, bytes) => {
    await using registry = new Registry()
    await registry.configure([editorsExtension, pdf])
    const editors = registry.required(editorsService)
    const editor = requireSuccess(
      editors.openEditor('/parts/' + name, { bytes })
    )
    const instance = presentation(editors, editor)
    expect(editor.readOnly.value).toBe(true)
    const { available, binding } = editors.areaState(instance).value
    expect(available.map((area) => area.id)).toEqual(['pdf'])
    if (binding.type !== 'ready') throw new Error('Expected a PDF view')
    render(<binding.Component editor={editor} instance={instance} active />)
    fireEvent.click(await screen.findByRole('button', { name: 'Download PDF' }))
    const [[file, filename]] = vi.mocked(browserSaveFile).mock.calls
    expect(filename).toBe(name)
    expect(file.type).toBe('application/pdf')
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(bytes)
  }
)
