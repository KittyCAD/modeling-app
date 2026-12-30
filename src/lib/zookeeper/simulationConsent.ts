import { validate, version } from 'uuid'
import { computed, signal } from '@preact/signals-core'
import {
  loadSimulationPreference,
  onSimulationPreference,
  saveSimulationPreference,
} from '@src/lib/zookeeper/simulationPreference'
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
export const simulationChoices: Record<SimulationDecision, string> = {
  always_allow: 'Always Allow',
  allow_once: 'Allow Once',
  never: 'Never',
}

export function createSimulationConsent(
  accountId: string | undefined,
  getApiToken: () => string
) {
  const seen = new Set<string>()
  const pendingId = signal<string>()
  const savingRequest = new WeakMap<ActivityTurn, string>()
  let active: { turn: ActivityTurn; projectId: string } | undefined
  function endTurn() {
    active?.turn.simulation.peek()?.cancel()
    pendingId.value = undefined
    active = undefined
  }
  return {
    endTurn,
    pending: computed(() => !!pendingId.value),
    detach() {
      if (!active) return
      active.turn.simulation.peek()?.cancel()
      pendingId.value = undefined
      // Invalidate choices still waiting on a preference write. A fresh
      // request can be presented when the same turn is attached again.
      active = { ...active }
    },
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
      const unsubscribe = onSimulationPreference(
        account,
        (saved) => {
          if (saved.permission === 'never') finish()
        },
        () => {
          void loadSimulationPreference(token).then((saved) => {
            if (!(saved instanceof Error) && saved.permission === 'never')
              finish()
          })
        }
      )
      function finish(decision?: SimulationDecision) {
        if (turn.simulation.peek()?.choose !== finish) return
        unsubscribe()
        turn.simulation.value = undefined
        if (!decision || !current()) {
          reply.resolve(new ClientCommandError('Simulation request cancelled.'))
          return
        }
        if (decision === 'allow_once') {
          savingRequest.set(turn, requestId)
          void loadSimulationPreference(token).then((saved) => {
            if (!current() || savingRequest.get(turn) !== requestId) {
              reply.resolve(
                new ClientCommandError('Simulation request cancelled.')
              )
              return
            }
            if (saved instanceof Error || saved.permission === 'never') {
              turn.notice.value =
                saved instanceof Error
                  ? saved.message
                  : 'Simulations are disabled in Settings.'
              reply.resolve(new ClientCommandError(turn.notice.value))
              return
            }
            turn.notice.value = 'Allowed one simulation.'
            reply.resolve({ decision })
          })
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
      // Leaving before a permission read or write finishes also cancels
      // the choice, even though its buttons have already disappeared.
      pendingId.value = requestId
      turn.simulation.value = {
        requestId,
        summary: args.summary,
        choose: finish,
        cancel: () => finish(),
      }
      return reply.promise.finally(() => {
        if (pendingId.peek() === requestId) pendingId.value = undefined
      })
    },
  }
}
