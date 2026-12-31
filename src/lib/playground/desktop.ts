import {
  type AgentProgress,
  type AgentRequest,
  type AgentResponse,
  isPlayExample,
  type PlayExample,
  type WrappedRequest,
} from '@src/lib/playground/agentProtocol'
import type { IpcMainInvokeEvent, IpcRenderer, WebContents } from 'electron'

export const PLAYGROUND_CODEX_CHANNEL = 'plugin:playground:codex'
const progressChannel = 'plugin:playground:progress'

function designId(input: unknown) {
  if (!input || typeof input !== 'object' || !('type' in input)) return
  const request =
    input.type === 'destination' && 'request' in input ? input.request : input
  if (
    request &&
    typeof request === 'object' &&
    'type' in request &&
    (request.type === 'design' || request.type === 'apply') &&
    'id' in request &&
    typeof request.id === 'string'
  )
    return request.id
}

// Both desktop preloads expose only the updates for the invoking request.
export function playgroundClient(
  ipc: Pick<IpcRenderer, 'on' | 'removeListener'>,
  invoke: (input: AgentRequest | WrappedRequest) => Promise<AgentResponse>
) {
  return async (
    input: AgentRequest | WrappedRequest,
    onProgress?: (update: AgentProgress) => void
  ) => {
    const id = designId(input.type === 'project' ? input.request : input)
    if (!id || !onProgress) return invoke(input)
    const listener = (_event: unknown, update: AgentProgress) => {
      if (update.id === id) onProgress(update)
    }
    ipc.on(progressChannel, listener)
    try {
      return await invoke(input)
    } finally {
      ipc.removeListener(progressChannel, listener)
    }
  }
}

type Host = {
  request: (
    input: unknown,
    progress?: (update: AgentProgress) => void
  ) => Promise<AgentResponse>
  close: () => void
}

type PlaygroundWindow = {
  entry: string
  enabled: boolean
  installing?: symbol
  host?: Host
  projectRoot?: string
}

function closeHost(owner: PlaygroundWindow) {
  owner.host?.close()
  owner.host = undefined
  owner.projectRoot = undefined
}

// Match the local project address encoded by navigation/paths. The workspace,
// active file and settings are query parameters, not part of its identity.
function localProject(url?: string) {
  if (!url) return
  try {
    const match = /^#\/local\/([^/?#]+)\/?(?:[?#]|$)/.exec(new URL(url).hash)
    if (match) return decodeURIComponent(match[1])
  } catch {
    return
  }
}

export function createPlaygroundDesktop(
  createHost: () => Host,
  createProjectHost?: (projectRoot: string) => Host,
  createExample?: (
    example: PlayExample,
    current: () => boolean
  ) => Promise<AgentResponse>
) {
  const windows = new WeakMap<WebContents, PlaygroundWindow>()

  function trustedWindow({ sender, senderFrame }: IpcMainInvokeEvent) {
    const owner = windows.get(sender)
    if (
      !owner ||
      sender.isDestroyed() ||
      !senderFrame ||
      senderFrame !== sender.mainFrame
    ) {
      return
    }
    // Only the project route (the hash) varies in a ZDS renderer. In
    // particular, another local file has the same origin as the packaged app.
    if (senderFrame.url.split('#', 1)[0] === owner.entry) return owner
  }

  return {
    attach(contents: WebContents, entry: string) {
      const owner: PlaygroundWindow = { entry, enabled: false }
      windows.set(contents, owner)
      const reset = () => {
        owner.enabled = false
        owner.installing = undefined
        closeHost(owner)
      }
      contents.on(
        'did-start-navigation',
        ({ isMainFrame, isSameDocument, url }) => {
          if (!isMainFrame) return
          if (!isSameDocument) return reset()
          owner.installing = undefined
          if (owner.projectRoot && localProject(url) === owner.projectRoot)
            return
          closeHost(owner)
        }
      )
      contents.on('render-process-gone', reset)
      contents.once('destroyed', () => {
        windows.delete(contents)
        reset()
      })
    },

    setEnabled(event: IpcMainInvokeEvent, enabled: boolean) {
      const owner = trustedWindow(event)
      if (!owner) return
      owner.enabled = enabled
      if (!enabled) {
        owner.installing = undefined
        closeHost(owner)
      }
    },

    isEnabled(this: void, event: IpcMainInvokeEvent) {
      return trustedWindow(event)?.enabled === true
    },

    async request(
      this: void,
      event: IpcMainInvokeEvent,
      input: unknown
    ): Promise<AgentResponse> {
      const owner = trustedWindow(event)
      if (!owner?.enabled) {
        return {
          ok: false,
          error: 'Enable Zoo Playground in this window first.',
        }
      }
      try {
        let projectRoot: string | undefined
        if (
          input &&
          typeof input === 'object' &&
          'type' in input &&
          input.type === 'project'
        ) {
          projectRoot = localProject(event.senderFrame?.url)
          if (
            !createProjectHost ||
            !projectRoot ||
            !('projectRoot' in input) ||
            input.projectRoot !== projectRoot ||
            !('request' in input)
          ) {
            return {
              ok: false,
              error: 'Open this local project in Zoo Design Studio first.',
            }
          }
          input = input.request
        }
        if (
          !projectRoot &&
          input &&
          typeof input === 'object' &&
          'type' in input &&
          input.type === 'hasWorld'
        ) {
          return { ok: false, error: 'Open a local project first.' }
        }
        // Creating an example is window-scoped. Leave any active project or
        // Codex turn alone while the new project is staged.
        if (
          input &&
          typeof input === 'object' &&
          'type' in input &&
          input.type === 'createExample'
        ) {
          const id = 'example' in input ? input.example : undefined
          if (
            projectRoot ||
            !createExample ||
            Object.keys(input).length !== 2 ||
            !isPlayExample(id)
          ) {
            return { ok: false, error: 'Choose a bundled Play example.' }
          }
          if (owner.installing) {
            return { ok: false, error: 'An example is already being created.' }
          }
          const url = event.senderFrame?.url
          const token = Symbol()
          owner.installing = token
          const current = () =>
            owner.installing === token &&
            owner.enabled &&
            trustedWindow(event) === owner &&
            event.senderFrame?.url === url
          try {
            const result = await createExample(id, current)
            return current()
              ? result
              : { ok: false, error: 'The Playground session ended.' }
          } catch {
            return {
              ok: false,
              error:
                'Could not create the example. Check that Git is installed and the default Local Projects folder is writable.',
            }
          } finally {
            if (owner.installing === token) {
              owner.installing = undefined
            }
          }
        }
        if (owner.projectRoot !== projectRoot) closeHost(owner)
        owner.host ??=
          projectRoot && createProjectHost
            ? createProjectHost(projectRoot)
            : createHost()
        owner.projectRoot = projectRoot
        const host = owner.host
        const id = designId(input)
        const result = id
          ? await host.request(input, (update) => {
              if (
                id === update.id &&
                owner.host === host &&
                trustedWindow(event)?.enabled &&
                (!projectRoot ||
                  localProject(event.senderFrame?.url) === projectRoot)
              ) {
                event.senderFrame?.send(progressChannel, update)
              }
            })
          : await host.request(input)
        if (
          owner.host !== host ||
          (projectRoot && localProject(event.senderFrame?.url) !== projectRoot)
        ) {
          return { ok: false, error: 'The Playground session ended.' }
        }
        return result
      } catch {
        return { ok: false, error: 'Could not reach Codex.' }
      }
    },
  }
}
