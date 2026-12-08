import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@src/lib/browserSaveFile', () => ({
  browserSaveFile: vi.fn(
    async (_blob: Blob, _name: string, _toastId: string) => {}
  ),
  prepareBrowserSaveFile: vi.fn(),
}))

import {
  browserSaveFile,
  prepareBrowserSaveFile,
} from '@src/lib/browserSaveFile'
import { exportSave, prepareExportDestination } from '@src/lib/exportSave'
import { testFileOperations } from '@src/lib/fileSystem/testScheduler'
import JSZip from 'jszip'

describe('saving exported bytes', () => {
  afterEach(() => vi.unstubAllGlobals())
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubGlobal('electron', undefined)
  })

  it('preserves a single binary file with typed bytes', async () => {
    const bytes = [0, 1, 127, 128, 254, 255]
    await exportSave({
      fileOperations: testFileOperations,
      files: [{ name: 'output.glb', contents: new Uint8Array(bytes) }],
      fileName: 'model.glb',
      toastId: 'export',
    })
    const [blob, name] = vi.mocked(browserSaveFile).mock.calls[0]
    expect(name).toBe('model.glb')
    expect(Array.from(new Uint8Array(await blob.arrayBuffer()))).toEqual(bytes)
  })

  it('preserves mixed text and binary files in a ZIP', async () => {
    const text = new TextEncoder().encode('{"asset":{"version":"2.0"}}')
    const binary = new Uint8Array([0, 128, 255, 1])
    await exportSave({
      fileOperations: testFileOperations,
      files: [
        { name: 'model.gltf', contents: text },
        { name: 'model.bin', contents: binary },
      ],
      fileName: 'model',
      toastId: 'export',
    })
    const [blob, name] = vi.mocked(browserSaveFile).mock.calls[0]
    expect(name).toBe('model.zip')
    const zip = await JSZip.loadAsync(await blob.arrayBuffer())
    expect(await zip.file('model.gltf')?.async('string')).toBe(
      new TextDecoder().decode(text)
    )
    expect(await zip.file('model.bin')?.async('uint8array')).toEqual(binary)
  })

  it('reserves a ZIP name before receiving standard glTF output', async () => {
    const write = vi.fn(async (_blob: Blob) => {})
    vi.mocked(prepareBrowserSaveFile).mockResolvedValue(write)
    const destination = await prepareExportDestination({
      fileOperations: testFileOperations,
      fileName: 'project.gltf',
      format: { type: 'gltf', storage: 'standard' },
    })
    expect(prepareBrowserSaveFile).toHaveBeenCalledWith('project.zip')
    expect(write).not.toHaveBeenCalled()
    if (!destination) throw new Error('Expected a reserved export destination')

    const model = new TextEncoder().encode('{"buffers":[{"uri":"model.bin"}]}')
    const mesh = new Uint8Array([127, 128, 255])
    await destination.write([
      { name: 'model.gltf', contents: model },
      { name: 'model.bin', contents: mesh },
    ])
    const [blob] = write.mock.calls[0]
    const zip = await JSZip.loadAsync(await blob.arrayBuffer())
    expect(await zip.file('model.gltf')?.async('uint8array')).toEqual(model)
    expect(await zip.file('model.bin')?.async('uint8array')).toEqual(mesh)
  })

  it('reserves the desktop path and skips writing a canceled export', async () => {
    const save = vi.fn().mockResolvedValue({
      canceled: false,
      filePath: '/exports/chosen.step',
    })
    const writeFile = vi.fn()
    vi.stubGlobal('electron', { process: { env: {} }, save })
    const destination = await prepareExportDestination({
      fileOperations: { ...testFileOperations, writeFile },
      fileName: 'project.step',
      format: { type: 'step' },
    })
    expect(save).toHaveBeenCalledTimes(1)
    expect(writeFile).not.toHaveBeenCalled()
    if (!destination) throw new Error('Expected a reserved export destination')

    const contents = new Uint8Array([1])
    const controller = new AbortController()
    controller.abort()
    await expect(
      destination.write([{ name: 'output.step', contents }], controller.signal)
    ).rejects.toMatchObject({ name: 'AbortError' })
    expect(writeFile).not.toHaveBeenCalled()

    await destination.write([{ name: 'output.step', contents }])
    expect(save).toHaveBeenCalledTimes(1)
    expect(writeFile).toHaveBeenCalledWith('/exports/chosen.step', contents)
  })
})
