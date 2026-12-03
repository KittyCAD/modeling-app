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
    job.status === 'failed' ||
    (job.status === 'completed' && !needsNativeVerification(job))
  )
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
  put: (job: StepConversion, create?: boolean) => Promise<boolean>
  clear: (job: StepConversion) => Promise<void>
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
  private active?: AbortController
  private clearing = new Map<string, Promise<void>>()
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
  private async update(job: StepConversion) {
    const removal = this.clearing.get(job.id)
    if (
      removal &&
      (await removal.then(
        () => true,
        () => false
      ))
    )
      return false
    const updated = await this.storage.put(job)
    if (job.ownerId !== this.ownerId) {
      return false
    }
    this.jobs = updated
      ? this.jobs.map((item) => (item.id === job.id ? job : item))
      : this.jobs.filter((item) => item.id !== job.id)
    this.publish()
    return updated
  }
  async clear(id: string): Promise<void> {
    const job = this.jobs.find((item) => item.id === id)
    if (!job || !this.token || !canClearStepConversion(job)) return
    const pending = this.clearing.get(id)
    if (pending) return pending
    const removal = this.storage.clear(job).then(() => {
      if (this.ownerId !== job.ownerId) return
      this.jobs = this.jobs.filter((item) => item.id !== id)
      this.publish()
    })
    this.clearing.set(id, removal)
    try {
      await removal
    } finally {
      this.clearing.delete(id)
    }
  }
  async configure(ownerId: string, token: string) {
    if (ownerId === this.ownerId && this.loaded && token) {
      this.token = token
      return
    }
    const generation = ++this.generation
    this.active?.abort()
    this.ownerId = ownerId
    this.token = token
    this.loaded = false
    this.jobs = []
    this.publish()
    if (!ownerId || !token) {
      return
    }
    if (this.clearing.size) await Promise.allSettled(this.clearing.values())
    const loaded = await this.storage.load(ownerId)
    if (generation !== this.generation) {
      return
    }
    // A closed app cannot attest whether a remote turn finished. Never restart
    // paid inference automatically; keep the source for an explicit retry.
    const jobs = loaded.map(
      (job): StepConversion =>
        job.status === 'running' || job.status === 'queued'
          ? {
              ...job,
              status: 'failed',
              allowAutoRepair: false,
              repairState: undefined,
              error:
                'Conversion was interrupted. Retry to start a new attempt.',
            }
          : job
    )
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
        if (!(await this.storage.put(jobs[index]))) {
          // Another window cleared this entry while recovery was checking it.
          clearedIds.add(job.id)
        }
      } catch {
        jobs[index] = {
          ...jobs[index],
          error:
            'Conversion was interrupted and recovery status could not be saved. Check available storage before retrying.',
        }
      }
    }
    if (generation !== this.generation) {
      return
    }
    this.jobs = jobs.filter((job) => !clearedIds.has(job.id))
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
    }
    await this.storage.put(job, true)
    if (job.ownerId !== this.ownerId) {
      return
    }
    this.jobs = [...this.jobs, job]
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
    await this.update({
      ...job,
      backend,
      status: 'queued',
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
    })
    void this.pump()
  }
  async approveFallback(id: string, allowAutoRepair = false) {
    const job = this.jobs.find((item) => item.id === id)
    if (!job || job.status !== 'needs-credits' || !this.token) {
      return
    }
    await this.update({
      ...job,
      backend: 'cascade',
      status: 'queued',
      allowFallback: true,
      allowAutoRepair,
    })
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
    await this.update({
      ...job,
      status: 'queued',
      backend: 'cascade',
      allowFallback: true,
      allowAutoRepair: false,
      verifyNativeOnly: false,
      repairNative: true,
      repairState: undefined,
      error: undefined,
    })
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
    await this.update({
      ...job,
      backend: 'cascade',
      status: 'queued',
      verifyNativeOnly: true,
      repairNative: false,
      allowAutoRepair: false,
      error: undefined,
    })
    void this.pump()
  }
  async savePath(id: string, savedPath: string) {
    const job = this.jobs.find((item) => item.id === id)
    if (!job) {
      return
    }
    const saved = { ...job, savedPath }
    try {
      await this.update(saved)
    } catch {
      // The KCL has already been written to disk. Do not block opening it
      // merely because the browser cannot retain the destination metadata.
      if (job.ownerId === this.ownerId) {
        this.jobs = this.jobs.map((item) =>
          item.id === id
            ? {
                ...saved,
                error:
                  'KCL was saved, but its location could not be saved for recovery.',
              }
            : item
        )
        this.publish()
      }
    }
  }
  private async pump() {
    if (this.active || !this.loaded || !this.token) {
      return
    }
    const job = this.jobs.find((item) => item.status === 'queued')
    if (!job) {
      return
    }
    const controller = new AbortController()
    const token = this.token
    this.active = controller
    const running: StepConversion = {
      ...job,
      status: 'running',
      attempts: job.allowFallback ? job.attempts : job.attempts + 1,
    }
    try {
      if (!(await this.update(running))) return
      if (controller.signal.aborted) {
        throw new Error('Conversion interrupted. Retry when signed in.')
      }
      const result = await this.runner(running, token, controller.signal)
      if (controller.signal.aborted) {
        throw new Error('Conversion interrupted. Retry when signed in.')
      }
      if ('needsCredits' in result) {
        await this.update({
          ...running,
          backend: 'cascade',
          status: 'needs-credits',
          fallbackInput: result.fallbackInput,
        })
        return
      }
      if ('repairState' in result) {
        const startRepair =
          result.repairState === 'available' &&
          running.allowAutoRepair === true &&
          !running.repairNative
        await this.update({
          ...running,
          status: startRepair ? 'queued' : 'failed',
          verifyNativeOnly: false,
          allowAutoRepair: false,
          repairNative: startRepair,
          repairState: startRepair ? undefined : result.repairState,
          error: startRepair ? undefined : result.error,
        })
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
        await this.update(completed)
      } catch {
        // Keep the paid result available for an immediate disk save even if
        // browser storage runs out of space at the end of the attempt.
        if (job.ownerId === this.ownerId) {
          this.jobs = this.jobs.map((item) =>
            item.id === job.id
              ? {
                  ...completed,
                  error:
                    'Conversion finished, but could not be saved for recovery. Open KCL before closing ZDS.',
                }
              : item
          )
          this.publish()
        }
      }
    } catch (error) {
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
        await this.update(failed)
      } catch {
        if (job.ownerId === this.ownerId) {
          this.jobs = this.jobs.map((item) =>
            item.id === job.id ? failed : item
          )
          this.publish()
        }
      }
    } finally {
      this.active = undefined
      void this.pump()
    }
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
  action: 'create' | 'update' | 'clear'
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
            applied = action === 'clear'
            return
          }
          const stored: StepConversion = cursor.value
          if (stored.ownerId !== job.ownerId) return
          if (action === 'clear') {
            if (
              stored.status !== job.status ||
              stored.attempts !== job.attempts ||
              !canClearStepConversion(stored)
            )
              return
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
            action === 'clear'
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
  put(job, create = false) {
    return writeConversion(job, create ? 'create' : 'update')
  },
  async clear(job) {
    if (!(await writeConversion(job, 'clear'))) {
      throw new Error('This conversion has changed and could not be cleared.')
    }
  },
}

export const runStepConversion: ConversionRunner = async (
  job,
  token,
  signal
) => {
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
    const cancel = () => {
      void cascade.cancel(job.id)
    }
    signal.addEventListener('abort', cancel, { once: true })
    try {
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
          expectedFiles[name] = Array.from(new Uint8Array(digest), (octet) =>
            octet.toString(16).padStart(2, '0')
          ).join('')
        }
        if (signal.aborted) {
          throw new Error('Verification interrupted.')
        }
      }
      const result = await cascade.run(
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
    const finish = (error?: string) => {
      if (settled) {
        return
      }
      settled = true
      clearTimeout(timeout)
      clearInterval(heartbeat)
      signal.removeEventListener('abort', abort)
      if (error && submitted && ws.readyState === WebSocket.OPEN) {
        ws.send(
          JSON.stringify({
            type: 'system',
            command: 'cancel',
          } satisfies MlCopilotClientMessage)
        )
      }
      ws.close()
      if (error) {
        reject(new Error(error))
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
    const abort = () =>
      finish('Conversion interrupted. Retry to start a new attempt.')
    const timeout = setTimeout(
      () => finish('Conversion timed out. Retry to start a new attempt.'),
      20 * 60 * 1000
    )
    const heartbeat = setInterval(() => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'ping' }))
      }
    }, 4000)
    signal.addEventListener('abort', abort, { once: true })
    ws.onopen = () =>
      ws.send(
        JSON.stringify({
          type: 'headers',
          headers: { Authorization: `Bearer ${token}` },
        })
      )
    ws.onerror = () =>
      finish('Could not connect to Zookeeper. Check your connection and retry.')
    ws.onclose = () =>
      finish('Connection to Zookeeper was lost. Retry to start a new attempt.')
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
          error instanceof Error
            ? error.message
            : 'The conversion returned an unreadable result. Please retry.'
        )
      }
    }
  })
}

export const stepConversions = new StepConversionQueue(
  conversionStorage,
  runStepConversion
)
