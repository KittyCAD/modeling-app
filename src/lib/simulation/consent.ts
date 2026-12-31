import type { TurnCommand } from '@src/lib/clientCommands/registry/contract'
import { ClientCommandError } from '@src/lib/clientCommands/transport'

import { REGEXP_UUIDV4 } from '@src/lib/constants'
import {
  loadSimulationPreference,
  type SimulationPreferences,
} from '@src/lib/simulation/simulationPreference'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
type Decision = 'allow_once' | 'always_allow' | 'never'
export interface Offer {
  name: string
  summary?: string
  choose: (decision?: Decision) => void
}
export function simulationConsent(
  preferences: SimulationPreferences,
  lifetime: AbortSignal,
  account: () => string | undefined,
  publish: (
    id: string,
    opening: OpenProjectSession,
    offer: Offer,
    signal: AbortSignal
  ) => void,
  receipt?: (message: string) => void
): TurnCommand {
  const deciding = new WeakSet<AbortSignal>()
  const seen = new WeakMap<AbortSignal, Set<string>>()
  return {
    command: {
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
    },
    async execute({
      requestId,
      args,
      turn,
      projectId,
      opening,
      getApiToken,
      isCurrent,
    }) {
      const requests = seen.get(turn) ?? new Set<string>()
      const { summary } = args
      const denied = new ClientCommandError('Simulation not approved.')
      if (
        !requestId.startsWith('consent-') ||
        !REGEXP_UUIDV4.test(requestId.slice(8)) ||
        requests.has(requestId.toLowerCase()) ||
        deciding.has(turn) ||
        args.project_id !== projectId ||
        Object.keys(args).some(
          (key) => !['project_id', 'summary'].includes(key)
        ) ||
        (summary !== undefined &&
          (typeof summary !== 'string' ||
            !summary.trim() ||
            summary.length > 16384))
      )
        return denied
      requests.add(requestId.toLowerCase())
      seen.set(turn, requests)
      const owner = account()
      const token = getApiToken()
      const valid = () =>
        owner === account() &&
        isCurrent() &&
        !lifetime.aborted &&
        !turn.aborted &&
        !opening.signal.aborted &&
        opening.project.peek().metadata.readWriteAccess &&
        !!token &&
        token === getApiToken()
      if (!owner || !valid()) return denied
      deciding.add(turn)
      try {
        const cancelled = AbortSignal.any([lifetime, turn, opening.signal])
        const decision = await new Promise<Decision | undefined>((resolve) => {
          const pending = new AbortController()
          const cancel = () => choose()
          function check() {
            void loadSimulationPreference(token).then((saved) => {
              if (!(saved instanceof Error) && saved.permission === 'never')
                cancel()
            })
          }
          const unsubscribe = preferences.subscribe(
            owner,
            (saved) => {
              if (saved.permission === 'never') cancel()
            },
            check
          )
          function choose(value?: Decision) {
            if (pending.signal.aborted) return
            pending.abort()
            unsubscribe()
            cancelled.removeEventListener('abort', cancel)
            resolve(value)
          }
          cancelled.addEventListener('abort', cancel, { once: true })
          publish(
            requestId,
            opening,
            { name: opening.project.peek().contents.name, summary, choose },
            pending.signal
          )
        })
        if (!decision || !valid()) return denied
        const saved =
          decision === 'allow_once'
            ? await loadSimulationPreference(token)
            : await preferences.save(owner, token, decision, undefined, valid)
        if (
          !valid() ||
          saved instanceof Error ||
          (decision === 'allow_once' && saved.permission === 'never')
        )
          return denied
        receipt?.(
          decision === 'allow_once'
            ? 'Simulation allowed once in ' +
                opening.project.peek().contents.name
            : decision === 'never'
              ? 'Simulation permission set to Never.'
              : 'Simulation permission set to Always Allow.'
        )
        return { decision }
      } finally {
        deciding.delete(turn)
      }
    },
  }
}
