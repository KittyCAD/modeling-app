import {
  activityType,
  liveActivities,
  liveActivitiesFacet,
} from '@src/lib/activity/registry/contract'
import { projectBehaviorsFacet } from '@src/lib/zookeeper/next/registry/contract'
import { personalStorage } from '@src/lib/resources/registry/personal'
import { effect, signal } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import { contribute, factory } from 'plankton'
import toast from 'react-hot-toast'
import { ActionButton } from '@src/components/ActionButton'
import { authService } from '@src/lib/auth/registry/contract'
import { deferOperation } from '@src/lib/commands/operation'
import { CONVERT_TO_KCL_LABEL } from '@src/lib/constants'
import { isStepFile } from '@src/lib/fileExtensions'
import { getRelativePathIfContained } from '@src/lib/paths'
import fsZds from '@src/lib/fs-zds'
import {
  type OpenProjectSession,
  projectSessionService,
} from '@src/lib/projectSession/next/contract'
import {
  type ProjectMenuItem,
  projectMenuItemsFacet,
} from '@src/lib/projectSession/next/projectMenu'
import { projectStorageProvidersFacet } from '@src/lib/projectSession/storage'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { zookeeperQuickPromptService } from '@src/lib/zookeeper/next/registry/contract'
import {
  createStepConverter,
  type StepSource,
} from '@src/lib/stepConversion/convert'
import {
  commandsFacet,
  GLOBAL_COMMAND_SCOPES,
} from '@src/registry/contracts/commands'
import { projectExplorerRowContextMenuItemsFacet } from '@src/registry/contracts/projectExplorer'
import { observe, observeService } from '@src/registry/inputs'

const stepCommand = {
  groupId: 'application',
  name: CONVERT_TO_KCL_LABEL,
  description: 'Reconstruct a STEP file as editable KCL with Zookeeper.',
  icon: 'file',
  scopes: GLOBAL_COMMAND_SCOPES,
  needsReview: false,
} as const

/** Capture the opening when offering an action. A later selection cannot redirect the attachment. */
export const stepConversion = factory({
  dependencies: {
    auth: observeService(authService),
    collection: personalStorage,
    projects: observeService(projectSessionService),
    tabs: observeService(workspaceTabsService),
    storage: observe(projectStorageProvidersFacet),
    prompts: observeService(zookeeperQuickPromptService),
  },
  create({ auth, collection, projects, tabs, storage, prompts }) {
    const live = liveActivities()
    const preparing = activityType(
      'step.preparing',
      ({ name }: { name: string }) => (
        <p role="status">Preparing {name} for conversion…</p>
      )
    )
    const lifetime = new AbortController()
    const resources = collection('zookeeper')
    const convert = createStepConverter(() => {
      const scope = resources.peek()
      const token = auth.current.peek()?.token.peek()
      if (scope && token)
        return {
          accountId: scope.accountId,
          environment: scope.environment,
          token,
        }
    }, lifetime.signal)
    function writable(session: OpenProjectSession) {
      const project = session.project.value
      const provider = storage.value
        .map((resolve) => resolve(project.contents.path))
        .find(Boolean)
      return (
        project.metadata.readWriteAccess &&
        !provider?.readOnly?.value &&
        provider?.writeAvailability.value.writable !== false
      )
    }
    function run(session: OpenProjectSession, source?: StepSource) {
      const tab = tabs.current.peek()?.activeId.peek()
      const provider = prompts.current.peek()
      const isCurrent = () =>
        !lifetime.signal.aborted &&
        !session.signal.aborted &&
        projects.current.peek()?.currentSession.peek() === session &&
        tabs.current.peek()?.activeId.peek() === tab &&
        prompts.current.peek() === provider
      if (!isCurrent()) return
      if (!writable(session)) {
        toast.error(
          'Make an editable copy of this project to convert STEP files.'
        )
        return
      }
      const chat = provider?.forProject(session)
      if (!chat) {
        toast.error('Zookeeper is unavailable in this project.')
        return
      }
      convert(
        {
          signal: session.signal,
          isCurrent: () => isCurrent() && writable(session),
          preparing(name, signal) {
            live.publish(
              preparing(
                crypto.randomUUID(),
                'Preparing ' + name,
                { name },
                session
              ),
              signal
            )
          },
          async start(text, file) {
            const problem = chat.ask({
              instructions: text,
              files: [file],
              newChat: true,
            })
            if (problem) toast.error(problem.message)
            return !problem
          },
        },
        source
      )
    }
    const menu: ProjectMenuItem = {
      id: 'project.convert',
      isVisible: () => !!prompts.current.value,
      group: 'files',
      order: 15,
      native: {
        label: 'File.Convert',
        run(session) {
          run(session)
          return undefined
        },
      },
      Component({ session, className, close }) {
        useSignals()
        const disabled = !writable(session)
        return (
          <li className="contents">
            <ActionButton
              Element="button"
              tabIndex={0}
              className={className}
              disabled={disabled}
              title={
                disabled
                  ? 'Choose a writable project to convert STEP files.'
                  : undefined
              }
              onClick={() => {
                close()
                run(session)
              }}
            >
              {CONVERT_TO_KCL_LABEL}
            </ActionButton>
          </li>
        )
      },
    }
    // Resolving cloud storage calls service methods. Facets can only read
    // the resulting availability while Plankton collects commands.
    const writableOpening = signal<OpenProjectSession>()
    return {
      start: () =>
        effect(() => {
          const session = projects.current.value?.currentSession.value
          writableOpening.value =
            session && writable(session) ? session : undefined
        }),
      dispose: () => lifetime.abort(),
      items: [
        contribute(liveActivitiesFacet, live.items),
        contribute(projectBehaviorsFacet, () => ({
          id: 'step.convert',
          afterPrompt: true,
          label: CONVERT_TO_KCL_LABEL,
          forProject(session, _chat, active) {
            if (session !== writableOpening.value || !prompts.current.value)
              return
            const path = active?.editor.src.value
            const relative =
              isStepFile(path) &&
              getRelativePathIfContained(
                session.project.value.contents.path,
                path
              )
            if (!relative) return { run: () => run(session) }
            return {
              suggestion: { target: relative, priority: 70 },
              run: () =>
                run(session, {
                  name: fsZds.basename(relative),
                  read: () => session.files.readBytes(relative),
                }),
            }
          },
        })),
        contribute(commandsFacet, () => {
          const session = writableOpening.value
          if (session && prompts.current.value)
            return {
              ...stepCommand,
              operation: deferOperation(() => run(session)),
            }
        }),
        contribute(projectMenuItemsFacet, () => menu),
        contribute(projectExplorerRowContextMenuItemsFacet, () => {
          const session = projects.current.value?.currentSession.value
          return {
            id: 'zookeeper.convert-step',
            label: CONVERT_TO_KCL_LABEL,
            isVisible: ({ row, project }) =>
              !!prompts.current.value &&
              !!session &&
              project?.path === session.project.value.contents.path &&
              !row.isFake &&
              !row.isFolder &&
              isStepFile(row.name),
            disabled: ({ readOnly }) => !!readOnly,
            disabledReason: ({ readOnly }) =>
              readOnly ? 'This project is read-only.' : undefined,
            onSelect({ row, project, readOnly }) {
              if (
                !session ||
                readOnly ||
                !project ||
                project.path !== session.project.peek().contents.path
              )
                return
              const relative = fsZds.relative(project.path, row.path)
              run(session, {
                name: row.name,
                read: () => session.files.readBytes(relative),
              })
            },
          }
        }),
      ],
    }
  },
})
