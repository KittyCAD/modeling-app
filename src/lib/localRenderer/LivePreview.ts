import {
  isPreviewFile,
  MAX_PREVIEW_BYTES,
  type TessellationResponse,
} from '@src/clientSideScene/localRenderer/nativeBrep/protocol'
import type { LocalRendererHost } from '@src/clientSideScene/localRenderer/host'
import type { EngineCommand } from '@src/lang/std/artifactGraph'
import {
  GRID_OBJECT_ID,
  GRID_TEXT_OBJECT_ID,
} from '@src/lib/engineConnection/connectionManager'
import { reportRejection } from '@src/lib/trap'
import { isArray, isRecord, uuidv4 } from '@src/lib/utils'

type PreviewMesh = { positions: Float32Array; normals: Float32Array }

interface PreviewPresentation {
  version(): number
  isReady(): boolean
  canAccept(version: number): boolean
  show(mesh: PreviewMesh | null, version: number): void
  onFailure(): void
}

export class LivePreview {
  private disposed = false
  private nativePreviewWorker: Worker | null = null
  private nativePreviewBusy = false
  private nativePreviewUnavailable = false
  private previewSizeLimitReached = false
  private unsupportedPreviewConnectionId: string | undefined

  private get previewExportUnsupported() {
    return (
      this.unsupportedPreviewConnectionId !== undefined &&
      this.unsupportedPreviewConnectionId === this.host.commands.connection?.id
    )
  }
  private nativePreviewFailures = 0
  private nativePreviewTimeout: ReturnType<typeof setTimeout> | undefined
  private nativePreviewRevision = 0
  private pendingExecutionPreview: EngineCommand | null = null
  private executionPreviewTimer: ReturnType<typeof setTimeout> | undefined
  private executionPreviewInFlight = false
  private executionPreviewEnded = false
  private nextExecutionPreviewAt = 0

  constructor(
    private readonly host: Pick<LocalRendererHost, 'commands' | 'executing'>,
    private readonly presentation: PreviewPresentation
  ) {
    host.commands.executionBatchPreview = this.capture
    host.commands.endExecutionPreview = this.endExecutionPreview
  }

  startExecution() {
    this.cancelPending()
    this.stopBusyWorker()
    this.nativePreviewUnavailable = false
    this.previewSizeLimitReached = false
    this.nativePreviewFailures = 0
    this.executionPreviewInFlight = false
    this.executionPreviewEnded = false
    this.nextExecutionPreviewAt = performance.now() + 50
  }

  changeFile() {
    this.executionPreviewInFlight = false
    this.cancelPending()
    this.stopWorker()
  }

  stopBusyWorker() {
    if (this.nativePreviewBusy) this.stopWorker()
  }

  captureFailedExecution() {
    if (
      this.presentation.isReady() &&
      !this.executionPreviewInFlight &&
      !this.nativePreviewBusy &&
      !this.previewExportUnsupported &&
      !this.previewSizeLimitReached
    ) {
      void this.requestNativePreview().catch(reportRejection)
    }
  }

  dispose() {
    this.disposed = true
    this.cancelPending()
    if (this.host.commands.executionBatchPreview === this.capture) {
      this.host.commands.executionBatchPreview = undefined
    }
    if (this.host.commands.endExecutionPreview === this.endExecutionPreview) {
      this.host.commands.endExecutionPreview = undefined
    }
    this.stopWorker()
  }

  cancelPending() {
    clearTimeout(this.executionPreviewTimer)
    this.executionPreviewTimer = undefined
    this.pendingExecutionPreview = null
  }

  private readonly endExecutionPreview = () => {
    this.executionPreviewEnded = true
    this.cancelPending()
  }

  private deferExecutionPreview() {
    if (this.executionPreviewTimer !== undefined) return
    const version = this.presentation.version()
    this.executionPreviewTimer = setTimeout(
      () => {
        this.executionPreviewTimer = undefined
        const pending = this.pendingExecutionPreview
        if (
          this.disposed ||
          version !== this.presentation.version() ||
          !this.host.executing.peek()
        ) {
          this.pendingExecutionPreview = null
          return
        }
        if (pending) void this.capture(pending)
      },
      Math.max(50, this.nextExecutionPreviewAt - performance.now())
    )
  }

  private readonly capture = async (command: EngineCommand) => {
    const commands =
      command.type === 'modeling_cmd_batch_req'
        ? command.requests.map((request) => request.cmd)
        : command.type === 'modeling_cmd_req'
          ? [command.cmd]
          : []
    if (
      this.executionPreviewEnded ||
      this.host.commands.executionIsStale ||
      this.previewExportUnsupported ||
      this.previewSizeLimitReached
    )
      return
    if (
      !commands.some((cmd) => {
        if (
          cmd.type === 'object_visible' &&
          (cmd.object_id === GRID_OBJECT_ID ||
            cmd.object_id === GRID_TEXT_OBJECT_ID)
        )
          return false
        return /^(extrude|twist_extrude|revolve|loft|sweep|boolean_|surface_blend|import_files|set_object_transform|object_visible|remove_scene_objects|solid3d_(fillet|cut|shell|join|multi_join)|entity_(delete_children|linear_pattern|circular_pattern|mirror|clone))/.test(
          cmd.type
        )
      })
    )
      return
    if (
      !this.presentation.isReady() ||
      this.disposed ||
      !this.host.executing.peek() ||
      this.executionPreviewInFlight ||
      this.nativePreviewBusy ||
      this.nativePreviewUnavailable ||
      performance.now() < this.nextExecutionPreviewAt
    ) {
      if (
        !this.disposed &&
        this.host.executing.peek() &&
        !this.nativePreviewUnavailable
      ) {
        this.pendingExecutionPreview = command
        this.deferExecutionPreview()
      }
      return
    }

    this.cancelPending()
    await this.requestNativePreview()
  }

  private async requestNativePreview() {
    const version = this.presentation.version()
    const connectionId = this.host.commands.connection?.id
    const startedAt = performance.now()
    this.executionPreviewInFlight = true
    try {
      const id = uuidv4()
      const [response] = await this.host.commands.sendCommand(
        id,
        {
          command: {
            type: 'preview_export',
            compression: 'zstd',
            max_bytes: MAX_PREVIEW_BYTES,
            request_id: id,
          },
          range: [0, 0, 0],
          idToRangeMap: {},
        },
        true
      )
      if (
        !this.presentation.canAccept(version) ||
        connectionId !== this.host.commands.connection?.id ||
        !('resp' in response) ||
        response.resp.type !== 'export'
      )
        return
      const file = response.resp.data.files.find(isPreviewFile)
      if (!file) {
        this.nativePreviewUnavailable = true
        console.warn(
          '[Native B-rep preview] Engine did not return a preview 3DM.'
        )
        return
      }
      const snapshot = new Uint8Array(file.contents)
      this.submitNativePreview(snapshot, version, connectionId)
    } catch (error) {
      if (this.disposed || connectionId !== this.host.commands.connection?.id)
        return
      const hasError = (matches: (error: Record<string, unknown>) => boolean) =>
        isArray(error) &&
        error.some(
          (response) =>
            isRecord(response) &&
            isArray(response.errors) &&
            response.errors.some((e) => isRecord(e) && matches(e))
        )
      if (
        connectionId !== undefined &&
        hasError((e) => e.error_code === 'invalid_json')
      ) {
        this.unsupportedPreviewConnectionId = connectionId
        this.cancelPending()
      } else if (this.presentation.canAccept(version)) {
        if (hasError((e) => e.error_code === 'preview_too_large')) {
          this.previewSizeLimitReached = true
          this.cancelPending()
        } else if (
          hasError((e) => e.message === 'No visible solids to export')
        ) {
          this.nativePreviewFailures = 0
          this.presentation.show(null, version)
        } else {
          this.failNativePreview(error, version)
        }
      }
    } finally {
      if (version === this.presentation.version()) {
        this.executionPreviewInFlight = false
        this.nextExecutionPreviewAt =
          performance.now() +
          Math.max(50, Math.min(500, performance.now() - startedAt))
      }
    }
  }

  private submitNativePreview(
    snapshot: Uint8Array<ArrayBuffer>,
    version: number,
    connectionId: string | undefined
  ) {
    try {
      this.nativePreviewWorker ??= new Worker(
        new URL(
          '../../clientSideScene/localRenderer/nativeBrep/worker.ts',
          import.meta.url
        ),
        { type: 'module' }
      )
    } catch (error) {
      this.failNativePreview(error, version)
      return
    }
    const revision = ++this.nativePreviewRevision
    const worker = this.nativePreviewWorker
    const ownsPreview = () => {
      if (worker !== this.nativePreviewWorker) return false
      if (connectionId === this.host.commands.connection?.id) return true
      this.stopWorker()
      return false
    }
    this.nativePreviewBusy = true
    worker.onmessage = (event: MessageEvent<TessellationResponse>) => {
      if (!ownsPreview()) return
      const result = event.data
      if (result.id !== this.nativePreviewRevision) return
      this.nativePreviewBusy = false
      clearTimeout(this.nativePreviewTimeout)
      if (!this.presentation.canAccept(version)) return
      if ('error' in result) {
        this.failNativePreview(result.error, version)
        return
      }
      this.nativePreviewFailures = 0
      this.presentation.show(result, version)
    }
    worker.onerror = (event) => {
      if (!ownsPreview()) return
      this.failNativePreview(event.message, version)
    }
    clearTimeout(this.nativePreviewTimeout)
    this.nativePreviewTimeout = setTimeout(() => {
      if (ownsPreview())
        this.failNativePreview('Tessellation timed out', version)
    }, 30_000)
    try {
      worker.postMessage({ id: revision, snapshot, refinement: 0 }, [
        snapshot.buffer,
      ])
    } catch (error) {
      this.failNativePreview(error, version)
    }
  }

  private stopWorker() {
    clearTimeout(this.nativePreviewTimeout)
    this.nativePreviewTimeout = undefined
    const worker = this.nativePreviewWorker
    this.nativePreviewWorker = null
    this.nativePreviewBusy = false
    if (worker) {
      worker.onmessage = null
      worker.onerror = null
      worker.terminate()
    }
  }

  private failNativePreview(error: unknown, version: number) {
    this.stopWorker()
    if (version !== this.presentation.version() || this.disposed) return
    this.nativePreviewFailures += 1
    this.nativePreviewUnavailable = this.nativePreviewFailures >= 3
    console.warn('[Native B-rep preview] Snapshot skipped', error)
    this.presentation.onFailure()
  }
}
