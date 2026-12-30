import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import { createInterface } from 'node:readline'
import type { Reply, Request } from '@src/lib/codex/ipc'
import { exchange } from '@src/lib/codex/protocol'
import { isRecord } from '@src/lib/utils'

function executable() {
  const name = process.platform === 'win32' ? 'codex.exe' : 'codex'
  const candidates = (process.env.PATH ?? '')
    .split(path.delimiter)
    .filter((directory) => path.isAbsolute(directory))
    .map((directory) => path.join(directory, name))
  if (process.platform === 'darwin')
    candidates.push(
      '/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex',
      '/Applications/Codex.app/Contents/Resources/codex',
      '/opt/homebrew/bin/codex',
      '/usr/local/bin/codex'
    )
  return candidates.find((candidate) => existsSync(candidate))
}

// One short-lived stdio connection per operation. Codex owns persisted chats.
export async function runCodex(
  cwd: string,
  request: Request,
  signal: AbortSignal
): Promise<Reply> {
  const binary = executable()
  if (!binary)
    return {
      error: 'Install the Codex CLI and run codex login, then restart Studio.',
    }
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) =>
      /^(HOME|USER|USERPROFILE|PATH|CODEX_HOME|SYSTEMROOT|APPDATA|LOCALAPPDATA|LANG|TMP|TEMP|TMPDIR)$/i.test(
        key
      )
    )
  )
  const child = spawn(binary, ['app-server', '--listen', 'stdio://'], {
    env,
    cwd: homedir(),
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'ignore'],
  })
  const lines = createInterface({ input: child.stdout })
  const iterator = lines[Symbol.asyncIterator]()
  const stop = () => {
    lines.close()
    child.stdin.end()
    child.kill()
  }
  const timeout = setTimeout(stop, request.kind === 'ask' ? 300_000 : 30_000)
  child.once('error', stop)
  child.stdin.once('error', stop)
  signal.addEventListener('abort', stop, { once: true })
  try {
    signal.throwIfAborted()
    return await exchange(
      {
        write: (packet) => {
          child.stdin.write(JSON.stringify(packet) + '\n')
        },
        next: async () => {
          while (true) {
            const line = await iterator.next()
            if (line.done)
              return Promise.reject(
                new Error(
                  'Codex stopped responding. Check the CLI and try again.'
                )
              )
            const packet: unknown = JSON.parse(line.value)
            if (!isRecord(packet)) continue
            if (packet.method && packet.id !== undefined) {
              // This client never grants action or tool approvals.
              child.stdin.write(
                JSON.stringify({
                  id: packet.id,
                  error: { code: -32601, message: 'Unsupported request' },
                }) + '\n'
              )
              continue
            }
            return packet
          }
        },
      },
      cwd,
      request
    )
  } catch (error) {
    return {
      error: signal.aborted
        ? 'Stopped.'
        : error instanceof Error
          ? error.message
          : 'Unable to connect to Codex.',
    }
  } finally {
    clearTimeout(timeout)
    signal.removeEventListener('abort', stop)
    stop()
  }
}
