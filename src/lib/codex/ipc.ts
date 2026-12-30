import type { PluginIpcChannel } from '@src/registry/pluginIpc'

export const codexId = 'codex'
export const codexChannel = 'plugin:codex' satisfies PluginIpcChannel

export type Chat = { id: string; title: string }
export type Message = { role: 'user' | 'assistant'; text: string }
export type Request =
  | { kind: 'list' }
  | { kind: 'read'; threadId: string }
  | {
      kind: 'ask'
      threadId?: string
      prompt: string
      file: string
      contents: string
      diagnostics: string[]
    }

export type Reply =
  | { kind: 'list'; chats: Chat[] }
  | { kind: 'read'; messages: Message[] }
  | { kind: 'ask'; threadId: string; text: string; kcl: string | null }
  | { error: string }

export type Run = (request: Request, signal: AbortSignal) => Promise<Reply>

export function desktopCodex(cwd: string): Run {
  return async (request, signal) => {
    const ipc = window.electron?.pluginIpc
    if (!ipc) return { error: 'Open the desktop app to use Codex.' }
    const id = crypto.randomUUID()
    const cancel = () => {
      ipc.invoke(codexChannel, { kind: 'cancel', id }).catch(() => {
        // The window may already be closing.
      })
    }
    signal.throwIfAborted()
    signal.addEventListener('abort', cancel, { once: true })
    try {
      return await ipc.invoke<Reply>(codexChannel, { ...request, cwd, id })
    } finally {
      signal.removeEventListener('abort', cancel)
    }
  }
}
