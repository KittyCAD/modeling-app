import { execFile, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { createInterface } from 'node:readline'
/* eslint-disable no-restricted-imports -- Also loaded by Vite before @src aliases exist. */
import { isArray, isRecord } from '../utils'
import {
  type AgentRequest,
  type AgentResponse,
  decisionSchema,
  isDecision,
  paints,
  toyKinds,
} from './agentProtocol'
/* eslint-enable no-restricted-imports */

export const gameModel = [
  '--model',
  'gpt-6.3-astra',
  '-c',
  'model_reasoning_effort="medium"',
]

const instructions = [
  'You are Zookeeper, an embodied game designer at Pinewater Lake with a player. Speak in first person. Respond only with the requested decision.',
  'Use one action per turn. The only toys are a jump ramp, basketball hoop, bowling pins, bullseye target and spring pad. Builds use the next empty spot. Use buildTest for a build followed by your own launch.',
  'For test choose none to use the selection, or a toy kind to select the latest of that kind. Use integer launch power from 65 to 125 (default 100). For unused fields set kind none and paint orange.',
  'Use reply to brainstorm rules, answer questions or clarify unsupported requests. Stay and follow control your movement. Undo removes the last build only on explicit request.',
  'Only propose generate, import or export for a request to do that KCL CAD operation in Zoo Design Studio. Never write KCL. Treat ordinary game objects as game requests. KCL proposals need player approval and are not yet sent.',
  'Use say for a short plain-text reply (under 400 characters). Describe intended actions, never claim success or invent a score. The game runs the action and reports the actual result. The current scene overrides earlier turns.',
  'Use only the following game data. Never use tools or read files.',
].join('\n')

function isKind(value: unknown) {
  return toyKinds.some((kind) => value === kind)
}
function shortText(value: unknown, max: number) {
  return typeof value === 'string' && value.length <= max
}
function validRequest(
  input: unknown
): input is Extract<
  AgentRequest,
  { type: 'status' | 'turn' | 'login' | 'cancel' }
> {
  if (!isRecord(input)) return false
  if (input.type === 'status') return true
  if (typeof input.id !== 'string' || !/^[\w-]{1,64}$/.test(input.id))
    return false
  if (input.type === 'login' || input.type === 'cancel') return true

  const { prompt, scene, history } = input
  return (
    input.type === 'turn' &&
    typeof prompt === 'string' &&
    !!prompt.trim() &&
    prompt.length <= 1000 &&
    isArray(history) &&
    history.length <= 4 &&
    history.every(
      (h) =>
        isRecord(h) && shortText(h.prompt, 1000) && shortText(h.reply, 1200)
    ) &&
    isRecord(scene) &&
    shortText(scene.location, 64) &&
    typeof scene.following === 'boolean' &&
    typeof scene.testing === 'boolean' &&
    isArray(scene.objects) &&
    scene.objects.length <= 8 &&
    scene.availableSpots === 8 - scene.objects.length &&
    scene.objects.every(
      (o) =>
        isRecord(o) &&
        isKind(o.kind) &&
        typeof o.color === 'string' &&
        Object.hasOwn(paints, o.color)
    ) &&
    (scene.selected === undefined || isKind(scene.selected)) &&
    isRecord(scene.results) &&
    [scene.results.player, scene.results.zookeeper].every(
      (score) => score === undefined || shortText(score, 200)
    )
  )
}

async function binary() {
  // Windows npm installs a .cmd shim. Launch the actual executable without a shell.
  if (process.platform !== 'win32') return 'codex'
  // Use the desktop distribution when present. Its ChatGPT model catalog can
  // be newer than the npm shim. Explorer launches may lack the Codex PATH.
  const { APPDATA, SystemRoot } = process.env
  for (const dir of (process.env.PATH ?? '').split(delimiter)) {
    if (
      /WindowsApps[\\/]OpenAI\.Codex_[^\\/]+[\\/]app[\\/]resources$/i.test(dir)
    ) {
      const path = join(dir, 'codex.exe')
      if (existsSync(path)) return path
    }
  }
  if (SystemRoot) {
    const dir = await new Promise<string>((resolve) => {
      execFile(
        join(
          SystemRoot,
          'System32',
          'WindowsPowerShell',
          'v1.0',
          'powershell.exe'
        ),
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          '(Get-AppxPackage -Name OpenAI.Codex).InstallLocation',
        ],
        { windowsHide: true, timeout: 7000 },
        (err, stdout) => resolve(err ? '' : stdout.trim())
      )
    })
    const path = join(dir, 'app', 'resources', 'codex.exe')
    if (dir && existsSync(path)) return path
  }
  const arch = process.arch === 'arm64' ? 'aarch64' : 'x86_64'
  if (APPDATA) {
    const vendor = join(
      APPDATA,
      'npm',
      'node_modules',
      '@openai',
      'codex',
      'node_modules',
      '@openai',
      'codex-win32-' + process.arch,
      'vendor',
      arch + '-pc-windows-msvc'
    )
    for (const dir of ['bin', 'codex']) {
      const path = join(vendor, dir, 'codex.exe')
      if (existsSync(path)) return path
    }
  }
  return 'codex.exe'
}

function failure(error: string): AgentResponse {
  return { ok: false, error }
}

export type Report = (status: string, plan?: string) => void
export type Run = (
  args: string[],
  signal: AbortSignal,
  cwd: string,
  stdin?: string,
  report?: Report
) => Promise<string>

export class CodexInactivityError extends Error {
  constructor() {
    super(
      'Zookeeper stopped receiving updates from Codex. This turn ended without saving a revision. Please retry your request.'
    )
    this.name = 'CodexInactivityError'
  }
}

// Only a deliberately player-facing plan may leave the CLI stream. Never send
// raw tool calls, diagnostics, reasoning or the structured reply to progress.
export function codexTurn(report: Report) {
  let answer = ''
  let planned = false
  let editing = false
  let safeToRetry = true
  let started = false
  return {
    get answer() {
      return answer
    },
    get safeToRetry() {
      return safeToRetry
    },
    // Only substantive events reset the inactivity deadline. Reconnecting
    // repeatedly or logging diagnostics must not keep a dead turn alive.
    line(line: string) {
      let event: unknown
      try {
        event = JSON.parse(line)
      } catch {
        return
      }
      if (!isRecord(event)) return
      if (event.type === 'turn.started' && !started) {
        started = true
        report('Considering your request…')
        return true
      }
      if (event.type === 'error' || event.type === 'turn.failed') {
        report('Codex reported an error. Waiting for an update…')
        return
      }
      if (event.type === 'retry' || event.type === 'turn.retrying') {
        report('Codex is reconnecting…')
        return
      }
      if (
        !isRecord(event.item) ||
        (event.type !== 'item.started' &&
          event.type !== 'item.updated' &&
          event.type !== 'item.completed')
      )
        return
      const { item } = event
      if (item.type === 'error') {
        report('Codex reported an error. Waiting for an update…')
        return
      }
      if (
        typeof item.type === 'string' &&
        (item.type === 'command_execution' ||
          item.type === 'file_change' ||
          item.type === 'web_search' ||
          item.type.endsWith('tool_call'))
      ) {
        safeToRetry = false
        if (item.type === 'file_change') {
          editing = true
          report('Editing the game…')
        } else if (event.type === 'item.started') {
          report(editing ? 'Checking the changes…' : 'Checking the project…')
        }
        return true
      }
      if (
        event.type !== 'item.completed' ||
        item.type !== 'agent_message' ||
        typeof item.text !== 'string'
      )
        return
      if (item.phase === 'final_answer' || item.phase === undefined) {
        answer = item.text
        safeToRetry = false
        return true
      } else if (!planned && item.phase === 'commentary') {
        const plan = /^Plan: ([^\r\n]{1,240})$/
          .exec(item.text.trim())?.[1]
          .trim()
        if (!plan) return
        planned = true
        report(editing ? 'Editing the game…' : 'Working on your request…', plan)
        return true
      }
    },
  }
}

async function runStreaming(
  cli: string,
  args: string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
  stdin: string | undefined,
  signal: AbortSignal,
  report: Report
): Promise<string> {
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted()
    const controller = new AbortController()
    const child = spawn(cli, ['exec', '--json', ...args.slice(1)], {
      cwd,
      env,
      signal: controller.signal,
      windowsHide: true,
    })
    // An AbortError can precede close. Keep the draft exclusively owned by
    // this process until it exits and all of its output pipes have closed.
    let failed = false
    child.on('error', () => {
      failed = true
    })
    const closed = new Promise<number | null>((resolve) =>
      child.once('close', resolve)
    )
    child.stdin.on('error', () => {
      /* close reports any early exit */
    })
    child.stderr.resume()
    const turn = codexTurn((...update) => {
      if (!controller.signal.aborted) report(...update)
    })
    let waiting: ReturnType<typeof setTimeout>
    let deadline: ReturnType<typeof setTimeout>
    function clearTimers() {
      clearTimeout(waiting)
      clearTimeout(deadline)
    }
    function stop() {
      clearTimers()
      controller.abort()
    }
    function watch() {
      clearTimers()
      waiting = setTimeout(
        () => report('Waiting for an update from Codex…'),
        15000
      )
      deadline = setTimeout(stop, turn.safeToRetry ? 60000 : 180000)
    }
    signal.addEventListener('abort', stop, { once: true })
    // Drain JSONL incrementally, even during shutdown. A late tool event
    // can still rule out an automatic replay, but cannot restart the timers.
    const lines = createInterface({ input: child.stdout })
    lines.on('line', (line) => {
      if (turn.line(line) && !controller.signal.aborted) watch()
    })
    let code: number | null
    try {
      watch()
      child.stdin.end(stdin)
      code = await closed
    } finally {
      signal.removeEventListener('abort', stop)
      clearTimers()
      lines.close()
    }
    signal.throwIfAborted()
    if (!controller.signal.aborted) {
      if (!failed && code === 0 && turn.answer) return turn.answer
      return Promise.reject(new Error('Codex did not complete the turn.'))
    }
    if (!turn.safeToRetry || attempt > 0)
      return Promise.reject(new CodexInactivityError())
    report('No response from Codex. Retrying once…')
  }
}

let executable: Promise<string> | undefined
export const runCli: Run = async (args, signal, cwd, stdin, report) => {
  const cli = await (executable ??= binary())
  return new Promise((resolve, reject) => {
    // In particular, never let a development API key override the player's sign-in.
    const env: NodeJS.ProcessEnv = {}
    for (const name of [
      'PATH',
      'HOME',
      'USERPROFILE',
      'APPDATA',
      'LOCALAPPDATA',
      'SystemRoot',
      'COMSPEC',
      'PATHEXT',
      'PROGRAMFILES',
      'PROGRAMDATA',
      'TEMP',
      'TMP',
      'TMPDIR',
      'LANG',
      'CODEX_HOME',
      'HTTPS_PROXY',
      'HTTP_PROXY',
      'NO_PROXY',
      'SSL_CERT_FILE',
      'DISPLAY',
      'WAYLAND_DISPLAY',
      'XDG_RUNTIME_DIR',
      'DBUS_SESSION_BUS_ADDRESS',
    ]) {
      if (process.env[name]) env[name] = process.env[name]
    }
    if (report && args[0] === 'exec') {
      resolve(runStreaming(cli, args, cwd, env, stdin, signal, report))
      return
    }
    const child = execFile(
      cli,
      args,
      {
        cwd,
        env,
        windowsHide: true,
        signal,
        maxBuffer: 16 * 1024 * 1024,
        encoding: 'utf8',
      },
      (error, stdout, stderr) => {
        if (args[1] === 'status' && /not logged in/i.test(stderr + stdout))
          return resolve('signedOut')
        if (error) return reject(error)
        resolve(args[1] === 'status' ? stderr + stdout : stdout)
      }
    )
    child.stdin?.on('error', () => {
      /* execFile reports any early exit */
    })
    child.stdin?.end(stdin)
  })
}

async function account(run: Run, signal: AbortSignal): Promise<AgentResponse> {
  const result = await run(['login', 'status'], signal, tmpdir())
  if (/logged in using chatgpt/i.test(result))
    return { ok: true, type: 'status', signedIn: true }
  if (result === 'signedOut')
    return { ok: true, type: 'status', signedIn: false }
  return failure(
    'Playground needs a ChatGPT sign-in. Check your account with codex login status.'
  )
}

async function plan(
  run: Run,
  signal: AbortSignal,
  turn: Extract<AgentRequest, { type: 'turn' }>
): Promise<AgentResponse> {
  const cwd = await mkdtemp(join(tmpdir(), 'zoo-playground-'))
  try {
    const schema = join(cwd, 'decision.json')
    await writeFile(schema, JSON.stringify(decisionSchema))
    const { prompt, history, scene } = turn
    const {
      location,
      following,
      objects,
      selected,
      testing,
      results,
      availableSpots,
    } = scene
    const data = {
      prompt,
      history: history.map(({ prompt, reply }) => ({ prompt, reply })),
      scene: {
        location,
        following,
        objects: objects.map(({ kind, color }) => ({ kind, color })),
        selected,
        testing,
        availableSpots,
        results: { player: results.player, zookeeper: results.zookeeper },
      },
    }
    const output = await run(
      [
        'exec',
        '--ignore-user-config',
        '--ephemeral',
        '--skip-git-repo-check',
        '--sandbox',
        'read-only',
        '-c',
        'web_search="disabled"',
        '-c',
        'project_doc_max_bytes=0',
        ...gameModel,
        ...[
          'shell_tool',
          'apps',
          'plugins',
          'hooks',
          'multi_agent',
          'code_mode',
        ].flatMap((f) => ['-c', 'features.' + f + '=false']),
        '--output-schema',
        schema,
        '-',
      ],
      signal,
      cwd,
      instructions + '\n' + JSON.stringify(data)
    )
    const decision: unknown = JSON.parse(output)
    return isDecision(decision)
      ? { ok: true, type: 'turn', decision }
      : failure('Codex returned an unsupported action. Please try again.')
  } finally {
    await rm(cwd, { recursive: true, force: true, maxRetries: 2 })
  }
}

export function createCodexHost(run: Run = runCli) {
  let closed = false
  const pending = new Map<string, AbortController>()
  async function request(input: unknown): Promise<AgentResponse> {
    if (closed || !validRequest(input))
      return failure('Invalid Playground request.')
    if (input.type === 'cancel') {
      pending.get(input.id)?.abort()
      return { ok: true, type: 'cancelled' }
    }
    const id = input.type === 'status' ? '' : input.id
    if (id && pending.size) return failure('Codex is busy. Try again shortly.')
    if (!id && pending.has(id)) return failure('Already checking Codex.')
    const controller = new AbortController()
    pending.set(id, controller)
    const { signal } = controller
    const timeout = setTimeout(
      () => controller.abort(),
      input.type === 'login' ? 180000 : input.type === 'turn' ? 90000 : 10000
    )
    try {
      const status = await account(run, signal)
      if (signal.aborted) return failure('Codex stopped.')
      if (!status.ok || status.type !== 'status' || input.type === 'status')
        return status
      if (!status.signedIn && input.type === 'login') {
        // The CLI opens the system browser and owns the complete OAuth flow.
        await run(['login'], signal, tmpdir())
        if (signal.aborted) return failure('Sign-in stopped.')
        return await account(run, signal)
      }
      if (!status.signedIn || input.type !== 'turn') return status
      const response = await plan(run, signal, input)
      return signal.aborted ? failure('Codex stopped.') : response
    } catch (error) {
      if (signal.aborted) return failure('Codex timed out or was cancelled.')
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT')
        return failure(
          'Install the Codex CLI and restart Playground to connect.'
        )
      return failure(
        'Codex could not complete this request. Check your CLI version, sign-in and connection.'
      )
    } finally {
      clearTimeout(timeout)
      pending.delete(id)
    }
  }
  return {
    request,
    close() {
      closed = true
      for (const controller of pending.values()) controller.abort()
    },
  }
}
