import { app } from 'electron'
import { execFile } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import * as S from 'effect/Schema'
import type { ElectronPluginContext } from '@src/registry/pluginIpc'
import {
  analyzeChannel,
  cancelChannel,
  parseResponse,
  request,
  type Response,
} from '@src/lib/kcl/dfm/protocol'

const execute = promisify(execFile)
export async function inspectFile(
  root: string,
  input: typeof request.Type,
  signal: AbortSignal
): Promise<Response> {
  const directory = await mkdtemp(path.join(tmpdir(), 'zoo-dfm-'))
  try {
    const model = path.join(directory, 'part.3dm')
    await writeFile(model, input.bytes, { signal })
    const binary = path.join(
      root,
      process.platform === 'win32' ? 'dfm_cli.exe' : 'dfm_cli'
    )
    const { stdout } = await execute(
      binary,
      [model, String(input.index), input.pattern, path.join(root, 'patterns')],
      {
        signal,
        timeout: 120000,
        maxBuffer: 128 * 1024 * 1024,
        windowsHide: true,
      }
    )
    const decoded = parseResponse(JSON.parse(stdout))
    if (decoded._tag === 'Left')
      return { ok: false, error: 'Incompatible DfM helper output' }
    const response = decoded.right
    if (
      response.ok &&
      (response.result.index !== input.index ||
        response.result.holes.some((h) => h.termination !== input.pattern))
    )
      return { ok: false, error: 'Unexpected DfM inspection' }
    return response
  } finally {
    await rm(directory, { recursive: true, force: true, maxRetries: 3 })
  }
}

export function register({ handlePluginInvoke }: ElectronPluginContext) {
  const pending = new Map<string, AbortController>()
  handlePluginInvoke('dfm', cancelChannel, ({ sender }, id) => {
    if (typeof id === 'string') pending.get(sender.id + '-' + id)?.abort()
  })
  handlePluginInvoke(
    'dfm',
    analyzeChannel,
    async ({ sender }, payload): Promise<Response> => {
      const parsed = S.decodeUnknownEither(request)(payload)
      if (parsed._tag === 'Left')
        return { ok: false, error: 'Invalid inspection request' }
      const input = parsed.right
      const key = sender.id + '-' + input.id
      if (pending.has(key))
        return { ok: false, error: 'Duplicate inspection request' }
      const controller = new AbortController()
      const abort = () => controller.abort()
      pending.set(key, controller)
      sender.once('destroyed', abort)
      sender.once('render-process-gone', abort)
      try {
        const root = app.isPackaged
          ? process.resourcesPath
          : path.join(app.getAppPath(), 'assets')
        return await inspectFile(
          path.join(root, 'dfm', process.platform + '-' + process.arch),
          input,
          controller.signal
        )
      } catch (error) {
        return {
          ok: false,
          error: error instanceof Error ? error.message : 'DfM analysis failed',
        }
      } finally {
        sender.off('destroyed', abort)
        sender.off('render-process-gone', abort)
        pending.delete(key)
      }
    }
  )
}
