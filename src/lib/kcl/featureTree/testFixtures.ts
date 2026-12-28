import { projectFsManager } from '@src/lang/std/fileSystemManager'
import { assertParse, type OperationsByModule } from '@src/lang/wasm'
import type { ModelingMachineInput } from '@src/machines/modelingSharedTypes'
import { assert, vi } from 'vitest'

export async function executeBracketProject({
  rustContext,
  wasmInstance,
}: ModelingMachineInput) {
  const main = '/project/main.kcl'
  const path = '/project/bracket.kcl'
  const code = `@settings(kclVersion = 3.0)
import "bracket.kcl" as bracket
fn size() { return 2mm }
bracket`
  const part = `@settings(kclVersion = 3.0)
profile = sketch(on = XY) {
  perimeter = circle(start = [10mm, 0mm], center = [0mm, 0mm])
}
body = extrude(region(segments = [profile.perimeter]), length = 5mm)`
  await rustContext.sendOpenProject(main, [
    { id: 0, path: main, text: code },
    { id: 1, path, text: part },
  ])
  const ast = assertParse(code, wasmInstance)
  const files: { readFile(path: string): Promise<Buffer> } = projectFsManager
  const read = vi.spyOn(files, 'readFile').mockResolvedValue(Buffer.from(part))
  try {
    const result = await rustContext.executeMock(ast, {}, main, false)
    return { code, ast, path, result }
  } finally {
    read.mockRestore()
  }
}

/** Raw history can be nonempty even when all calls are filtered from the tree. */
export function countedExecution(count: number) {
  return {
    get map(): never {
      return assert.fail('Unexpected operation history read')
    },
    featureTree: {
      getOperationCount: () => count,
      getParameterRuns: vi.fn(() => []),
      getNumericVariables: () => [],
      getOperationForSourceRange: () => null,
      getRoots: vi.fn(() => []),
      getChildren: vi.fn(() => []),
      getOperation: vi.fn(() => null),
      isHidden: vi.fn(() => false),
      getHiddenMask: vi.fn(() => new Uint8Array()),
      getHideOperation: vi.fn(() => null),
    },
  } satisfies OperationsByModule
}
