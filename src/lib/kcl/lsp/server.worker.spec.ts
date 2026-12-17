import type { KclRuntimeFlags } from '@rust/kcl-lib/bindings/KclRuntimeFlags'
import { afterEach, describe, expect, it, vi } from 'vitest'

type TestRuntimeFlags = KclRuntimeFlags & {
  use_new_parser: 'Off'
  test_flag: 'Off' | 'On'
}

const originalOnmessage = globalThis.onmessage

const mocks = vi.hoisted(() => ({
  order: [] as string[],
  run: vi.fn(
    async (_config: {
      files: { getAllFiles: (path: string) => Promise<string> }
    }) => {
      mocks.order.push('lsp-run')
    }
  ),
  setFlags: vi.fn(() => {
    mocks.order.push('set-flags')
  }),
  wasmInit: vi.fn(async () => {
    mocks.order.push('wasm-init')
    return {}
  }),
}))

vi.mock('@src/lib/fileSystem/workerBridge', () => ({
  createFileReadClient: () => ({
    listFiles: async (root: string) => [root + '/parts/side.kcl'],
  }),
}))

vi.mock('@rust/kcl-wasm-lib/pkg/kcl_wasm_lib?wasm-factory', () => ({
  default: () => ({
    Context: class {},
    default: mocks.wasmInit,
    initSync: vi.fn(),
    LspServerConfig: class {
      constructor(
        _input: unknown,
        _output: unknown,
        readonly files: { getAllFiles: (path: string) => Promise<string> }
      ) {}
    },
    lsp_run_kcl: mocks.run,
    set_kcl_runtime_flags: mocks.setFlags,
  }),
}))

describe('KCL LSP worker initialization', () => {
  afterEach(() => {
    globalThis.onmessage = originalOnmessage
    vi.unstubAllGlobals()
  })

  it.each(['On', 'Off'] as const)(
    'installs the payload with the test flag %s before starting the LSP',
    async (testFlag) => {
      // Reload the worker so each case installs its own message handler.
      vi.resetModules()
      mocks.order.length = 0
      vi.clearAllMocks()
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => ({
          arrayBuffer: async () => new ArrayBuffer(0),
        }))
      )
      await import('@src/lib/kcl/lsp/server.worker')
      const workerGlobal = globalThis as typeof globalThis & {
        onmessage: (event: MessageEvent) => void
      }
      const kclRuntimeFlags: TestRuntimeFlags = {
        use_new_parser: 'Off',
        test_flag: testFlag,
      }

      workerGlobal.onmessage(
        new MessageEvent('message', {
          data: {
            fileReads: {},
            wasmUrl: '/kcl.wasm',
            token: 'token',
            apiBaseUrl: 'https://api.example.com',
            kclRuntimeFlags,
          },
        })
      )

      await vi.waitFor(() => {
        expect(mocks.run).toHaveBeenCalledTimes(1)
      })
      const [config] = mocks.run.mock.calls[0]
      expect(await config.files.getAllFiles('/one')).toBe(
        '["/one/parts/side.kcl"]'
      )
      expect(mocks.order).toEqual(['wasm-init', 'set-flags', 'lsp-run'])
      expect(mocks.setFlags).toHaveBeenCalledWith(
        JSON.stringify(kclRuntimeFlags)
      )
    }
  )
})
