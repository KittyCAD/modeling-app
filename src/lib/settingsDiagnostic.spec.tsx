import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { act, render, screen } from '@testing-library/react'
import toast from 'react-hot-toast'
import { expect, it, vi } from 'vitest'
import { AppToaster } from '@src/components/AppToaster'
import { initialiseWasmNode } from '@src/lang/wasmUtilsNode'
import { getAppSettingsFilePath, readAppSettingsFile } from '@src/lib/desktop'
import { testFileOperations } from '@src/lib/fileSystem/testScheduler'
import fsZds, { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'

it.each([
  ['base_unit = "', 'invalid basic string'],
  ['base_unit = "bad"', 'unknown variant'],
])(
  'shows the parse error for %s and reads the repaired file',
  async (line, detail) => {
    const wasm = await initialiseWasmNode()
    await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
    const root = await mkdtemp(path.join(tmpdir(), 'studio-settings-'))
    const getPath = vi.spyOn(fsZds, 'getPath').mockResolvedValue(root)
    const load = () => readAppSettingsFile(testFileOperations, wasm)
    try {
      const file = await getAppSettingsFilePath()
      await mkdir(path.dirname(file), { recursive: true })
      render(<AppToaster />)
      await act(load)
      expect(screen.queryByRole('status')).toBeNull()

      const settings =
        '[settings.app.appearance]\ntheme = "light"\n[settings.modeling]\n'
      const broken = settings + line
      await writeFile(file, broken)
      await act(load)
      const status = screen.getByRole('status')
      expect(status).toBeVisible()
      expect(status).toHaveTextContent('settings.toml')
      expect(status).toHaveTextContent('line 4')
      expect(status).toHaveTextContent(detail)
      expect(await readFile(file, 'utf8')).toBe(broken)

      act(() => toast.remove())
      await writeFile(file, settings + 'base_unit = "cm"')
      const repaired = await act(load)
      expect(repaired.settings?.app?.appearance?.theme).toBe('light')
      expect(repaired.settings?.modeling?.base_unit).toBe('cm')
      expect(screen.queryByRole('status')).toBeNull()
    } finally {
      act(() => toast.remove())
      getPath.mockRestore()
      await rm(root, { recursive: true, force: true })
    }
  }
)
