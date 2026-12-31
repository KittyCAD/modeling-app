import {
  effect,
  signal,
  type ReadonlySignal,
  type Signal,
} from '@preact/signals-core'
import {
  parseResourceName,
  type ResourceDirectory,
} from '@src/lib/resources/directory'
import { reportRejection } from '@src/lib/trap'
import { isArray } from '@src/lib/utils'

export type MiniTurn = {
  id: string
  at: number
  request: string
  status: 'applied' | 'unsupported' | 'needs-selection' | 'unavailable'
  message: string
  command?: string
  durationMs?: number
  modelSha256?: string
}

type Scope = {
  directory: Pick<ResourceDirectory, 'read' | 'write'>
}

type Record = {
  turns: Signal<readonly MiniTurn[]>
  loaded: boolean
  loading?: Promise<void>
  saving: Promise<void>
}

const maximumTurns = 50

function validTurn(value: unknown): value is MiniTurn {
  if (!value || typeof value !== 'object') return false
  const turn = value as Partial<MiniTurn>
  return (
    typeof turn.id === 'string' &&
    turn.id.length <= 64 &&
    typeof turn.at === 'number' &&
    Number.isSafeInteger(turn.at) &&
    turn.at >= 0 &&
    turn.at <= 8_640_000_000_000_000 &&
    typeof turn.request === 'string' &&
    turn.request.length <= 5000 &&
    typeof turn.message === 'string' &&
    turn.message.length <= 1000 &&
    (turn.command === undefined ||
      (typeof turn.command === 'string' && turn.command.length <= 64)) &&
    (turn.durationMs === undefined ||
      (Number.isSafeInteger(turn.durationMs) &&
        turn.durationMs >= 0 &&
        turn.durationMs <= 86_400_000)) &&
    (turn.modelSha256 === undefined ||
      (typeof turn.modelSha256 === 'string' &&
        /^[0-9a-f]{64}$/.test(turn.modelSha256))) &&
    (turn.status === 'applied' ||
      turn.status === 'unsupported' ||
      turn.status === 'needs-selection' ||
      turn.status === 'unavailable')
  )
}

async function historyFile(projectPath: string) {
  const bytes = new TextEncoder().encode(projectPath)
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  const name = parseResourceName(
    `${Array.from(hash, (byte) => byte.toString(16).padStart(2, '0')).join('')}.json`
  )
  if (name instanceof Error) return Promise.reject(name)
  return name
}

export function createMiniHistory(scopes: ReadonlySignal<Scope | undefined>) {
  const records = new Map<string, Record>()
  let activeScope: Scope | undefined
  let generation = 0

  function recordFor(projectPath: string): Record {
    let record = records.get(projectPath)
    if (!record) {
      record = {
        turns: signal<readonly MiniTurn[]>([]),
        loaded: false,
        saving: Promise.resolve(),
      }
      records.set(projectPath, record)
    }
    return record
  }

  async function load(projectPath: string): Promise<void> {
    const record = recordFor(projectPath)
    const scope = activeScope
    if (!scope || record.loaded) return
    if (record.loading) return record.loading
    const current = generation
    const loading = (async () => {
      const text = await scope.directory.read(await historyFile(projectPath))
      let parsed: unknown = []
      try {
        parsed = text ? JSON.parse(text) : []
      } catch {
        parsed = []
      }
      if (current !== generation || activeScope !== scope) return
      record.turns.value = isArray(parsed)
        ? parsed.filter(validTurn).slice(-maximumTurns)
        : []
      record.loaded = true
    })()
    record.loading = loading
    try {
      await loading
    } finally {
      if (record.loading === loading) record.loading = undefined
    }
  }

  async function append(
    projectPath: string,
    turn: MiniTurn,
    expectedGeneration: number
  ): Promise<'saved' | 'memory-only'> {
    if (!validTurn(turn)) return Promise.reject(new Error('Invalid Mini turn'))
    if (expectedGeneration !== generation)
      return Promise.reject(
        new Error('The Mini account changed during the request')
      )
    const scope = activeScope
    if (!scope) {
      const record = recordFor(projectPath)
      record.turns.value = [...record.turns.value, turn].slice(-maximumTurns)
      return 'memory-only'
    }
    const current = generation
    await load(projectPath)
    if (current !== generation || activeScope !== scope)
      return Promise.reject(
        new Error('The signed-in account changed during the Mini request')
      )
    const record = recordFor(projectPath)
    const turns = [...record.turns.value, turn].slice(-maximumTurns)
    record.turns.value = turns
    const name = await historyFile(projectPath)
    if (current !== generation || activeScope !== scope)
      return Promise.reject(
        new Error('The signed-in account changed during the Mini request')
      )
    record.saving = record.saving
      .catch(() => undefined)
      .then(() => scope.directory.write(name, JSON.stringify(turns)))
    await record.saving
    return 'saved'
  }

  return {
    forProject: (projectPath: string) => recordFor(projectPath).turns,
    load,
    append,
    generation: () => generation,
    start: () => {
      const stop = effect(() => {
        const scope = scopes.value
        if (scope === activeScope) return
        activeScope = scope
        generation++
        for (const [projectPath, record] of records) {
          record.turns.value = []
          record.loaded = false
          record.loading = undefined
          record.saving = Promise.resolve()
          if (scope) void load(projectPath).catch(reportRejection)
        }
      })
      return () => {
        stop()
        activeScope = undefined
        generation++
        for (const record of records.values()) record.turns.value = []
      }
    },
  }
}
