/* eslint-disable suggest-no-throw/suggest-no-throw -- Promise failures are caught by the durable queue and presented as retryable status. */
import type {
  MlCopilotClientMessage,
  MlCopilotServerMessage,
} from '@kittycad/lib'
import { decode, encode } from '@msgpack/msgpack'
import type {
  StepCreditRequest,
  StepFallbackInput,
  StepRepairCheck,
} from '@root/interface'
import type { CompilationIssue } from '@rust/kcl-lib/bindings/CompilationIssue'
import type { Program } from '@rust/kcl-lib/bindings/Program'
import { webSafeJoin, webSafePathSplit } from '@src/lib/pathUtils'
import { buildStepToKclPrompt, isStepFileName } from '@src/lib/stepToKcl'
import { isArray } from '@src/lib/utils'
import { parse_wasm } from '@src/lib/wasm_lib_wrapper'
import { withZookeeperWebSocketURL } from '@src/lib/withBaseURL'

export type ConversionStatus =
  | 'queued'
  | 'running'
  | 'needs-credits'
  | 'completed'
  | 'canceling'
  | 'canceled'
  | 'failed'
export type ConversionFiles = Record<string, string>
// biome-ignore lint/suspicious/noControlCharactersInRegex: Generated module paths must reject control bytes on every platform.
const invalidModulePathCharacter = /[\\:\x00-\x1f]/
export interface StepConversion {
  id: string
  ownerId: string
  projectPath: string
  source: File
  status: ConversionStatus
  attempts: number
  /** Increments on each persisted transition so stale windows cannot undo it. */
  revision?: number
  /** Web Lock held by the window responsible for queued or running work. */
  worker?: string
  backend?: 'hosted' | 'cascade'
  allowFallback?: boolean
  fallbackInput?: StepFallbackInput
  verifyNativeOnly?: boolean
  allowAutoRepair?: boolean
  repairNative?: boolean
  repairState?: StepRepairCheck['repairState']
  nativeVerified?: boolean
  desktopVerified?: boolean
  error?: string
  files?: ConversionFiles
  savedPath?: string
  summary?: string
}

export function isCascadeJob(job: StepConversion) {
  return (
    job.backend === 'cascade' ||
    job.allowFallback === true ||
    job.status === 'needs-credits'
  )
}

export function needsNativeVerification(job: StepConversion) {
  return (
    isCascadeJob(job) &&
    job.allowFallback &&
    (!job.nativeVerified ||
      (window.electron?.stepCascade?.requiresDesktopValidation &&
        !job.desktopVerified)) &&
    (window.electron?.stepCascade?.requiresNativeValidation ?? true)
  )
}

export function isUnverifiableSource(error?: string) {
  return error?.includes(
    'STEP conversion returned no verified project (source_unverifiable)'
  )
}

export function canClearStepConversion(job: StepConversion) {
  return (
    job.status === 'canceled' ||
    job.status === 'failed' ||
    (job.status === 'completed' && !needsNativeVerification(job))
  )
}

export function canRemoveStepConversion(job: StepConversion) {
  return job.status === 'queued' || job.status === 'needs-credits'
}

const lostCancellation =
  'Zoo closed before the stop was confirmed. Check the original run before starting another conversion.'

function stoppedJob(job: StepConversion, error?: string): StepConversion {
  // Verification acts on a previously generated result. Stopping the check
  // must leave that result available for another verification.
  const keepResult = job.verifyNativeOnly && job.files
  return {
    ...job,
    status: keepResult ? 'completed' : 'canceled',
    verifyNativeOnly: false,
    files: keepResult ? job.files : undefined,
    savedPath: keepResult ? job.savedPath : undefined,
    error,
  }
}

export function canRetryWithZookeeper(job: StepConversion) {
  return (
    !window.electron?.stepCascade &&
    isCascadeJob(job) &&
    !isUnverifiableSource(job.error) &&
    (job.status === 'failed' ||
      job.status === 'needs-credits' ||
      (job.status === 'completed' && needsNativeVerification(job)))
  )
}

export function validateConversionFiles(value: unknown): ConversionFiles {
  if (!value || typeof value !== 'object' || isArray(value)) {
    throw new Error('Conversion did not return KCL files.')
  }
  const entries = Object.entries(value)
  if (entries.length > 128) {
    throw new Error('Conversion returned too many files.')
  }
  let bytes = 0
  const files: ConversionFiles = {}
  for (const [name, content] of entries) {
    if (
      !name.endsWith('.kcl') ||
      invalidModulePathCharacter.test(name) ||
      webSafePathSplit(name).some(
        (part) => !part || part === '.' || part === '..'
      ) ||
      typeof content !== 'string'
    ) {
      throw new Error(
        'Conversion returned an unsupported file path or content.'
      )
    }
    bytes += new TextEncoder().encode(content).length
    if (bytes > 16 * 1024 * 1024) {
      throw new Error('Conversion result is too large.')
    }
    files[name] = content
  }
  if (!files['main.kcl']?.trim()) {
    throw new Error('Conversion returned no main.kcl.')
  }
  return files
}

/** The parser must see native KCL whose module graph stays in the output set. */
export function validateNativeConversion(files: ConversionFiles) {
  for (const [name, code] of Object.entries(files)) {
    let program: Program | null
    let issues: CompilationIssue[]
    try {
      ;[program, issues] = parse_wasm(code)
    } catch {
      throw new Error(
        `Conversion returned invalid KCL in ${name}. Please retry.`
      )
    }
    if (!program || issues.some((issue) => issue.severity !== 'Warning')) {
      throw new Error(
        `Conversion returned invalid KCL in ${name}. Please retry.`
      )
    }
    for (const statement of program.body) {
      if (
        statement.type !== 'ImportStatement' ||
        statement.path.type === 'Std'
      ) {
        continue
      }
      if (statement.path.type !== 'Kcl') {
        throw new Error(
          'Conversion contains imported geometry instead of native KCL. Please retry.'
        )
      }
      const imported = statement.path.filename
      if (
        imported.startsWith('/') ||
        invalidModulePathCharacter.test(imported)
      ) {
        throw new Error(
          'Conversion imports a file outside its result. Please retry.'
        )
      }
      const parts = webSafePathSplit(name).slice(0, -1)
      for (const part of webSafePathSplit(imported)) {
        if (part === '..') {
          if (!parts.length) {
            throw new Error(
              'Conversion imports a file outside its result. Please retry.'
            )
          }
          parts.pop()
        } else if (part && part !== '.') {
          parts.push(part)
        }
      }
      if (!Object.hasOwn(files, webSafeJoin(parts))) {
        throw new Error(
          'Conversion is missing an imported KCL file. Please retry.'
        )
      }
    }
  }
}

export interface ConversionStorage {
  load: (ownerId: string) => Promise<StepConversion[]>
  get: (id: string, ownerId: string) => Promise<StepConversion | undefined>
  put: (
    job: StepConversion,
    create?: boolean,
    expected?: StepConversion
  ) => Promise<boolean>
  clear: (job: StepConversion, removeWaiting?: boolean) => Promise<void>
  connect?: typeof connectQueueWindow
}
export type ConversionRunner = (
  job: StepConversion,
  token: string,
  signal: AbortSignal
) => Promise<
  | {
      files: ConversionFiles
      summary?: string
      nativeVerified?: boolean
      desktopVerified?: boolean
    }
  | StepCreditRequest
  | StepRepairCheck
>

/** App-owned queue. Closing a pane does not own or cancel its work. */
export class StepConversionQueue {
  private jobs: StepConversion[] = []
  private listeners = new Set<() => void>()
  private ownerId = ''
  private token = ''
  private generation = 0
  private active?: { id: string; ownerId: string; controller: AbortController }
  private connection?: Awaited<ReturnType<typeof connectQueueWindow>>
  private clearing = new Map<string, Promise<void>>()
  private stopWatchers = new Map<string, AbortController>()
  private reads = new Map<string, symbol>()
  private persistedBase = new WeakMap<StepConversion, StepConversion>()
  private loaded = false
  constructor(
    private storage: ConversionStorage,
    private runner: ConversionRunner
  ) {}

  getSnapshot = () => this.jobs
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
  private publish() {
    for (const listener of this.listeners) {
      listener()
    }
  }
  /** Retain the on-disk version for a later retry after a storage failure. */
  private keepInMemory(next: StepConversion, previous: StepConversion) {
    this.persistedBase.set(next, this.persistedBase.get(previous) ?? previous)
    return next
  }
  private async synchronize(id: string, owner: string, generation: number) {
    const read = Symbol()
    this.reads.set(id, read)
    const stored = await this.storage.get(id, owner)
    if (this.reads.get(id) !== read) {
      return
    }
    this.reads.delete(id)
    if (generation !== this.generation || owner !== this.ownerId) {
      return
    }
    const current = this.jobs.find((item) => item.id === id)
    const base = current && this.persistedBase.get(current)
    if (
      stored &&
      base &&
      stored.status === base.status &&
      stored.revision === base.revision
    ) {
      return
    }
    if (current && stored && (current.revision ?? 0) > (stored.revision ?? 0)) {
      return
    }
    if (
      !stored ||
      stored.status === 'canceling' ||
      stored.status === 'canceled'
    ) {
      this.abortJob(id, owner)
    }
    if (!stored) {
      this.jobs = this.jobs.filter((item) => item.id !== id)
    } else if (current) {
      this.jobs = this.jobs.map((item) => (item.id === id ? stored : item))
    } else {
      this.jobs = [...this.jobs, stored]
    }
    if (stored) {
      this.watchStop(stored)
    }
    if (this.loaded) {
      this.publish()
    }
  }
  private abortJob(id: string, ownerId: string) {
    if (this.active?.id === id && this.active.ownerId === ownerId) {
      this.active.controller.abort()
    }
  }
  private watchStop(job: StepConversion) {
    const watcher = this.stopWatchers.get(job.id)
    if (job.status !== 'canceling') {
      watcher?.abort()
      this.stopWatchers.delete(job.id)
      return
    }
    const connection = this.connection
    if (!connection || !job.worker || job.worker === connection.id || watcher) {
      return
    }
    const controller = new AbortController()
    this.stopWatchers.set(job.id, controller)
    // If the owner disappears before acknowledging the stop, settle its request
    // even when the observing window remains open throughout.
    void connection
      .waitForClose(job.worker, controller.signal)
      .then(async () => {
        if (controller.signal.aborted || this.connection !== connection) {
          return
        }
        await this.update(stoppedJob(job, lostCancellation), job)
      })
      .catch(() => {
        // Closing the observer aborts its wait. A reload also recovers the request.
      })
      .finally(() => {
        if (this.stopWatchers.get(job.id) === controller) {
          this.stopWatchers.delete(job.id)
        }
      })
  }
  private async update(changes: StepConversion, previous: StepConversion) {
    const expected = this.persistedBase.get(previous) ?? previous
    const job = { ...changes, revision: (expected.revision ?? 0) + 1 }
    const removal = this.clearing.get(job.id)
    if (
      removal &&
      (await removal.then(
        () => true,
        () => false
      ))
    ) {
      return false
    }
    const generation = this.generation
    const updated = await this.storage.put(job, false, expected)
    if (job.ownerId !== this.ownerId || generation !== this.generation) {
      return false
    }
    if (!updated) {
      await this.synchronize(job.id, job.ownerId, generation)
      return false
    }
    this.connection?.notify(job.id)
    this.reads.delete(job.id)
    this.jobs = this.jobs.map((item) =>
      item.id === job.id && (item.revision ?? 0) <= job.revision ? job : item
    )
    this.watchStop(job)
    this.publish()
    return updated
  }
  clear(id: string): Promise<void> {
    return this.deleteJob(id, false)
  }
  remove(id: string): Promise<void> {
    return this.deleteJob(id, true)
  }
  private async deleteJob(id: string, removeWaiting: boolean): Promise<void> {
    const job = this.jobs.find((item) => item.id === id)
    if (
      !job ||
      !this.token ||
      !(removeWaiting
        ? canRemoveStepConversion(job)
        : canClearStepConversion(job))
    ) {
      return
    }
    const pending = this.clearing.get(id)
    if (pending) {
      return pending
    }
    if (this.persistedBase.has(job)) {
      if (await this.update(job, job)) {
        await this.deleteJob(id, removeWaiting)
      }
      return
    }
    const generation = this.generation
    const removal =
      removeWaiting && job.verifyNativeOnly && job.files
        ? this.update(stoppedJob(job), job).then((updated) => {
            if (!updated) {
              throw new Error(
                'This conversion has changed. Check its current status.'
              )
            }
          })
        : this.storage.clear(job, removeWaiting).then(() => {
            if (
              this.ownerId !== job.ownerId ||
              generation !== this.generation
            ) {
              return
            }
            this.connection?.notify(id)
            this.reads.delete(id)
            this.jobs = this.jobs.filter((item) => item.id !== id)
            this.publish()
          })
    this.clearing.set(id, removal)
    try {
      await removal
    } catch (error) {
      await this.synchronize(id, job.ownerId, generation)
      throw error
    } finally {
      this.clearing.delete(id)
      void this.pump()
    }
  }
  async cancel(id: string): Promise<void> {
    const job = this.jobs.find((item) => item.id === id)
    if (!job || !this.token || job.status !== 'running') {
      return
    }
    const canceling: StepConversion = {
      ...job,
      status: 'canceling',
      allowAutoRepair: false,
      repairState: undefined,
      error: undefined,
    }
    if (await this.update(canceling, job)) {
      this.abortJob(id, job.ownerId)
    }
  }
  async configure(ownerId: string, token: string) {
    if (ownerId === this.ownerId && this.loaded && token) {
      this.token = token
      return
    }
    const generation = ++this.generation
    this.active?.controller.abort()
    for (const watcher of this.stopWatchers.values()) {
      watcher.abort()
    }
    this.stopWatchers.clear()
    this.reads.clear()
    this.connection?.close()
    this.connection = undefined
    this.ownerId = ownerId
    this.token = token
    this.loaded = false
    this.jobs = []
    this.publish()
    if (!ownerId || !token) {
      return
    }
    const changesDuringLoad = new Set<string>()
    const connection = this.storage.connect
      ? await this.storage.connect(ownerId, (id) => {
          if (generation !== this.generation) {
            return
          }
          if (!this.loaded) {
            changesDuringLoad.add(id)
            return
          }
          // A later mutation also reconciles against storage if this read fails.
          void this.synchronize(id, ownerId, generation).catch(() => {})
        })
      : undefined
    if (generation !== this.generation) {
      connection?.close()
      return
    }
    this.connection = connection
    if (this.clearing.size) {
      await Promise.allSettled(this.clearing.values())
    }
    const loaded = await this.storage.load(ownerId)
    const workers = await connection?.liveWorkers()
    if (generation !== this.generation) {
      return
    }
    // A closed app cannot attest whether a remote turn finished. Never restart
    // paid inference automatically; keep the source for an explicit retry.
    const jobs = loaded.map((job): StepConversion => {
      if (job.worker && workers?.has(job.worker)) {
        return job
      }
      if (job.status === 'canceling') {
        return stoppedJob(job, lostCancellation)
      }
      if (job.status !== 'running' && job.status !== 'queued') {
        return job
      }
      return {
        ...job,
        status: 'failed',
        allowAutoRepair: false,
        repairState: undefined,
        error: 'Conversion was interrupted. Retry to start a new attempt.',
      }
    })
    const clearedIds = new Set<string>()
    for (let index = 0; index < jobs.length; index++) {
      if (generation !== this.generation) {
        return
      }
      const job = jobs[index]
      const cascade = window.electron?.stepCascade
      if (
        cascade &&
        job.status === 'failed' &&
        isCascadeJob(job) &&
        job.attempts > 0 &&
        (job.repairNative ||
          (job.allowFallback &&
            (loaded[index].status === 'queued' ||
              loaded[index].status === 'running')) ||
          /no verified project \((?:export_error|desktop_execution_error)\)/.test(
            job.error ?? ''
          ))
      ) {
        try {
          const check = await cascade.run(
            job.id,
            job.attempts,
            'check-native-repair',
            new Uint8Array(await job.source.arrayBuffer())
          )
          if (generation !== this.generation) {
            return
          }
          if ('repairState' in check && check.repairState !== job.repairState) {
            jobs[index] = { ...job, repairState: check.repairState }
          }
        } catch {
          // Eligibility is checked again by the router before any paid repair.
        }
      }
      if (generation !== this.generation) {
        return
      }
      if (jobs[index] === loaded[index]) {
        continue
      }
      try {
        jobs[index] = {
          ...jobs[index],
          revision: (loaded[index].revision ?? 0) + 1,
        }
        if (await this.storage.put(jobs[index], false, loaded[index])) {
          connection?.notify(job.id)
        } else {
          const current = await this.storage.get(job.id, ownerId)
          if (current) {
            jobs[index] = current
          } else {
            clearedIds.add(job.id)
          }
        }
      } catch {
        jobs[index] = this.keepInMemory(
          {
            ...jobs[index],
            error:
              'Conversion was interrupted and recovery status could not be saved. Check available storage before retrying.',
          },
          loaded[index]
        )
      }
    }
    if (generation !== this.generation) {
      return
    }
    this.jobs = jobs.filter((job) => !clearedIds.has(job.id))
    for (const job of this.jobs) {
      this.watchStop(job)
    }
    while (changesDuringLoad.size) {
      const ids = [...changesDuringLoad]
      changesDuringLoad.clear()
      await Promise.all(
        ids.map((id) => this.synchronize(id, ownerId, generation))
      )
      if (generation !== this.generation) {
        return
      }
    }
    this.loaded = true
    this.publish()
  }
  async enqueue(projectPath: string, source: File) {
    if (!this.loaded || !this.token) {
      throw new Error('Sign in before converting a file.')
    }
    if (
      !isStepFileName(source.name) ||
      !source.size ||
      source.size > 64 * 1024 * 1024
    ) {
      throw new Error('Choose a non-empty STEP file smaller than 64 MiB.')
    }
    const job: StepConversion = {
      id: crypto.randomUUID(),
      ownerId: this.ownerId,
      projectPath,
      source,
      backend: window.electron?.stepCascade ? 'cascade' : 'hosted',
      status: 'queued',
      attempts: 0,
      worker: this.connection?.id,
    }
    const generation = this.generation
    await this.storage.put(job, true)
    if (job.ownerId !== this.ownerId || generation !== this.generation) {
      return
    }
    this.jobs = [...this.jobs, job]
    this.connection?.notify(job.id)
    this.publish()
    void this.pump()
  }
  async retry(id: string) {
    const job = this.jobs.find((item) => item.id === id)
    if (!job || job.status !== 'failed' || !this.token) {
      return
    }
    if (isCascadeJob(job) && !window.electron?.stepCascade) {
      return
    }
    await this.restart(job, isCascadeJob(job) ? 'cascade' : 'hosted')
  }
  async retryWithZookeeper(id: string) {
    const job = this.jobs.find((item) => item.id === id)
    if (!job || !this.token || !canRetryWithZookeeper(job)) {
      return
    }
    await this.restart(job, 'hosted')
  }
  private async restart(job: StepConversion, backend: 'cascade' | 'hosted') {
    await this.update(
      {
        ...job,
        backend,
        status: 'queued',
        worker: this.connection?.id,
        allowFallback: false,
        files: undefined,
        savedPath: undefined,
        nativeVerified: undefined,
        desktopVerified: undefined,
        summary: undefined,
        fallbackInput: undefined,
        verifyNativeOnly: false,
        allowAutoRepair: false,
        repairNative: false,
        repairState: undefined,
        error: undefined,
      },
      job
    )
    void this.pump()
  }
  async approveFallback(id: string, allowAutoRepair = false) {
    const job = this.jobs.find((item) => item.id === id)
    if (!job || job.status !== 'needs-credits' || !this.token) {
      return
    }
    await this.update(
      {
        ...job,
        backend: 'cascade',
        status: 'queued',
        worker: this.connection?.id,
        allowFallback: true,
        allowAutoRepair,
      },
      job
    )
    void this.pump()
  }
  async repairNative(id: string) {
    const job = this.jobs.find((item) => item.id === id)
    if (
      !job ||
      job.status !== 'failed' ||
      !this.token ||
      (job.repairState !== 'available' && job.repairState !== 'recoverable')
    ) {
      return
    }
    await this.update(
      {
        ...job,
        status: 'queued',
        worker: this.connection?.id,
        backend: 'cascade',
        allowFallback: true,
        allowAutoRepair: false,
        verifyNativeOnly: false,
        repairNative: true,
        repairState: undefined,
        error: undefined,
      },
      job
    )
    void this.pump()
  }
  async verifyNative(id: string) {
    const job = this.jobs.find((item) => item.id === id)
    if (
      !job ||
      !job.files ||
      !this.token ||
      !needsNativeVerification(job) ||
      (job.status !== 'completed' &&
        !(job.status === 'failed' && job.verifyNativeOnly))
    ) {
      return
    }
    await this.update(
      {
        ...job,
        backend: 'cascade',
        status: 'queued',
        worker: this.connection?.id,
        verifyNativeOnly: true,
        repairNative: false,
        allowAutoRepair: false,
        error: undefined,
      },
      job
    )
    void this.pump()
  }
  async savePath(id: string, savedPath: string) {
    const job = this.jobs.find((item) => item.id === id)
    if (!job || job.status !== 'completed') {
      return
    }
    const saved = { ...job, savedPath }
    try {
      await this.update(saved, job)
    } catch {
      // The KCL has already been written to disk. Do not block opening it
      // merely because the browser cannot retain the destination metadata.
      if (job.ownerId === this.ownerId) {
        this.jobs = this.jobs.map((item) =>
          item === job
            ? this.keepInMemory(
                {
                  ...saved,
                  error:
                    'KCL was saved, but its location could not be saved for recovery.',
                },
                item
              )
            : item
        )
        this.publish()
      }
    }
  }
  private async finishStop(running: StepConversion, error?: string) {
    const current = this.jobs.find(
      (item) => item.id === running.id && item.ownerId === running.ownerId
    )
    const requested =
      current?.status === 'canceling'
        ? current
        : await this.storage.get(running.id, running.ownerId)
    if (
      requested?.status !== 'canceling' ||
      requested.worker !== running.worker ||
      requested.attempts !== running.attempts
    ) {
      return
    }
    try {
      await this.update(stoppedJob(requested, error), requested)
    } catch {
      // Retry a transient commit failure after the transport has already stopped.
      await this.update(stoppedJob(requested, error), requested)
    }
  }
  private async pump() {
    if (this.active || !this.loaded || !this.token) {
      return
    }
    const job = this.jobs.find(
      (item) =>
        item.status === 'queued' &&
        item.worker === this.connection?.id &&
        !this.clearing.has(item.id)
    )
    if (!job) {
      return
    }
    const controller = new AbortController()
    const token = this.token
    this.active = { id: job.id, ownerId: job.ownerId, controller }
    const running: StepConversion = {
      ...job,
      status: 'running',
      attempts: job.allowFallback ? job.attempts : job.attempts + 1,
      revision: (job.revision ?? 0) + 1,
    }
    let cancellationError: string | undefined
    try {
      if (!(await this.update(running, job))) {
        return
      }
      if (controller.signal.aborted) {
        throw new Error('Conversion interrupted. Retry when signed in.')
      }
      const result = await this.runner(running, token, controller.signal)
      if (controller.signal.aborted) {
        throw new Error('Conversion interrupted. Retry when signed in.')
      }
      if ('needsCredits' in result) {
        await this.update(
          {
            ...running,
            backend: 'cascade',
            status: 'needs-credits',
            fallbackInput: result.fallbackInput,
          },
          running
        )
        return
      }
      if ('repairState' in result) {
        const startRepair =
          result.repairState === 'available' &&
          running.allowAutoRepair === true &&
          !running.repairNative
        await this.update(
          {
            ...running,
            status: startRepair ? 'queued' : 'failed',
            verifyNativeOnly: false,
            allowAutoRepair: false,
            repairNative: startRepair,
            repairState: startRepair ? undefined : result.repairState,
            error: startRepair ? undefined : result.error,
          },
          running
        )
        return
      }
      const files = validateConversionFiles(result.files)
      const completed: StepConversion = {
        ...running,
        allowAutoRepair: false,
        files,
        savedPath: running.repairNative ? undefined : running.savedPath,
        summary: result.summary,
        nativeVerified: result.nativeVerified,
        desktopVerified: result.desktopVerified,
        status: 'completed',
      }
      try {
        await this.update(completed, running)
      } catch {
        // Keep the paid result available for an immediate disk save even if
        // browser storage runs out of space at the end of the attempt.
        if (job.ownerId === this.ownerId) {
          this.jobs = this.jobs.map((item) =>
            item.id === job.id && item.status === 'running'
              ? this.keepInMemory(
                  {
                    ...completed,
                    error:
                      'Conversion finished, but could not be saved for recovery. Open KCL before closing ZDS.',
                  },
                  item
                )
              : item
          )
          this.publish()
        }
      }
    } catch (error) {
      if (controller.signal.aborted) {
        if (error instanceof StepCancellationUnconfirmedError) {
          cancellationError = error.message
        }
        return
      }
      const failed: StepConversion = {
        ...running,
        status: 'failed',
        error:
          error instanceof Error
            ? error.message
            : 'Conversion failed. Please retry.',
      }
      // Preserve failed state even if saving to IndexedDB itself failed.
      try {
        const previous = this.jobs.find((item) => item.id === job.id)
        // A storage error during the initial claim leaves the job queued.
        await this.update(failed, previous === job ? job : running)
      } catch {
        if (job.ownerId === this.ownerId) {
          this.jobs = this.jobs.map((item) =>
            item.id === job.id &&
            (item.status === 'running' || item.status === 'queued')
              ? this.keepInMemory(failed, item)
              : item
          )
          this.publish()
        }
      }
    } finally {
      try {
        if (controller.signal.aborted) {
          await this.finishStop(running, cancellationError)
        }
      } catch {
        if (this.ownerId === job.ownerId) {
          this.jobs = this.jobs.map((item) =>
            item.id === job.id && item.status === 'canceling'
              ? this.keepInMemory(
                  stoppedJob(
                    item,
                    cancellationError ??
                      'The stop finished, but its status could not be saved. Check available storage.'
                  ),
                  item
                )
              : item
          )
          this.publish()
        }
      } finally {
        this.active = undefined
        void this.pump()
      }
    }
  }
}

/** The browser releases the window's lock automatically on close or reload. */
async function connectQueueWindow(
  ownerId: string,
  changed: (id: string) => void
) {
  if (!navigator.locks || typeof BroadcastChannel === 'undefined') {
    return
  }
  const id = `zds-step-worker-${crypto.randomUUID()}`
  const channel = new BroadcastChannel('zds-step-conversion-changes')
  channel.onmessage = ({ data }) => {
    if (data?.ownerId === ownerId && typeof data.id === 'string') {
      changed(data.id)
    }
  }
  const lifetime = Promise.withResolvers<undefined>()
  const ready = Promise.withResolvers<undefined>()
  void navigator.locks
    .request(id, () => {
      ready.resolve(undefined)
      return lifetime.promise
    })
    .catch(ready.reject)
  try {
    await ready.promise
  } catch (error) {
    channel.close()
    throw error
  }
  return {
    id,
    async waitForClose(worker: string, signal: AbortSignal) {
      await navigator.locks.request(
        worker,
        { mode: 'shared', signal },
        () => {}
      )
    },
    async liveWorkers() {
      return new Set(
        (await navigator.locks.query()).held?.map((lock) => lock.name)
      )
    },
    notify(jobId: string) {
      channel.postMessage({ ownerId, id: jobId })
    },
    close() {
      channel.close()
      lifetime.resolve(undefined)
    },
  }
}

function database(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('zds-step-conversions', 1)
    request.onupgradeneeded = () =>
      request.result.createObjectStore('jobs', { keyPath: 'id' })
    request.onsuccess = () => resolve(request.result)
    request.onerror = () =>
      reject(new Error('Could not access saved conversions.'))
  })
}

async function writeConversion(
  job: StepConversion,
  action: 'create' | 'update' | 'clear' | 'remove',
  expected?: StepConversion
) {
  const db = await database()
  try {
    return await new Promise<boolean>((resolve, reject) => {
      const transaction = db.transaction('jobs', 'readwrite')
      const store = transaction.objectStore('jobs')
      let applied = false
      if (action === 'create') {
        store.add(job)
        applied = true
      } else {
        const request = store.openCursor(job.id)
        request.onsuccess = () => {
          const cursor = request.result
          if (!cursor) {
            applied = action === 'clear' || action === 'remove'
            return
          }
          const stored: StepConversion = cursor.value
          if (stored.ownerId !== job.ownerId) {
            return
          }
          if (
            expected &&
            (stored.status !== expected.status ||
              stored.attempts !== expected.attempts ||
              (stored.revision ?? 0) !== (expected.revision ?? 0))
          ) {
            return
          }
          if (action === 'clear' || action === 'remove') {
            if (
              !(action === 'clear'
                ? canClearStepConversion(stored)
                : canRemoveStepConversion(stored))
            ) {
              return
            }
            cursor.delete()
          } else {
            cursor.update(job)
          }
          applied = true
        }
      }
      transaction.oncomplete = () => resolve(applied)
      transaction.onerror = transaction.onabort = () =>
        reject(
          new Error(
            action === 'remove'
              ? 'Could not remove the saved conversion. Please try again.'
              : action === 'clear'
                ? 'Could not clear the saved conversion. Please try again.'
                : 'Could not save the conversion. Check available storage and retry.'
          )
        )
    })
  } finally {
    db.close()
  }
}

export const conversionStorage: ConversionStorage = {
  connect: connectQueueWindow,
  async get(id, ownerId) {
    const db = await database()
    try {
      return await new Promise<StepConversion | undefined>(
        (resolve, reject) => {
          const request = db.transaction('jobs').objectStore('jobs').get(id)
          request.onsuccess = () => {
            const job: StepConversion | undefined = request.result
            resolve(job?.ownerId === ownerId ? job : undefined)
          }
          request.onerror = () =>
            reject(new Error('Could not read the saved conversion.'))
        }
      )
    } finally {
      db.close()
    }
  },
  async load(ownerId) {
    const db = await database()
    try {
      return await new Promise<StepConversion[]>((resolve, reject) => {
        const request = db.transaction('jobs').objectStore('jobs').getAll()
        request.onsuccess = () =>
          resolve(
            (request.result as StepConversion[]).filter(
              (job) => job.ownerId === ownerId
            )
          )
        request.onerror = () =>
          reject(new Error('Could not read saved conversions.'))
      })
    } finally {
      db.close()
    }
  },
  put(job, create = false, expected) {
    return writeConversion(job, create ? 'create' : 'update', expected)
  },
  async clear(job, removeWaiting = false) {
    if (
      !(await writeConversion(job, removeWaiting ? 'remove' : 'clear', job))
    ) {
      throw new Error('This conversion has changed. Check its current status.')
    }
  },
}

export const runStepConversion: ConversionRunner = async (
  job,
  token,
  signal
) => {
  signal.throwIfAborted()
  const bytes = new Uint8Array(await job.source.arrayBuffer())
  if (signal.aborted) {
    throw new Error('Conversion interrupted. Retry when signed in.')
  }
  const cascade = window.electron?.stepCascade
  if (isCascadeJob(job)) {
    if (!cascade) {
      throw new Error(
        'This attempt cannot resume. You can start a new conversion from the saved STEP file.'
      )
    }
    let expectedFiles: Record<string, string> | undefined
    if (job.verifyNativeOnly) {
      expectedFiles = {}
      for (const [name, text] of Object.entries(
        validateConversionFiles(job.files)
      )) {
        const digest = await crypto.subtle.digest(
          'SHA-256',
          new TextEncoder().encode(text)
        )
        signal.throwIfAborted()
        expectedFiles[name] = Array.from(new Uint8Array(digest), (octet) =>
          octet.toString(16).padStart(2, '0')
        ).join('')
      }
    }
    const cancellationFailure = Promise.withResolvers<never>()
    let cancelTimeout: ReturnType<typeof setTimeout> | undefined
    const requestCancel = async () => {
      cancelTimeout = setTimeout(() => {
        cancellationFailure.reject(
          new StepCancellationUnconfirmedError(
            'The desktop conversion did not confirm that its workers stopped.'
          )
        )
      }, 15000)
      try {
        await cascade.cancel(job.id)
      } catch {
        cancellationFailure.reject(
          new StepCancellationUnconfirmedError(
            'The desktop conversion could not be reached to confirm cancellation.'
          )
        )
      }
    }
    const cancel = () => {
      void requestCancel()
    }
    signal.addEventListener('abort', cancel, { once: true })
    try {
      const run = cascade
        .run(
          job.id,
          job.attempts,
          job.repairNative
            ? 'repair-native'
            : job.verifyNativeOnly
              ? 'verify-native'
              : job.allowFallback === true,
          bytes,
          expectedFiles
        )
        .catch((error: unknown) => {
          if (
            signal.aborted &&
            !String(error).endsWith('STEP conversion interrupted.')
          ) {
            throw new StepCancellationUnconfirmedError(
              'The desktop conversion did not confirm that its workers stopped.',
              { cause: error }
            )
          }
          throw error
        })
      const result = await Promise.race([run, cancellationFailure.promise])
      signal.throwIfAborted()
      if ('needsCredits' in result || 'repairState' in result) {
        return result
      }
      const files = validateConversionFiles(result.files)
      validateNativeConversion(files)
      return {
        files,
        summary: result.summary,
        nativeVerified: result.nativeVerified,
        desktopVerified: result.desktopVerified,
      }
    } finally {
      clearTimeout(cancelTimeout)
      signal.removeEventListener('abort', cancel)
    }
  }
  const data = Array.from(bytes)
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(withZookeeperWebSocketURL(''))
    ws.binaryType = 'arraybuffer'
    let files: ConversionFiles | undefined
    let summary: string | undefined
    let submitted = false
    let settled = false
    let waitingForCancel = false
    let cancelTimeout: ReturnType<typeof setTimeout> | undefined
    const interrupted = 'Conversion interrupted.'
    const unconfirmed = new StepCancellationUnconfirmedError(
      'Zookeeper did not confirm cancellation. The conversion may still be running.'
    )
    const sendCancel = () =>
      ws.send(
        JSON.stringify({
          type: 'system',
          command: 'cancel',
        } satisfies MlCopilotClientMessage)
      )
    const finish = (error?: string | Error) => {
      if (settled) {
        return
      }
      settled = true
      clearTimeout(cancelTimeout)
      clearTimeout(timeout)
      clearInterval(heartbeat)
      signal.removeEventListener('abort', abort)
      if (
        error &&
        submitted &&
        !waitingForCancel &&
        ws.readyState === WebSocket.OPEN
      ) {
        try {
          sendCancel()
        } catch {
          // Connection errors can prevent even the final cancel frame.
        }
      }
      ws.close()
      if (error) {
        reject(typeof error === 'string' ? new Error(error) : error)
      } else if (files) {
        resolve({ files, summary })
      } else {
        reject(
          new Error(
            'Zookeeper finished without a KCL result. Review the source and retry.'
          )
        )
      }
    }
    const abort = () => {
      if (!submitted) {
        finish(interrupted)
        return
      }
      waitingForCancel = true
      clearTimeout(timeout)
      if (ws.readyState === WebSocket.OPEN) {
        cancelTimeout = setTimeout(() => finish(unconfirmed), 5000)
        try {
          sendCancel()
          return
        } catch {
          // The connection might have closed since the ready-state check.
        }
      }
      finish(unconfirmed)
    }
    const timeout = setTimeout(
      () => finish('Conversion timed out. Retry to start a new attempt.'),
      20 * 60 * 1000
    )
    const heartbeat = setInterval(() => {
      if (!waitingForCancel && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'ping' }))
      }
    }, 4000)
    signal.addEventListener('abort', abort, { once: true })
    ws.onopen = () => {
      if (settled) {
        return
      }
      ws.send(
        JSON.stringify({
          type: 'headers',
          headers: { Authorization: `Bearer ${token}` },
        })
      )
    }
    ws.onerror = () =>
      finish(
        waitingForCancel
          ? unconfirmed
          : 'Could not connect to Zookeeper. Check your connection and retry.'
      )
    ws.onclose = () =>
      finish(
        waitingForCancel
          ? unconfirmed
          : 'Connection to Zookeeper was lost. Retry to start a new attempt.'
      )
    ws.onmessage = (event: MessageEvent<string | ArrayBuffer>) => {
      try {
        const message = (
          typeof event.data === 'string'
            ? JSON.parse(event.data)
            : decode(new Uint8Array(event.data))
        ) as MlCopilotServerMessage
        if (settled || !message || typeof message !== 'object') {
          return
        }
        if (waitingForCancel) {
          if (
            'info' in message &&
            message.info.text === 'Message canceled by user.'
          ) {
            finish(interrupted)
          } else if ('end_of_stream' in message) {
            // A turn that finished as cancellation arrived has also stopped.
            finish(interrupted)
          } else if ('error' in message || 'backend_shutdown' in message) {
            finish(unconfirmed)
          }
          return
        }
        if ('error' in message) {
          const detail = message.error?.detail
          // The server may request auth before processing the headers just sent.
          if (
            !submitted &&
            typeof detail === 'string' &&
            detail.includes('Please send `{ headers:')
          ) {
            return
          }
          finish(
            typeof detail === 'string'
              ? detail
              : 'Zookeeper could not convert the file. Please retry.'
          )
        } else if ('conversation_id' in message && !submitted) {
          if (!message.conversation_id?.conversation_id) {
            return
          }
          const projectName = `step-conversion-${job.id}-${job.attempts}`
          const request = {
            type: 'user',
            content: buildStepToKclPrompt(job.source.name, 'main.kcl'),
            project_name: projectName,
            project_id: `local:${projectName}`,
            correlation_id: crypto.randomUUID(),
            active_file: 'main.kcl',
            current_files: { 'main.kcl': [] },
            additional_files: [
              { name: job.source.name, mimetype: 'model/step', data },
            ],
          } satisfies Extract<MlCopilotClientMessage, { type: 'user' }> & {
            project_id: string
          }
          ws.send(encode(request))
          submitted = true
        } else if ('access_denied' in message) {
          finish(
            'Zookeeper access was denied. Check your account and reasoning credits, then retry.'
          )
        } else if ('backend_shutdown' in message) {
          finish('Zookeeper disconnected. Retry to start a new attempt.')
        } else if (
          submitted &&
          'tool_output' in message &&
          (message.tool_output?.result?.type === 'edit_kcl_code' ||
            message.tool_output?.result?.type === 'text_to_cad')
        ) {
          const result = message.tool_output.result
          if (
            result.status_code >= 200 &&
            result.status_code < 300 &&
            !result.error
          ) {
            // Snapshots may be incomplete while the model creates helper files.
            files = result.outputs
          } else {
            files = undefined
          }
        } else if (submitted && 'end_of_stream' in message) {
          summary = message.end_of_stream.whole_response ?? undefined
          if (files) {
            files = validateConversionFiles(files)
            validateNativeConversion(files)
          }
          finish()
        }
      } catch (error) {
        finish(
          waitingForCancel
            ? unconfirmed
            : error instanceof Error
              ? error.message
              : 'The conversion returned an unreadable result. Please retry.'
        )
      }
    }
  })
}

export class StepCancellationUnconfirmedError extends Error {}

export const stepConversions = new StepConversionQueue(
  conversionStorage,
  runStepConversion
)
