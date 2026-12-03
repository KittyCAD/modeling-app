/* eslint-disable suggest-no-throw/suggest-no-throw -- Conversion errors are presented by the durable job queue. */
import { execFile, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import type {
  StepCascadeMode,
  StepCreditRequest,
  StepRepairCheck,
} from '@root/interface'

const hash = (bytes: Uint8Array) =>
  createHash('sha256').update(bytes).digest('hex')

/** The renderer supplies only the selected bytes. All executable and output paths
 * come from the trusted preview launch environment or a fresh per-attempt folder. */
export async function runDesktopStepCascade(
  id: string,
  attemptNumber: number,
  mode: StepCascadeMode,
  bytes: Uint8Array,
  userData: string,
  signal: AbortSignal,
  expectedFiles?: Record<string, string>,
  previewChecker?: string
) {
  signal.throwIfAborted()
  const runner = process.env.ZDS_STEP_CASCADE_RUNNER
  const config = process.env.ZDS_STEP_CASCADE_CONFIG
  if (
    !runner ||
    !config ||
    !path.isAbsolute(runner) ||
    !path.isAbsolute(config)
  ) {
    throw new Error('Configure absolute STEP cascade runner and config paths.')
  }
  if (
    !/^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(id) ||
    !Number.isSafeInteger(attemptNumber) ||
    attemptNumber < 1 ||
    (typeof mode !== 'boolean' &&
      !['verify-native', 'repair-native', 'check-native-repair'].includes(
        mode
      )) ||
    !(bytes instanceof Uint8Array) ||
    !bytes.length ||
    bytes.length > 64 * 1024 * 1024
  ) {
    throw new Error('Invalid STEP conversion input.')
  }

  const root = path.resolve(
    process.env.ZDS_STEP_CASCADE_OUTPUT || path.join(userData, 'step-cascade')
  )
  const attempt = path.join(root, `${id}-${attemptNumber}`)
  const source = path.join(attempt, 'input.step')
  const output = path.join(attempt, 'run')
  const decisionPath = path.join(output, 'decisions', 'input.json')
  const python = process.env.ZDS_STEP_CASCADE_PYTHON || 'python'
  const env = previewChecker
    ? { ...process.env, ZDS_STEP_PREVIEW_KCL_CHECK: previewChecker }
    : process.env
  const args = [
    '-B',
    runner,
    '--source',
    source,
    '--output',
    output,
    '--config',
    config,
  ]
  const checkRepair = async (): Promise<StepRepairCheck> => {
    const { stdout } = await promisify(execFile)(
      python,
      [...args, '--check-native-repair'],
      {
        cwd: path.dirname(runner),
        windowsHide: true,
        timeout: 30000,
        env,
        maxBuffer: 64 * 1024,
        signal,
      }
    )
    const state = JSON.parse(stdout)
    if (state.can_resume === true) return { repairState: 'recoverable' }
    return {
      repairState: state.can_repair === true ? 'available' : 'unavailable',
    }
  }
  if (mode === 'check-native-repair' || mode === 'repair-native') {
    if (hash(await fs.readFile(source)) !== hash(bytes)) {
      throw new Error('Saved source differs from this conversion.')
    }
    const state = await checkRepair()
    if (mode === 'check-native-repair') return state
    if (state.repairState === 'unavailable') {
      throw new Error(
        'This conversion has no native export error eligible for repair.'
      )
    }
  } else if (mode === 'verify-native') {
    const previous = JSON.parse(await fs.readFile(decisionPath, 'utf8'))
    const receipt = previous.native_verification || previous.model
    const sealed = receipt?.project_files_sha256 || {
      'main.kcl': receipt?.kcl_sha256,
    }
    if (
      !previous.model_dispatched ||
      previous.source_sha256 !== hash(bytes) ||
      hash(await fs.readFile(source)) !== previous.source_sha256 ||
      !expectedFiles?.['main.kcl'] ||
      Object.keys(expectedFiles).length !== Object.keys(sealed).length ||
      Object.entries(expectedFiles).some(
        ([name, value]) => sealed[name] !== value
      )
    ) {
      throw new Error(
        'Saved project or source differs from this ZooKeeper conversion.'
      )
    }
  } else if (mode) {
    const pending = JSON.parse(await fs.readFile(decisionPath, 'utf8'))
    if (
      pending.status !== 'needs_zookeeper' ||
      pending.source_sha256 !== hash(bytes) ||
      hash(await fs.readFile(source)) !== pending.source_sha256
    ) {
      throw new Error(
        'This conversion is not awaiting ZooKeeper for this STEP.'
      )
    }
  } else {
    await fs.mkdir(root, { recursive: true })
    await fs.mkdir(attempt)
    await fs.writeFile(source, bytes, { flag: 'wx' })
  }
  signal.throwIfAborted()
  const windows = process.platform === 'win32'
  const log = await fs.open(
    path.join(
      attempt,
      mode === 'verify-native'
        ? 'native-verification.log'
        : mode === 'repair-native'
          ? 'native-repair.log'
          : mode
            ? 'fallback.log'
            : 'local.log'
    ),
    typeof mode === 'string' ? 'a' : 'wx'
  )
  try {
    // Opening the log yields. A canceled fallback must never launch its runner.
    signal.throwIfAborted()
    let stoppingTree: Promise<Error | undefined> | undefined
    await new Promise<void>((resolve, reject) => {
      const child = spawn(
        python,
        [
          ...args,
          ...(mode === 'verify-native'
            ? ['--verify-existing-native']
            : mode === 'repair-native'
              ? ['--repair-native']
              : mode
                ? ['--desktop-preview']
                : ['--desktop-preview', '--local-only']),
        ],
        {
          cwd: path.dirname(runner),
          windowsHide: true,
          env,
          detached: !windows,
          stdio: ['ignore', log.fd, log.fd],
        }
      )
      const stop = () => {
        if (
          !child.pid ||
          child.exitCode !== null ||
          child.signalCode !== null
        ) {
          return
        }
        if (windows) {
          stoppingTree = promisify(execFile)(
            'taskkill.exe',
            ['/pid', String(child.pid), '/t', '/f'],
            { windowsHide: true }
          ).then(
            () => undefined,
            (error: Error) => {
              if (child.exitCode === null && child.signalCode === null) {
                child.kill()
              }
              return error
            }
          )
        } else {
          try {
            // The detached router and all of its workers share a process group.
            process.kill(-child.pid, 'SIGKILL')
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ESRCH') {
              stoppingTree = Promise.resolve(error as Error)
            }
          }
        }
      }
      signal.addEventListener('abort', stop, { once: true })
      child.once('error', reject)
      child.once('close', (code) => {
        signal.removeEventListener('abort', stop)
        if (code !== 0 && !signal.aborted) {
          reject(
            new Error(
              `STEP conversion stopped. See ${attempt} for the router log.`
            )
          )
        } else {
          resolve()
        }
      })
    })
    const stopError = await stoppingTree
    if (stopError) {
      throw new Error(
        'Could not confirm that all STEP conversion processes stopped.',
        {
          cause: stopError,
        }
      )
    }
    if (signal.aborted) {
      throw new Error('STEP conversion interrupted.')
    }
  } finally {
    await log.close()
  }
  const decision = JSON.parse(await fs.readFile(decisionPath, 'utf8'))
  if (
    mode === false &&
    decision.source_sha256 === hash(bytes) &&
    decision.status === 'needs_zookeeper'
  ) {
    const request: StepCreditRequest = { needsCredits: true }
    const input = decision.fallback_input
    if (
      input === 'blank' ||
      input === 'kangaroo_partial' ||
      input === 'search_pending'
    ) {
      request.fallbackInput = input
    }
    return request
  }
  if (decision.source_sha256 !== hash(bytes)) {
    throw new Error(
      'The conversion receipt belongs to a different source STEP.'
    )
  }
  if (decision.status !== 'pass') {
    const reason =
      typeof decision.validation_reason === 'string'
        ? decision.validation_reason
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 500)
            .replace(/[.!?]+$/, '')
        : ''
    const error = `STEP conversion returned no verified project (${decision.status}). ${reason ? `${reason}. ` : ''}See ${attempt}.`
    if (
      mode !== 'repair-native' &&
      (decision.status === 'export_error' ||
        decision.status === 'desktop_execution_error') &&
      decision.native_verification?.export_engine === 'zoo_native'
    ) {
      // Eligibility depends on the failed export, its exact project, and the original source.
      // Preserve the engine diagnostic if the preview cannot inspect the saved job.
      const state = await checkRepair().catch(() => ({
        repairState: 'unavailable' as const,
      }))
      signal.throwIfAborted()
      return { ...state, error }
    }
    throw new Error(error)
  }
  const model = decision.model
  if (mode === 'repair-native' && decision.native_repair?.status !== 'pass') {
    throw new Error(
      'Zoo did not verify a repaired KCL project for this attempt.'
    )
  }
  const nativeVerified =
    model.export_engine === 'zoo_native' &&
    decision.native_verification?.status === 'pass' &&
    decision.native_verification.source_sha256 === decision.source_sha256 &&
    decision.native_verification.kcl_sha256 === model.kcl_sha256 &&
    Boolean(model.step_sha256) &&
    decision.native_verification.step_sha256 === model.step_sha256
  const desktopVerified = decision.desktop_verification?.status === 'pass'
  if (previewChecker && nativeVerified && !desktopVerified) {
    throw new Error('The desktop KCL runtime has not verified this project.')
  }
  if (
    (mode === 'verify-native' || mode === 'repair-native') &&
    !nativeVerified
  ) {
    throw new Error('Zoo native validation did not verify this saved project.')
  }
  const hashes: Record<string, string> = model.project_files_sha256 || {
    'main.kcl': model.kcl_sha256,
  }
  if (
    hashes['main.kcl'] !== model.kcl_sha256 ||
    Object.keys(hashes).length > 128
  ) {
    throw new Error('Invalid KCL project manifest.')
  }
  const files: Record<string, string> = {}
  const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
  const realOutput = await fs.realpath(output)
  let totalBytes = 0
  for (const [name, expected] of Object.entries(hashes)) {
    if (
      !name.endsWith('.kcl') ||
      // biome-ignore lint/suspicious/noControlCharactersInRegex: Reject control bytes in returned module paths.
      /[\\:\x00-\x1f]/.test(name) ||
      name.split(path.posix.sep).some((p) => !p || p === '.' || p === '..')
    ) {
      throw new Error('Invalid file name in the KCL project manifest.')
    }
    const file = await fs.realpath(
      model.project_files_sha256
        ? path.join(model.project_path, name)
        : model.kcl_path
    )
    const relative = path.relative(realOutput, file)
    if (
      !relative ||
      relative === '..' ||
      relative.startsWith(`..${path.sep}`) ||
      path.isAbsolute(relative)
    ) {
      throw new Error('The KCL project is outside this conversion.')
    }
    totalBytes += (await fs.stat(file)).size
    if (totalBytes > 16 * 1024 * 1024) {
      throw new Error('Conversion result is too large.')
    }
    const contents = await fs.readFile(file)
    if (hash(contents) !== expected) {
      throw new Error('The verified KCL project changed.')
    }
    files[name] = utf8.decode(contents)
  }
  const seeded =
    mode === 'repair-native'
      ? ' after repairing the native export error'
      : decision.fallback_input === 'kangaroo_partial'
        ? ' using a Kangaroo partial'
        : ''
  return {
    files,
    nativeVerified,
    desktopVerified,
    summary: `Passed ${nativeVerified ? 'Zoo native export and geometry checks' : 'local geometry checks'} with ${decision.winner}${seeded}.${desktopVerified ? ' The desktop KCL runtime accepted the project.' : ''} Conversion records: ${attempt}`,
  }
}
