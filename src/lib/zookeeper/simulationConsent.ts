import { NIL, validate, version } from 'uuid'
import type { Project } from '@src/lib/projectSession/next/types'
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
type Preference = Exclude<SimulationDecision, 'allow_once'> | 'ask'
export const simulationChoices: Record<SimulationDecision, string> = {
  always_allow: 'Always Allow',
  allow_once: 'Allow Once',
  never: 'Never',
}

export function simulationPreferenceKey(
  accountId: string,
  project: Project,
  localId: string = NIL
) {
  const identity = project.storage
    ? ['cloud', project.storage.projectId]
    : ['local', project.contents.path, localId]
  return 'zds.zookeeper.simulations.' + JSON.stringify([accountId, ...identity])
}

export function simulationPreference(key: string): Preference {
  try {
    const value = localStorage.getItem(key)
    if (value === 'always_allow' || value === 'never') return value
  } catch {
    // When storage is unavailable, still allow a one-time decision.
  }
  return 'ask'
}

const preferenceChanged = 'zds-simulation-preference-changed'

export function watchSimulationPreference(refresh: () => void) {
  window.addEventListener('storage', refresh)
  window.addEventListener(preferenceChanged, refresh)
  return () => {
    window.removeEventListener('storage', refresh)
    window.removeEventListener(preferenceChanged, refresh)
  }
}

export function saveSimulationPreference(key: string, value: Preference) {
  try {
    if (value === 'ask') localStorage.removeItem(key)
    else localStorage.setItem(key, value)
    window.dispatchEvent(new Event(preferenceChanged))
  } catch {
    return new Error('Could not save your simulation preference.')
  }
}

export function createSimulationConsent(key: string) {
  const seen = new Set<string>()
  let active: { turn: ActivityTurn; projectId: string } | undefined
  function endTurn() {
    active?.turn.simulation.peek()?.cancel()
    active = undefined
  }
  return {
    endTurn,
    beginTurn(turn: ActivityTurn, projectId: string) {
      endTurn()
      active = { turn, projectId }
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
      const preference = simulationPreference(key)
      if (preference !== 'ask') {
        turn.notice.value =
          'Simulation permission from Settings: ' +
          simulationChoices[preference]
        return { decision: preference }
      }

      const reply = Promise.withResolvers<
        { decision: SimulationDecision } | ClientCommandError
      >()
      function finish(decision?: SimulationDecision) {
        if (turn.simulation.peek()?.choose !== finish) return
        turn.simulation.value = undefined
        if (!decision || !isCurrent()) {
          reply.resolve(new ClientCommandError('Simulation request cancelled.'))
          return
        }
        const error =
          decision !== 'allow_once' && saveSimulationPreference(key, decision)
        if (error) {
          turn.notice.value = error.message
          reply.resolve(new ClientCommandError(error.message))
          return
        }
        turn.notice.value = 'Simulation: ' + simulationChoices[decision]
        reply.resolve({ decision })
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
