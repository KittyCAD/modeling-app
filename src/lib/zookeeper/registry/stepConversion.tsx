import { personalStorage } from '@src/lib/resources/registry/personal'
import { signal } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import { contribute, factory, provide } from 'plankton'
import toast from 'react-hot-toast'
import { ActionButton } from '@src/components/ActionButton'
import { authService } from '@src/lib/auth/registry/contract'
import { deferOperation } from '@src/lib/commands/operation'
import { CONVERT_TO_KCL_LABEL } from '@src/lib/constants'
import { isStepFile } from '@src/lib/fileExtensions'
import fsZds from '@src/lib/fs-zds'
import {
  type OpenProjectSession,
  projectSessionService,
} from '@src/lib/projectSession/next/contract'
import { projectMenuItemsFacet } from '@src/lib/projectSession/next/projectMenu'
import { projectStorageProvidersFacet } from '@src/lib/projectSession/storage'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { homeComposerPrompts } from '@src/lib/zookeeper/registry/composer'
import {
  stepConversionService,
  zookeeperQuickPromptService,
} from '@src/lib/zookeeper/registry/contract'
import {
  createStepConverter,
  type StepSource,
} from '@src/lib/zookeeper/stepConversion'
import {
  commandsFacet,
  GLOBAL_COMMAND_SCOPES,
} from '@src/registry/contracts/commands'
import { projectExplorerRowContextMenuItemsFacet } from '@src/registry/contracts/projectExplorer'
import { settingsService } from '@src/registry/contracts/settings'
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
    settings: observeService(settingsService),
    composer: observeService(homeComposerPrompts),
  },
  create({
    auth,
    collection,
    projects,
    tabs,
    storage,
    prompts,
    settings,
    composer,
  }) {
    const lifetime = new AbortController()
    const home = signal<() => void>()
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
          async start(text, file) {
            const mode = settings.required().current.peek().app.zookeeperMode
            const homeMode =
              tabs.current.peek()?.selection.peek()?.workspace.id ===
              'home.preview'
                ? composer.current.peek()?.reasoning.peek()
                : undefined
            await chat.startConversation({
              text,
              mode: homeMode ?? mode.project ?? mode.user,
              attachments: [file],
            })
            return true
          },
        },
        source
      )
    }
    return {
      dispose: () => lifetime.abort(),
      items: [
        provide(stepConversionService, {
          convert,
          attachHome(run) {
            home.value = run
            return () => {
              if (home.peek() === run) home.value = undefined
            }
          },
        }),
        contribute(commandsFacet, () => {
          const session = projects.current.value?.currentSession.value
          const action =
            home.value ?? (session ? () => run(session) : undefined)
          if (action)
            return { ...stepCommand, operation: deferOperation(action) }
        }),
        contribute(projectMenuItemsFacet, () => ({
          id: 'project.convert',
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
        })),
        contribute(projectExplorerRowContextMenuItemsFacet, () => {
          const session = projects.current.value?.currentSession.value
          return {
            id: 'zookeeper.convert-step',
            label: CONVERT_TO_KCL_LABEL,
            isVisible: ({ row, project }) =>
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
