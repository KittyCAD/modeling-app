import { getNodeFromPath } from '@src/lang/queryAst'
import { assertParse } from '@src/lang/wasm'
import { loadWasm } from '@src/unitTestUtils'
import { expect, it, vi } from 'vitest'

it.each([false, true])(
  'returns a missing path error without recasting the program (suppressNoise=%s)',
  async (suppressNoise) => {
    const instance = await loadWasm()
    const recast = vi.spyOn(instance, 'recast_wasm')
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const result = getNodeFromPath(
        assertParse('', instance),
        [
          ['body', ''],
          [0, 'index'],
        ],
        instance,
        'VariableDeclaration',
        false,
        suppressNoise
      )
      expect(result).toBeInstanceOf(Error)
      expect(recast).not.toHaveBeenCalled()
      expect(log.mock.calls.length > 0).toBe(!suppressNoise)
    } finally {
      log.mockRestore()
      recast.mockRestore()
    }
  }
)
