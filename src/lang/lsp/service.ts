import {
  serveFileReads,
  type FileReadOperations,
} from '@src/lib/fileSystem/workerBridge'
import {
  FromServer,
  IntoServer,
  LanguageServerClient,
  LspWorkerEventType,
} from '@kittycad/codemirror-lsp-client'
import type { KclRuntimeFlags } from '@rust/kcl-lib/bindings/KclRuntimeFlags'
import { attachKclLspToCodeMirror } from '@src/lang/lsp/codeMirror'
import type { LspService } from '@src/lang/lsp/registry/contract'
import type { KclLspEditor } from '@src/lang/lsp/types'
import KclLspWorker from '@src/lang/lsp/worker.ts?worker'
import type { KclWorkerOptions } from '@src/lang/lsp/workerTypes'
import { LspWorker } from '@src/lang/lsp/workerTypes'
import { wasmUrl } from '@src/lang/wasmUtils'
import { PROJECT_ENTRYPOINT } from '@src/lib/constants'
import {
  kclRuntimeFlagsEqual,
  kclRuntimeFlagsFromUserFeatures,
  waitForSettledKclRuntimeFlags,
} from '@src/lib/kclRuntimeFlags'
import type { FileEntry } from '@src/lib/project'
import { err, reportRejection } from '@src/lib/trap'
import { withAPIBaseURL } from '@src/lib/withBaseURL'
import type { AuthRegistryService } from '@src/lib/auth/registry/contract'
import type { UserFeaturesRegistryService } from '@src/registry/contracts/userFeatures'
import type * as LSP from 'vscode-languageserver-protocol'
import { URI } from 'vscode-uri'
import type { Subscription } from 'xstate'

type LspRuntime = {
  token: string
  worker: globalThis.Worker
  client: LanguageServerClient
  ready: boolean
  kclRuntimeFlags: KclRuntimeFlags
}

type PendingLspStartup = {
  token: string
  abortController: AbortController
}

type ProjectSnapshot = {
  project: { name: string | null; path: string | null } | null
}

type FileSnapshot = {
  filePath: string | null
  projectPath: string | null
}

type CreateLspServiceOptions = {
  getFileOperations?: () => FileReadOperations
  auth: AuthRegistryService
  userFeatures: UserFeaturesRegistryService
}

export function createLspService({
  auth: authProvider,
  getFileOperations,
  userFeatures: featureProvider,
}: CreateLspServiceOptions): {
  service: LspService
  dispose: () => void
} {
  let disposeFileReads: (() => void) | undefined
  let auth: AuthRegistryService | null = null
  let authSubscription: Subscription | undefined
  let userFeatures: UserFeaturesRegistryService | null = null
  let userFeaturesSubscription: Subscription | undefined
  let kclManager: KclLspEditor | null = null
  let runtime: LspRuntime | null = null
  let pendingStartup: PendingLspStartup | undefined
  let disposeCodeMirrorAttachment: (() => void) | undefined
  let currentProjectSnapshot: ProjectSnapshot | null = null
  let currentFileSnapshot: FileSnapshot | null = null

  const service: LspService = {
    attachKclManager: (manager) => {
      kclManager = manager
      ensureAuthSubscription()
      ensureUserFeaturesSubscription()
      reconcileRuntime()

      return () => {
        if (kclManager !== manager) {
          return
        }

        detachCodeMirror()
        kclManager = null
        reconcileRuntime()
      }
    },
    onProjectClose: (file) => {
      const documentUri = filePathToUri(file?.path || PROJECT_ENTRYPOINT)
      forEachClient((client) => {
        client.textDocumentDidClose({
          textDocument: {
            uri: documentUri,
          },
        })
      })
      kclManager?.clearGlobalHistory()
      currentProjectSnapshot = null
      currentFileSnapshot = null
      reconcileRuntime()
    },
    onProjectOpen: (project, file) => {
      currentProjectSnapshot = { project }
      currentFileSnapshot = {
        filePath: file?.path || null,
        projectPath: project?.path || null,
      }
      reconcileRuntime()
      notifyProjectOpen(project, file)
      reattachCodeMirror()
    },
    onFileOpen: (filePath, projectPath) => {
      currentFileSnapshot = { filePath, projectPath }
      reconcileRuntime()
      const documentUri = filePathToUri(filePath || PROJECT_ENTRYPOINT)
      forEachClient((client) => {
        client.textDocumentDidOpen({
          textDocument: {
            uri: documentUri,
            languageId: 'kcl',
            version: 1,
            text: '',
          },
        })
      })
    },
    onFileClose: (filePath) => {
      const documentUri = filePathToUri(filePath || PROJECT_ENTRYPOINT)
      forEachClient((client) => {
        client.textDocumentDidClose({
          textDocument: {
            uri: documentUri,
          },
        })
      })
      if (currentFileSnapshot?.filePath === filePath) {
        currentFileSnapshot = null
        reconcileRuntime()
      }
    },
    onFileCreate: (file) => {
      const documentUri = filePathToUri(file.path)
      forEachClient((client) => {
        client.workspaceDidCreateFiles({
          files: [
            {
              uri: documentUri,
            },
          ],
        })
      })
    },
    onFileRename: (oldFile, newFile) => {
      const oldUri = filePathToUri(oldFile.path)
      const newUri = filePathToUri(newFile.path)
      forEachClient((client) => {
        client.workspaceDidRenameFiles({
          files: [
            {
              oldUri,
              newUri,
            },
          ],
        })
      })
    },
    onFileDelete: (file) => {
      const documentUri = filePathToUri(file.path)
      forEachClient((client) => {
        client.workspaceDidDeleteFiles({
          files: [
            {
              uri: documentUri,
            },
          ],
        })
      })
    },
  }

  function ensureAuthSubscription() {
    if (auth) {
      return
    }

    auth = authProvider
    authSubscription = auth.actor.subscribe(() => {
      reconcileRuntime()
    })
  }

  function ensureUserFeaturesSubscription(): UserFeaturesRegistryService {
    if (userFeatures) {
      return userFeatures
    }

    const service = featureProvider
    userFeatures = service
    userFeaturesSubscription = service.actor.subscribe(() => {
      reconcileRuntime()
    })
    return service
  }

  function reconcileRuntime() {
    const token = getAuthToken()
    // The app also attaches a blank editor on Home. Only an owned project or
    // file needs a language server, including while waiting for auth or flags.
    const hasOpenContext = Boolean(
      currentProjectSnapshot?.project?.path || currentFileSnapshot?.filePath
    )
    if (!kclManager || !hasOpenContext || !token || !canStartWorkerRuntime()) {
      stopRuntime()
      return
    }

    if (runtime?.token === token && !runtimeFlagsChanged()) {
      return
    }

    if (pendingStartup?.token === token) {
      return
    }

    stopRuntime()
    startRuntime(token)
  }

  /**
   * True once the runtime was initialized with flags that no longer match the
   * current user features. Restarting the worker is the only way to apply
   * them: the LSP's ExecutorContext resolves the KCL executor from the flags
   * at construction time, inside lsp_run_kcl.
   */
  function runtimeFlagsChanged() {
    if (!runtime || !userFeatures) {
      return false
    }

    return !kclRuntimeFlagsEqual(
      runtime.kclRuntimeFlags,
      kclRuntimeFlagsFromUserFeatures(userFeatures)
    )
  }

  function canStartWorkerRuntime() {
    // Vitest's happy-dom environment does not provide the Worker runtime that
    // Vite's worker wrapper constructs.
    return typeof globalThis.Worker !== 'undefined'
  }

  function startRuntime(token: string) {
    const abortController = new AbortController()
    const nextStartup = { token, abortController }
    pendingStartup = nextStartup
    const features = ensureUserFeaturesSubscription()

    void (async () => {
      await waitForSettledKclRuntimeFlags(features, abortController.signal)
      if (pendingStartup !== nextStartup || abortController.signal.aborted) {
        return
      }

      pendingStartup = undefined
      createRuntime(token, kclRuntimeFlagsFromUserFeatures(features))
    })().catch((error) => {
      if (pendingStartup === nextStartup) {
        pendingStartup = undefined
      }
      reportRejection(error)
    })
  }

  function createRuntime(token: string, kclRuntimeFlags: KclRuntimeFlags) {
    const lspWorker = new KclLspWorker({ name: LspWorker.Kcl })
    const fromServer = FromServer.create()
    if (err(fromServer)) {
      lspWorker.terminate()
      return
    }

    const intoServer = new IntoServer(LspWorker.Kcl, lspWorker)
    const nextRuntime: LspRuntime = {
      token,
      worker: lspWorker,
      client: new LanguageServerClient({
        name: LspWorker.Kcl,
        fromServer,
        intoServer,
        initializedCallback: () => {
          if (runtime !== nextRuntime) {
            return
          }

          nextRuntime.ready = true
          replayCurrentProjectState()
          reattachCodeMirror()
        },
      }),
      ready: false,
      kclRuntimeFlags,
    }

    lspWorker.onmessage = (event) => {
      fromServer.add(event.data)
    }

    runtime = nextRuntime
    const initEvent: KclWorkerOptions = {
      wasmUrl: wasmUrl(),
      token,
      apiBaseUrl: withAPIBaseURL(''),
      kclRuntimeFlags,
    }

    if (getFileOperations) {
      const channel = new MessageChannel()
      disposeFileReads = serveFileReads(channel.port1, getFileOperations())
      initEvent.fileReads = channel.port2
    }
    lspWorker.postMessage(
      {
        worker: LspWorker.Kcl,
        eventType: LspWorkerEventType.Init,
        eventData: initEvent,
      },
      initEvent.fileReads ? [initEvent.fileReads] : []
    )
  }

  function stopRuntime() {
    disposeFileReads?.()
    disposeFileReads = undefined
    pendingStartup?.abortController.abort()
    pendingStartup = undefined
    detachCodeMirror()
    runtime?.client.close()
    runtime?.worker.terminate()
    runtime = null
  }

  function reattachCodeMirror() {
    if (!runtime?.ready || !kclManager) {
      return
    }

    detachCodeMirror()
    disposeCodeMirrorAttachment = attachKclLspToCodeMirror(
      kclManager,
      runtime.client
    )
  }

  function detachCodeMirror() {
    disposeCodeMirrorAttachment?.()
    disposeCodeMirrorAttachment = undefined
  }

  function replayCurrentProjectState() {
    if (currentProjectSnapshot) {
      notifyProjectOpen(currentProjectSnapshot.project, null)
    }

    if (currentFileSnapshot) {
      service.onFileOpen(
        currentFileSnapshot.filePath,
        currentFileSnapshot.projectPath
      )
    }
  }

  function notifyProjectOpen(
    project: ProjectSnapshot['project'],
    file: FileEntry | null
  ) {
    const projectName = project?.name || 'ProjectRoot'
    const workspaceFolder: LSP.WorkspaceFolder = {
      uri: project?.path ? filePathToUri(project.path) : 'file://',
      name: projectName,
    }

    forEachClient((client) => {
      client.workspaceDidChangeWorkspaceFolders([workspaceFolder], [])
    })

    if (!file) {
      return
    }

    const documentUri = filePathToUri(file.path || PROJECT_ENTRYPOINT)
    forEachClient((client) => {
      client.textDocumentDidOpen({
        textDocument: {
          uri: documentUri,
          languageId: 'kcl',
          version: 1,
          text: '',
        },
      })
    })
  }

  function forEachClient(callback: (client: LanguageServerClient) => void) {
    if (!runtime?.ready) {
      return
    }

    callback(runtime.client)
  }

  function getAuthToken() {
    const token = auth?.actor.getSnapshot().context.token
    return token && token !== '' ? token : null
  }

  return {
    service,
    dispose: () => {
      authSubscription?.unsubscribe()
      authSubscription = undefined
      auth = null
      userFeaturesSubscription?.unsubscribe()
      userFeaturesSubscription = undefined
      userFeatures = null
      stopRuntime()
      kclManager = null
    },
  }
}

function filePathToUri(filePath: string): string {
  return URI.file(filePath).toString()
}
