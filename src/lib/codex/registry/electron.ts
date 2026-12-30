import path from 'node:path'
import { pathToFileURL } from 'node:url'
import type { ElectronPluginContext } from '@src/registry/pluginIpc'
import { codexId, codexChannel, type Request } from '@src/lib/codex/ipc'
import { runCodex } from '@src/lib/codex/server'
import { isArray, isRecord } from '@src/lib/utils'

function isStudio(url: string) {
  const page = new URL(url)
  if (MAIN_WINDOW_VITE_DEV_SERVER_URL)
    return page.origin === new URL(MAIN_WINDOW_VITE_DEV_SERVER_URL).origin
  const index = path.join(
    __dirname,
    '../renderer',
    MAIN_WINDOW_VITE_NAME,
    'index.html'
  )
  page.hash = ''
  page.search = ''
  return page.href === pathToFileURL(index).href
}

function valid(
  input: Record<string, unknown>
): input is Record<string, unknown> & Request {
  if (input.kind === 'list') return true
  const hasThread =
    typeof input.threadId === 'string' && input.threadId.length > 0
  if (input.kind === 'read') return hasThread
  return (
    input.kind === 'ask' &&
    (input.threadId === undefined || hasThread) &&
    typeof input.prompt === 'string' &&
    !!input.prompt.trim() &&
    typeof input.file === 'string' &&
    input.file.toLowerCase().endsWith('.kcl') &&
    typeof input.contents === 'string' &&
    isArray(input.diagnostics) &&
    input.diagnostics.every((message) => typeof message === 'string')
  )
}

export function register({ handlePluginInvoke }: ElectronPluginContext) {
  const pending = new Map<string, AbortController>()
  handlePluginInvoke(
    codexId,
    codexChannel,
    async ({ sender, senderFrame }, input) => {
      if (
        !senderFrame ||
        senderFrame !== sender.mainFrame ||
        !isStudio(senderFrame.url) ||
        !isRecord(input) ||
        typeof input.id !== 'string'
      )
        return { error: 'Invalid Codex request.' }
      const key = sender.id + ':' + input.id
      if (input.kind === 'cancel') {
        pending.get(key)?.abort()
        return
      }
      if (
        pending.has(key) ||
        typeof input.cwd !== 'string' ||
        !path.isAbsolute(input.cwd) ||
        !valid(input)
      )
        return { error: 'Invalid Codex request.' }
      const controller = new AbortController()
      const stop = () => controller.abort()
      pending.set(key, controller)
      sender.once('did-navigate', stop)
      sender.once('destroyed', stop)
      sender.once('render-process-gone', stop)
      try {
        return await runCodex(input.cwd, input, controller.signal)
      } finally {
        sender.off('did-navigate', stop)
        sender.off('destroyed', stop)
        sender.off('render-process-gone', stop)
        pending.delete(key)
      }
    }
  )
}
