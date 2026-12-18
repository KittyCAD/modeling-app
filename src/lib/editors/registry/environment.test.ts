import executorsExtension from '@src/lib/executors/registry'
import savingExtension from '@src/lib/save/registry'
import { editorSaveService } from '@src/lib/save/registry/contract'
import editorsExtension from '@src/lib/editors/registry'
import {
  codeEditorsExtensionFacet,
  editorsService,
  workspaceAreasFacet,
} from '@src/lib/editors/registry/contract'
import kclExtension from '@src/lib/kcl/registry'
import markdownExtension from '@src/lib/markdown/registry'
import { commandsFacet } from '@src/registry/contracts/commands'
import { Registry } from 'plankton'
import { afterEach, describe, expect, it, vi } from 'vitest'
describe('editor registration', () => {
  let registry: Registry | undefined
  afterEach(async () => {
    await registry?.dispose()
  })
  it('registers editors and save without feature grants', async () => {
    registry = new Registry()
    await registry.configure([
      editorsExtension,
      executorsExtension,
      savingExtension,
      markdownExtension,
      kclExtension,
    ])
    await vi.waitFor(() => {
      expect(registry!.get(workspaceAreasFacet).length > 0).toBe(true)
      expect(registry!.optional(editorsService) !== undefined).toBe(true)
      expect(registry!.optional(editorSaveService) !== undefined).toBe(true)
      expect(registry!.get(codeEditorsExtensionFacet).length > 0).toBe(true)
      const commands = registry!.get(commandsFacet)
      expect(commands.some(({ name }) => name === 'open-editor')).toBe(false)
      expect(commands.some(({ name }) => name === 'new-editor')).toBe(false)
    })
  })
})
