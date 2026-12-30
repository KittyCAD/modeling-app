import { join } from 'node:path'
import { it, vi, expect } from 'vitest'
import { openMachineTestView } from '@src/lib/kcl/machine/hostTestUtils'
import { exportCurrentPartToSlicer } from '@src/lib/slicer/exportCurrentPartToSlicer'
import { SLICER_EXPORT_DEFINITIONS } from '@src/lib/slicer/slicerDefinitions'

it.each(['export', 'write', 'never'])(
  'checks the view before writing and launching when invalidated at %s',
  async (stage) => {
    const { owner, deps, dispose } = await openMachineTestView()
    const invoke = vi.fn().mockResolvedValue({ ok: true })
    const writeFile = vi.fn(async () => {
      if (stage === 'write') current = false
    })
    let current = true
    const exportFile = vi.fn(async () => {
      if (stage === 'export') current = false
      return [{ name: 'model.stl', contents: new Uint8Array([1]) }]
    })
    vi.stubGlobal('electron', {
      getPath: async () => '/test',
      path: { join },
      pluginIpc: { invoke },
    })
    try {
      await exportCurrentPartToSlicer(SLICER_EXPORT_DEFINITIONS[0], {
        output: {
          ast: owner.results.ast,
          currentFileName: 'model.kcl',
          hasErrors: () => false,
          isExecutingSignal: owner.results.isExecutingSignal,
          captureOutput: () => () => current,
          export: exportFile,
        },
        fileOperations: {
          ...deps.fileOperations,
          createDirectory: vi.fn(),
          writeFile,
        },
      })
      expect(exportFile).toHaveBeenCalledOnce()
      expect(writeFile).toHaveBeenCalledTimes(stage === 'export' ? 0 : 1)
      expect(invoke).toHaveBeenCalledTimes(stage === 'never' ? 1 : 0)
    } finally {
      vi.unstubAllGlobals()
      await dispose()
    }
  }
)
