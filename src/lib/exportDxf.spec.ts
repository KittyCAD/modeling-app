import type { WebSocketResponse } from '@kittycad/lib'
import type { StdLibCallOp } from '@src/lang/queryAst'
import type { Artifact } from '@src/lang/std/artifactGraph'
import { exportSketchToDxf } from '@src/lib/exportDxf'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { err } from '@src/lib/trap'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const { mockElectron } = vi.hoisted(() => {
  // Mock window.electron for desktop environment tests
  const mockElectron = {
    writeFile: vi.fn(),
    readdir: vi.fn(),
    access: vi.fn(),
    getPath: vi.fn(),
    cp: vi.fn(),
    rm: vi.fn(),
    mkdir: vi.fn(),
    rename: vi.fn(),
    path: {
      join: vi.fn(),
      resolve: vi.fn(),
      relative: vi.fn(),
      extname: vi.fn(),
      sep: '/',
      basename: vi.fn(),
      dirname: vi.fn(),
    },
    stat: vi.fn(),
    statIsDirectory: vi.fn(),
    exists: vi.fn(),
    readFile: vi.fn(),
    platform: 'linux',
    save: vi.fn(),
    os: {
      isMac: false,
      isWindows: false,
      isLinux: true,
    },
    process: {
      env: {
        NODE_ENV: 'development',
      },
    },
    getAppTestProperty: vi.fn(),
    packageJson: {
      name: '',
    },
  }

  // Setup global window.electron mock
  vi.stubGlobal('window', {
    electron: mockElectron,
    localStorage: {
      getItem: (key: string) => undefined,
    },
  })

  return { mockElectron }
})

beforeAll(async () => {
  await moduleFsViaModuleImport({
    type: StorageName.ElectronFS,
    options: {},
  })
})

// Mock dependencies
const createMockDependencies = (): Parameters<typeof exportSketchToDxf>[1] => ({
  fileOperations: {
    createDirectory: vi.fn().mockResolvedValue(undefined),
    stat: vi.fn(),
    writeFile: mockElectron.writeFile,
  } as unknown as FileOperationsRegistryService,
  engineCommandManager: {
    sendSceneCommand: vi.fn(),
    engineConnection: undefined,
    pendingCommands: {},
    sendCommand: vi.fn(),
    waitForAllModelingCommands: vi.fn().mockResolvedValue([]),
    rejectAllModelingCommands: vi.fn(),
    tearDown: vi.fn(),
  } as any,
  kclManager: {
    artifactGraph: new Map(),
    ast: {
      body: [],
      start: 0,
      end: 0,
      moduleId: 'test-module',
    },
    wasmInstancePromise: vi.importActual('@rust/kcl-wasm-lib/pkg/kcl_wasm_lib'),
  } as any,
  toast: {
    error: vi.fn(),
    loading: vi.fn().mockReturnValue('toast-id'),
    success: vi.fn(),
    dismiss: vi.fn(),
  },
  uuidv4: vi.fn().mockReturnValue('test-uuid'),
  base64Decode: vi.fn(),
  browserSaveFile: vi.fn(),
})

const createMockOperation = (): StdLibCallOp => ({
  type: 'StdLibCall',
  name: 'startSketchOn',
  unlabeledArg: null,
  labeledArgs: {},
  nodePath: {
    steps: [
      { type: 'ProgramBodyItem', index: 0 },
      { type: 'ExpressionStatementExpr' },
      { type: 'CallCallee' },
    ],
  },
  sourceRange: [0, 0, 0],
})

const createMockSketchBlockOperation = (): Parameters<
  typeof exportSketchToDxf
>[0] => ({
  type: 'GroupBegin',
  group: {
    type: 'SketchBlock',
    sketchId: 1,
  },
  nodePath: {
    steps: [{ type: 'ProgramBodyItem', index: 0 }],
  },
  sourceRange: [10, 20, 0],
})

describe('DXF Export', () => {
  let mockDeps: Parameters<typeof exportSketchToDxf>[1]
  let mockOperation: StdLibCallOp

  beforeEach(() => {
    mockDeps = createMockDependencies()
    mockOperation = createMockOperation()
    vi.clearAllMocks()

    // Reset electron mock
    vi.mocked(mockElectron.getAppTestProperty).mockReset()
    vi.mocked(mockElectron.path.join).mockReset()
    vi.mocked(mockElectron.mkdir).mockReset()
  })

  describe('exportSketchToDxf', () => {
    it('should successfully export DXF in browser environment', async () => {
      // Setup: valid plane artifact with pathIds
      const planeArtifact: Artifact = {
        id: 'plane-id',
        type: 'plane',
        pathIds: ['path-1', 'path-2'],
        codeRef: {
          nodePath: mockOperation.nodePath,
          range: [0, 0, 0],
          pathToNode: [],
        },
      }
      const pathArtifact1: Artifact = {
        id: 'path-1',
        type: 'path',
        subType: 'sketch',
        planeId: 'plane-id',
        segIds: [],
        codeRef: {
          nodePath: mockOperation.nodePath,
          range: [0, 0, 0],
          pathToNode: [],
        },
        trajectorySweepId: null,
        consumed: false,
      }
      const pathArtifact2: Artifact = {
        id: 'path-2',
        type: 'path',
        subType: 'sketch',
        planeId: 'plane-id',
        segIds: [],
        compositeSolidId: 'solid-1',
        codeRef: {
          nodePath: mockOperation.nodePath,
          range: [0, 0, 0],
          pathToNode: [],
        },
        trajectorySweepId: null,
        consumed: false,
      }

      mockDeps.kclManager.artifactGraph.set('plane-id', planeArtifact)
      mockDeps.kclManager.artifactGraph.set('path-1', pathArtifact1)
      mockDeps.kclManager.artifactGraph.set('path-2', pathArtifact2)

      // Mock successful engine response
      const mockResponse: WebSocketResponse = {
        success: true,
        resp: {
          type: 'modeling',
          data: {
            modeling_response: {
              type: 'export2d',
              data: {
                files: [{ contents: 'base64-content', name: 'sketch.dxf' }],
              },
            },
          },
        },
      }
      vi.mocked(
        // eslint-disable-next-line @typescript-eslint/unbound-method
        mockDeps.engineCommandManager.sendSceneCommand
      ).mockResolvedValue(mockResponse)

      // Mock successful base64 decode
      const mockDecodedData = new ArrayBuffer(8)
      vi.mocked(mockDeps.base64Decode).mockImplementation((input: string) => {
        if (!input) return new Error('Invalid base64 input')
        return mockDecodedData
      })

      vi.mocked(mockDeps.browserSaveFile).mockResolvedValue(undefined)
      mockElectron.save.mockResolvedValue({
        canceled: false,
        filePath: '/path/to/sketch.dxf',
      })

      const result = await exportSketchToDxf(mockOperation, mockDeps)

      expect(result).toBe(true)
      expect(
        // eslint-disable-next-line @typescript-eslint/unbound-method
        mockDeps.engineCommandManager.sendSceneCommand
      ).toHaveBeenCalledWith(
        {
          type: 'modeling_cmd_req',
          cmd_id: 'test-uuid',
          cmd: {
            type: 'export2d',
            entity_ids: ['path-1', 'solid-1'],
            format: {
              type: 'dxf',
              storage: 'ascii',
            },
          },
        },
        true
      )
      expect(mockElectron.save).toHaveBeenCalledWith({
        defaultPath: 'sketch.dxf',
        filters: [
          {
            extensions: ['dxf'],
            name: 'DXF files',
          },
        ],
      })
    })

    it('should successfully export DXF for sketch block operations', async () => {
      const sketchBlockOperation = createMockSketchBlockOperation()
      const sketchBlockArtifact: Artifact = {
        id: 'sketch-block-1',
        type: 'sketchBlock',
        pathId: 'path-1',
        sketchId: 1,
        visualEditingDisabled: false,
        codeRef: {
          nodePath: sketchBlockOperation.nodePath,
          range: sketchBlockOperation.sourceRange,
          pathToNode: [],
        },
      }
      const pathArtifact: Artifact = {
        id: 'path-1',
        type: 'path',
        subType: 'sketch',
        planeId: 'plane-id',
        segIds: [],
        codeRef: {
          nodePath: sketchBlockOperation.nodePath,
          range: sketchBlockOperation.sourceRange,
          pathToNode: [],
        },
        trajectorySweepId: null,
        consumed: false,
        sketchBlockId: 'sketch-block-1',
      }

      mockDeps.kclManager.artifactGraph.set(
        'sketch-block-1',
        sketchBlockArtifact
      )
      mockDeps.kclManager.artifactGraph.set('path-1', pathArtifact)

      const mockResponse: WebSocketResponse = {
        success: true,
        resp: {
          type: 'modeling',
          data: {
            modeling_response: {
              type: 'export2d',
              data: {
                files: [{ contents: 'base64-content', name: 'sketch.dxf' }],
              },
            },
          },
        },
      }
      vi.mocked(
        // eslint-disable-next-line @typescript-eslint/unbound-method
        mockDeps.engineCommandManager.sendSceneCommand
      ).mockResolvedValue(mockResponse)

      vi.mocked(mockDeps.base64Decode).mockReturnValue(new ArrayBuffer(8))
      mockElectron.save.mockResolvedValue({
        canceled: false,
        filePath: '/path/to/sketch.dxf',
      })

      const result = await exportSketchToDxf(sketchBlockOperation, mockDeps)

      expect(result).toBe(true)
      expect(
        // eslint-disable-next-line @typescript-eslint/unbound-method
        mockDeps.engineCommandManager.sendSceneCommand
      ).toHaveBeenCalledWith(
        {
          type: 'modeling_cmd_req',
          cmd_id: 'test-uuid',
          cmd: {
            type: 'export2d',
            entity_ids: ['path-1'],
            format: {
              type: 'dxf',
              storage: 'ascii',
            },
          },
        },
        true
      )
    })

    it('should successfully export DXF in desktop environment', async () => {
      // Setup: valid plane artifact with pathIds
      const planeArtifact: Artifact = {
        id: 'plane-id',
        type: 'plane',
        pathIds: ['path-1'],
        codeRef: {
          nodePath: mockOperation.nodePath,
          range: [0, 0, 0],
          pathToNode: [],
        },
      }
      const pathArtifact: Artifact = {
        id: 'path-1',
        type: 'path',
        subType: 'sketch',
        planeId: 'plane-id',
        segIds: [],
        codeRef: {
          nodePath: mockOperation.nodePath,
          range: [0, 0, 0],
          pathToNode: [],
        },
        trajectorySweepId: null,
        consumed: false,
      }

      mockDeps.kclManager.artifactGraph.set('plane-id', planeArtifact)
      mockDeps.kclManager.artifactGraph.set('path-1', pathArtifact)

      // Mock successful engine response
      const mockResponse: WebSocketResponse = {
        success: true,
        resp: {
          type: 'modeling',
          data: {
            modeling_response: {
              type: 'export2d',
              data: {
                files: [{ contents: 'base64-content', name: 'sketch.dxf' }],
              },
            },
          },
        },
      }
      vi.mocked(
        // eslint-disable-next-line @typescript-eslint/unbound-method
        mockDeps.engineCommandManager.sendSceneCommand
      ).mockResolvedValue(mockResponse)

      // Mock successful base64 decode
      const mockDecodedData = new ArrayBuffer(8)
      vi.mocked(mockDeps.base64Decode).mockImplementation((input: string) => {
        if (!input) return new Error('Invalid base64 input')
        return mockDecodedData
      })

      mockElectron.save.mockResolvedValue({
        canceled: false,
        filePath: '/path/to/sketch.dxf',
      })
      mockElectron.writeFile.mockResolvedValue(undefined)

      const result = await exportSketchToDxf(mockOperation, mockDeps)

      expect(result).toBe(true)

      expect(mockElectron.save).toHaveBeenCalledWith({
        defaultPath: 'sketch.dxf',
        filters: [
          {
            name: 'DXF files',
            extensions: ['dxf'],
          },
        ],
      })
      expect(mockElectron.writeFile).toHaveBeenCalledWith(
        '/path/to/sketch.dxf',
        expect.any(Uint8Array)
      )
      expect(mockDeps.toast.success).toHaveBeenCalledWith(
        'DXF export completed.',
        { id: 'toast-id' }
      )

      mockElectron.process.env.NODE_ENV = 'test'
      try {
        mockElectron.getAppTestProperty.mockResolvedValue('/test-settings')
        mockElectron.path.join.mockImplementation((...parts: string[]) =>
          parts.join(mockElectron.path.sep)
        )

        const testResult = await exportSketchToDxf(mockOperation, mockDeps)

        expect(testResult).toBe(true)
        expect(mockDeps.fileOperations.createDirectory).toHaveBeenCalledWith(
          '/test-settings/downloads-during-playwright'
        )
        expect(mockElectron.writeFile).toHaveBeenCalledWith(
          '/test-settings/downloads-during-playwright/sketch.dxf',
          expect.any(Uint8Array)
        )
      } finally {
        mockElectron.process.env.NODE_ENV = 'development'
      }
    })

    it('should return error when plane artifact is not found', async () => {
      // Setup: empty artifact graph
      mockDeps.kclManager.artifactGraph.clear()

      const result = await exportSketchToDxf(mockOperation, mockDeps)

      expect(err(result)).toBe(true)
      if (err(result)) {
        expect(result.message).toBe('Could not find plane artifact')
      }
      expect(mockDeps.toast.error).toHaveBeenCalledWith(
        'Could not find sketch for DXF export.'
      )
    })

    it('should return error when plane artifact with empty pathIds', async () => {
      // Test case 1: plane artifact without pathIds
      const planeArtifactNoPathIds: Artifact = {
        id: 'plane-id',
        type: 'plane',
        pathIds: [],
        codeRef: {
          nodePath: mockOperation.nodePath,
          range: [0, 0, 0],
          pathToNode: [],
        },
      }
      mockDeps.kclManager.artifactGraph.set('plane-id', planeArtifactNoPathIds)

      let result = await exportSketchToDxf(mockOperation, mockDeps)

      expect(err(result)).toBe(true)
      if (err(result)) {
        expect(result.message).toBe('Could not find path IDs')
      }
      expect(mockDeps.toast.error).toHaveBeenCalledWith(
        'Could not find sketch profiles for DXF export.'
      )

      // Test case 2: plane artifact with pathIds but no path artifacts in graph
      vi.clearAllMocks()
      mockDeps.kclManager.artifactGraph.clear()

      const planeArtifactEmptyPaths: Artifact = {
        id: 'plane-id',
        type: 'plane',
        pathIds: ['path-1'],
        codeRef: {
          nodePath: mockOperation.nodePath,
          range: [0, 0, 0],
          pathToNode: [],
        },
      }
      mockDeps.kclManager.artifactGraph.set('plane-id', planeArtifactEmptyPaths)

      result = await exportSketchToDxf(mockOperation, mockDeps)

      expect(err(result)).toBe(true)
      if (err(result)) {
        expect(result.message).toBe('Could not find sketch entities')
      }
      expect(mockDeps.toast.error).toHaveBeenCalledWith(
        'Could not find sketch entities for DXF export.'
      )
    })

    it('should handle engine command failures and errors', async () => {
      // Setup: valid plane artifact
      const planeArtifact: Artifact = {
        id: 'plane-id',
        type: 'plane',
        pathIds: ['path-1'],
        codeRef: {
          nodePath: mockOperation.nodePath,
          range: [0, 0, 0],
          pathToNode: [],
        },
      }
      const pathArtifact: Artifact = {
        id: 'path-1',
        type: 'path',
        subType: 'sketch',
        planeId: 'plane-id',
        segIds: [],
        codeRef: {
          nodePath: mockOperation.nodePath,
          range: [0, 0, 0],
          pathToNode: [],
        },
        trajectorySweepId: null,
        consumed: false,
      }

      mockDeps.kclManager.artifactGraph.set('plane-id', planeArtifact)
      mockDeps.kclManager.artifactGraph.set('path-1', pathArtifact)

      // Test case 1: Engine command failure
      const mockFailedResponse: WebSocketResponse = {
        success: false,
        errors: [{ message: 'Engine error', error_code: 'bad_request' }],
      }
      vi.mocked(
        // eslint-disable-next-line @typescript-eslint/unbound-method
        mockDeps.engineCommandManager.sendSceneCommand
      ).mockResolvedValue([mockFailedResponse])

      let result = await exportSketchToDxf(mockOperation, mockDeps)

      expect(err(result)).toBe(true)
      if (err(result)) {
        expect(result.message).toBe('Engine error')
      }
      expect(mockDeps.toast.error).toHaveBeenCalledWith('Engine error', {
        id: 'toast-id',
      })

      const disconnected: WebSocketResponse = {
        success: false,
        errors: [
          {
            message:
              'no connection to send on, connection manager called tearDown(). cmdId: test-uuid',
            error_code: 'connection_problem',
          },
        ],
      }
      vi.clearAllMocks()
      vi.mocked(
        // eslint-disable-next-line @typescript-eslint/unbound-method
        mockDeps.engineCommandManager.sendSceneCommand
      ).mockResolvedValue([disconnected])
      const retryMessage =
        'The modeling connection was interrupted. Reconnect and try again.'
      await expect(exportSketchToDxf(mockOperation, mockDeps)).resolves.toEqual(
        new Error(retryMessage)
      )
      expect(mockDeps.toast.error).toHaveBeenCalledWith(retryMessage, {
        id: 'toast-id',
      })

      // Test case 2: Network/exception error
      vi.clearAllMocks()
      vi.mocked(
        // eslint-disable-next-line @typescript-eslint/unbound-method
        mockDeps.engineCommandManager.sendSceneCommand
      ).mockRejectedValue(new Error('Network error'))

      result = await exportSketchToDxf(mockOperation, mockDeps)

      expect(err(result)).toBe(true)
      if (err(result)) {
        expect(result.message).toBe('Network error')
      }
      expect(mockDeps.toast.error).toHaveBeenCalledWith(
        'Failed to export sketch to DXF.',
        { id: 'toast-id' }
      )
    })

    it('should handle user cancellation in desktop environment', async () => {
      // Setup: valid plane artifact
      const planeArtifact: Artifact = {
        id: 'plane-id',
        type: 'plane',
        pathIds: ['path-1'],
        codeRef: {
          nodePath: mockOperation.nodePath,
          range: [0, 0, 0],
          pathToNode: [],
        },
      }
      const pathArtifact: Artifact = {
        id: 'path-1',
        type: 'path',
        subType: 'sketch',
        planeId: 'plane-id',
        segIds: [],
        codeRef: {
          nodePath: mockOperation.nodePath,
          range: [0, 0, 0],
          pathToNode: [],
        },
        trajectorySweepId: null,
        consumed: false,
      }

      mockDeps.kclManager.artifactGraph.set('plane-id', planeArtifact)
      mockDeps.kclManager.artifactGraph.set('path-1', pathArtifact)

      // Mock successful engine response
      const mockResponse: WebSocketResponse = {
        success: true,
        resp: {
          type: 'modeling',
          data: {
            modeling_response: {
              type: 'export2d',
              data: {
                files: [{ contents: 'base64-content', name: 'sketch.dxf' }],
              },
            },
          },
        },
      }
      vi.mocked(
        // eslint-disable-next-line @typescript-eslint/unbound-method
        mockDeps.engineCommandManager.sendSceneCommand
      ).mockResolvedValue(mockResponse)

      // Mock successful base64 decode
      const mockDecodedData = new ArrayBuffer(8)
      vi.mocked(mockDeps.base64Decode).mockImplementation((input: string) => {
        if (!input) return new Error('Invalid base64 input')
        return mockDecodedData
      })

      mockElectron.save.mockResolvedValue({
        canceled: true,
        filePath: '',
      })

      const result = await exportSketchToDxf(mockOperation, mockDeps)

      expect(err(result)).toBe(true)
      if (err(result)) {
        expect(result.message).toBe('User canceled save')
      }
      expect(mockDeps.toast.dismiss).toHaveBeenCalledWith('toast-id')
      expect(mockElectron.writeFile).not.toHaveBeenCalled()
    })

    it('should prioritize DXF files when multiple files are returned', async () => {
      // Setup: valid plane artifact with pathIds
      const planeArtifact: Artifact = {
        id: 'plane-id',
        type: 'plane',
        pathIds: ['path-1'],
        codeRef: {
          nodePath: mockOperation.nodePath,
          range: [0, 0, 0],
          pathToNode: [],
        },
      }
      const pathArtifact: Artifact = {
        id: 'path-1',
        type: 'path',
        subType: 'sketch',
        planeId: 'plane-id',
        segIds: [],
        codeRef: {
          nodePath: mockOperation.nodePath,
          range: [0, 0, 0],
          pathToNode: [],
        },
        trajectorySweepId: null,
        consumed: false,
      }

      mockDeps.kclManager.artifactGraph.set('plane-id', planeArtifact)
      mockDeps.kclManager.artifactGraph.set('path-1', pathArtifact)

      // Mock engine response with multiple files - DXF should be prioritized
      const mockResponse: WebSocketResponse = {
        success: true,
        request_id: 'test-request-id',
        resp: {
          type: 'modeling',
          data: {
            modeling_response: {
              type: 'export2d',
              data: {
                files: [
                  { name: 'sketch.txt', contents: 'dGV4dC1jb250ZW50' },
                  { name: 'sketch1.dxf', contents: 'Zmlyc3QtZHhmLWNvbnRlbnQ=' }, // This should be selected (first DXF)
                  { name: 'sketch2.dxf', contents: 'c2Vjb25kLWR4Zi1jb250ZW50' }, // This should NOT be selected
                  { name: 'sketch.svg', contents: 'c3ZnLWNvbnRlbnQ=' },
                ],
              },
            },
          },
        },
      }
      vi.mocked(
        // eslint-disable-next-line @typescript-eslint/unbound-method
        mockDeps.engineCommandManager.sendSceneCommand
      ).mockResolvedValue(mockResponse)

      // Mock successful base64 decode for DXF content
      const mockDecodedData = new ArrayBuffer(8)
      vi.mocked(mockDeps.base64Decode).mockImplementation((input: string) => {
        if (!input) return new Error('Invalid base64 input')
        return mockDecodedData
      })

      vi.mocked(mockDeps.browserSaveFile).mockResolvedValue(undefined)
      mockElectron.save.mockResolvedValue({
        canceled: false,
        filePath: '/path/to/sketch.dxf',
      })

      const result = await exportSketchToDxf(mockOperation, mockDeps)

      expect(result).toBe(true)
      // Our logic correctly selects the first DXF file's content (sketch1.dxf)
      // but the filename comes from the sketch name, not the selected file name
      expect(mockDeps.base64Decode).toHaveBeenCalledWith(
        'Zmlyc3QtZHhmLWNvbnRlbnQ=',
        await mockDeps.kclManager.wasmInstancePromise
      )
      expect(mockElectron.save).toHaveBeenCalledWith({
        defaultPath: 'sketch.dxf',
        filters: [
          {
            extensions: ['dxf'],
            name: 'DXF files',
          },
        ],
      })
    })
  })
})
