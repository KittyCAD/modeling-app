import { validate, version } from 'uuid'
import { withAPIBaseURL } from '@src/lib/withBaseURL'
import { isRecord } from '@src/lib/utils'
import type { ActivityTurn } from '@src/lib/zookeeper/applicationActivity'
import {
  type ClientCommandDefinition,
  ClientCommandError,
} from '@src/lib/zookeeper/clientCommands'

export const simulationConsentCommand: ClientCommandDefinition = {
  id: 'simulation.request_consent',
  title: 'Request simulation consent',
  description: 'Reserved for server-initiated simulation offers.',
  input_schema: {
    type: 'object',
    properties: { project_id: { type: 'string' } },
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

export const preferenceChanged = 'zds-simulation-permission-changed'

export async function simulationPreference(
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
    if (permission) window.dispatchEvent(new Event(preferenceChanged))
    return saved
  } catch {
    return failure
  }
}

export function createSimulationConsent(getApiToken: () => string) {
  const seen = new Set<string>()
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
        !isCurrent() ||
        !requestId.startsWith('consent-') ||
        !validate(id) ||
        version(id) !== 4 ||
        seen.has(id) ||
        Object.keys(args).length !== 1 ||
        args.project_id !== active.projectId
      )
        return new ClientCommandError('Invalid or inactive simulation request.')
      seen.add(id)
      const { turn } = active
      if (pending)
        return new ClientCommandError(
          'A simulation request is already pending.'
        )
      const token = getApiToken()
      const current = () =>
        active?.turn === turn && isCurrent() && getApiToken() === token
      const reply = Promise.withResolvers<
        { decision: SimulationDecision } | ClientCommandError
      >()
      function finish(decision?: SimulationDecision) {
        if (turn.simulation.peek()?.choose !== finish) return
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
        turn.notice.value = 'Saving simulation permissions...'
        void simulationPreference(token, decision).then((result) => {
          if (!current()) {
            reply.resolve(
              new ClientCommandError('Simulation request cancelled.')
            )
          } else if (result instanceof Error) {
            turn.notice.value = result.message
            reply.resolve(new ClientCommandError(result.message))
          } else {
            turn.notice.value =
              'Simulation permission set to ' +
              simulationChoices[decision] +
              '.'
            reply.resolve({ decision })
          }
        })
      }
      turn.notice.value = ''
      turn.simulation.value = {
        requestId,
        choose: finish,
        cancel: () => finish(),
      }
      return reply.promise
    },
  }
}
