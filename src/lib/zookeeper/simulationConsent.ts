import { validate, version } from 'uuid'
import { withAPIBaseURL } from '@src/lib/withBaseURL'
import { isRecord } from '@src/lib/utils'
import type { ActivityTurn } from '@src/lib/zookeeper/applicationActivity'
import {
  type ClientCommandDefinition,
  ClientCommandError,
} from '@src/lib/zookeeper/clientCommands'

const maxSummaryLength = 16384

export const simulationConsentCommand: ClientCommandDefinition = {
  id: 'simulation.request_consent',
  title: 'Request simulation consent',
  description: 'Reserved for server-initiated simulation offers.',
  input_schema: {
    type: 'object',
    properties: {
      project_id: { type: 'string' },
      summary: { type: 'string' },
    },
    required: ['project_id'],
    additionalProperties: false,
  },
}

export type SimulationDecision = 'always_allow' | 'allow_once' | 'never'
export type Preference = Exclude<SimulationDecision, 'allow_once'> | 'ask'
export const simulationChoices: Record<SimulationDecision, string> = {
  always_allow: 'Always Allow',
  allow_once: 'Allow Once',
  never: 'Never',
}

async function requestPreference(
  token: string,
  permission?: Preference
): Promise<Preference | Error> {
  const failure = new Error(
    permission
      ? 'Could not save simulation permissions.'
      : 'Could not load simulation permissions.'
  )
  if (!token) return failure
  try {
    const response = await fetch(
      withAPIBaseURL('/user/zookeeper/simulation-permission'),
      {
        method: permission ? 'PUT' : 'GET',
        headers: {
          Authorization: 'Bearer ' + token,
          ...(permission ? { 'Content-Type': 'application/json' } : {}),
        },
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
        body: permission ? JSON.stringify({ permission }) : undefined,
      }
    )
    if (!response.ok) return failure
    const data: unknown = await response.json()
    if (!isRecord(data)) return failure
    const saved = data.permission
    if (saved !== 'ask' && saved !== 'always_allow' && saved !== 'never')
      return failure
    if (permission && saved !== permission) return failure
    return saved
  } catch {
    return failure
  }
}

// A preference belongs to the account, even when its originating chat ends
// or Settings unmounts. Only retain accounts while a write is in flight.
const saves = new Map<string, Promise<Preference | Error>>()
const listeners = new Set<(accountId: string, saved: Preference) => void>()

export function onSimulationPreference(
  accountId: string,
  changed: (saved: Preference) => void
) {
  const listener = (id: string, saved: Preference) => {
    if (id === accountId) changed(saved)
  }
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function loadSimulationPreference(token: string) {
  return requestPreference(token)
}

export async function saveSimulationPreference(
  accountId: string,
  token: string,
  choice: Preference
): Promise<Preference | Error> {
  const write = () => requestPreference(token, choice)
  const save = saves.get(accountId)?.then(write) ?? write()
  saves.set(accountId, save)
  const result = await save
  const latest = saves.get(accountId) === save
  if (latest) saves.delete(accountId)
  if (!(result instanceof Error)) {
    for (const listener of listeners) listener(accountId, result)
  }
  // A later decision is queued. The earlier PUT cannot authorize a job.
  return latest
    ? result
    : new Error('A newer simulation permission was selected.')
}

export function createSimulationConsent(
  accountId: string | undefined,
  getApiToken: () => string
) {
  const seen = new Set<string>()
  const savingRequest = new WeakMap<ActivityTurn, string>()
  let active: { turn: ActivityTurn; projectId: string } | undefined
  function endTurn() {
    active?.turn.simulation.peek()?.cancel()
    active = undefined
  }
  return {
    endTurn,
    beginTurn(turn: ActivityTurn | undefined, projectId?: string) {
      endTurn()
      if (turn && projectId) active = { turn, projectId }
    },
    request(
      requestId: string,
      args: Record<string, unknown>,
      isCurrent: () => boolean
    ) {
      const id = requestId.slice('consent-'.length).toLowerCase()
      const pending = active?.turn.simulation.peek()
      if (pending?.requestId === requestId) pending.cancel()
      if (
        !active ||
        !accountId ||
        !isCurrent() ||
        !requestId.startsWith('consent-') ||
        !validate(id) ||
        version(id) !== 4 ||
        seen.has(id) ||
        Object.keys(args).some(
          (key) => key !== 'project_id' && key !== 'summary'
        ) ||
        (args.summary !== undefined &&
          (typeof args.summary !== 'string' ||
            !args.summary.trim() ||
            args.summary.length > maxSummaryLength)) ||
        args.project_id !== active.projectId
      )
        return new ClientCommandError('Invalid or inactive simulation request.')
      seen.add(id)
      const session = active
      const { turn } = session
      if (pending)
        return new ClientCommandError(
          'A simulation request is already pending.'
        )
      const token = getApiToken()
      const account = accountId
      const current = () =>
        active === session && isCurrent() && getApiToken() === token
      const reply = Promise.withResolvers<
        { decision: SimulationDecision } | ClientCommandError
      >()
      const unsubscribe = onSimulationPreference(account, (saved) => {
        if (saved === 'never') finish()
      })
      function finish(decision?: SimulationDecision) {
        if (turn.simulation.peek()?.choose !== finish) return
        unsubscribe()
        turn.simulation.value = undefined
        if (!decision || !current()) {
          reply.resolve(new ClientCommandError('Simulation request cancelled.'))
          return
        }
        if (decision === 'allow_once') {
          turn.notice.value = 'Allowed one simulation.'
          reply.resolve({ decision })
          return
        }
        const saving = 'Saving simulation permissions...'
        savingRequest.set(turn, requestId)
        turn.notice.value = saving
        void saveSimulationPreference(account, token, decision).then(
          (result) => {
            if (
              savingRequest.get(turn) === requestId &&
              turn.notice.peek() === saving
            ) {
              turn.notice.value =
                result instanceof Error
                  ? result.message
                  : 'Simulation permission set to ' +
                    simulationChoices[decision] +
                    '.'
            }
            if (!current()) {
              reply.resolve(
                new ClientCommandError('Simulation request cancelled.')
              )
            } else if (result instanceof Error) {
              reply.resolve(new ClientCommandError(result.message))
            } else {
              reply.resolve({ decision })
            }
          }
        )
      }
      savingRequest.delete(turn)
      turn.notice.value = ''
      turn.simulation.value = {
        requestId,
        summary: args.summary,
        choose: finish,
        cancel: () => finish(),
      }
      return reply.promise
    },
  }
}
