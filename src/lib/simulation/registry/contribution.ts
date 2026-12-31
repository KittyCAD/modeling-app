import { createSimulationPreferences } from '@src/lib/simulation/simulationPreference'
import { simulationRuns, offersUpgrade } from '@src/lib/simulation/run'
import { notificationsService } from '@src/lib/notifications/registry/contract'
import {
  activityType,
  liveActivities,
  liveActivitiesFacet,
} from '@src/lib/activity/registry/contract'
import { authService } from '@src/lib/auth/registry/contract'
import { accountSectionsFacet } from '@src/lib/settings/registry/contract'
import { useSignals } from '@preact/signals-react/runtime'
import { createElement, Suspense } from 'react'
import { contribute } from 'plankton'
import { replyActivitiesFacet } from '@src/lib/zookeeper/next/registry/contract'
import { lazy } from 'react'
import { factory } from 'plankton'
import { observeService } from '@src/registry/inputs'
import {
  turnCommandsFacet,
  type TurnCommand,
} from '@src/lib/clientCommands/registry/contract'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import { fileOperationsService } from '@src/registry/contracts/fileOperations'
import { ClientCommandError } from '@src/lib/clientCommands/transport'
import {
  createProjectResultReceiver,
  saveResultsCommand,
} from '@src/lib/simulation/projectResults'
import { simulationConsent } from '@src/lib/simulation/consent'

const Settings = lazy(() =>
  import('@src/lib/simulation/SimulationSettings').then((m) => ({
    default: m.SimulationSettings,
  }))
)
const request = activityType(
  'simulation.permission',
  lazy(() =>
    import('@src/lib/simulation/ConsentRequest').then((m) => ({
      default: m.ConsentRequest,
    }))
  )
)
const SimulationResults = lazy(() =>
  import('@src/lib/simulation/SimulationResults').then((m) => ({
    default: m.SimulationResults,
  }))
)
export default factory({
  dependencies: {
    notifications: observeService(notificationsService),
    auth: observeService(authService),
    files: observeService(fileOperationsService),
    sessions: observeService(projectSessionService),
  },
  create({ notifications, auth, files, sessions }) {
    const receivers = new WeakMap<
      AbortSignal,
      ReturnType<typeof createProjectResultReceiver>
    >()
    const save: TurnCommand = {
      command: saveResultsCommand,
      available(opening) {
        const project = opening.project.peek()
        return !project.storage && project.metadata.readWriteAccess
      },
      async execute({ projectId, turn, opening, args, requestId, isCurrent }) {
        const storage = files.current.peek()
        const projects = sessions.current.peek()
        if (
          !storage ||
          !projects ||
          turn.aborted ||
          opening.project.peek().storage ||
          !isCurrent()
        )
          return new ClientCommandError('No active local project.')
        let receiver = receivers.get(turn)
        if (!receiver) {
          receiver = createProjectResultReceiver({
            projectId,
            opening,
            projects,
            files: storage,
          })
          receivers.set(turn, receiver)
          turn.addEventListener('abort', receiver.discard, { once: true })
        }
        return receiver.accept(
          requestId,
          args,
          () =>
            !turn.aborted &&
            isCurrent() &&
            storage === files.current.peek() &&
            projects === sessions.current.peek()
        )
      },
    }
    const live = liveActivities()
    const lifetime = new AbortController()
    const preferences = createSimulationPreferences()
    const consent = simulationConsent(
      preferences,
      lifetime.signal,
      () => auth.current.peek()?.user.peek()?.id,
      (id, opening, offer, signal) =>
        live.publish(
          request(id, 'Simulation in ' + offer.name, offer, opening),
          signal
        ),
      (message) => notifications.current.peek()?.info(message, { toast: false })
    )
    const results = activityType('simulation.results', SimulationResults)
    function Permissions() {
      useSignals()
      const accountId = auth.current.value?.user.value?.id
      const token = auth.current.value?.token.value
      return accountId && token
        ? createElement(
            Suspense,
            null,
            createElement(Settings, {
              preferences,
              accountId,
              token,
              key: accountId,
            })
          )
        : null
    }
    return {
      dispose: () => lifetime.abort(),
      items: [
        contribute(accountSectionsFacet, () => ({
          id: 'simulations',
          Component: Permissions,
        })),
        contribute(liveActivitiesFacet, live.items),
        contribute(replyActivitiesFacet, () => ({
          interpret({ opening, downloads, results: facts }) {
            const frames = facts.flatMap((fact) =>
              'detail' in fact ? [] : [fact]
            )
            const { runs } = simulationRuns(frames)
            const upgrade = offersUpgrade(frames)
            return {
              items:
                runs.length || upgrade
                  ? [
                      results('runs', 'Simulation results', {
                        opening,
                        downloads,
                        runs,
                        upgrade,
                      }),
                    ]
                  : [],
              handled: runs.flatMap((run) => run.files),
            }
          },
        })),
        contribute(turnCommandsFacet, () => consent),
        contribute(turnCommandsFacet, () => save),
      ],
    }
  },
})
