import { computed, signal } from '@preact/signals-core'
import type { Command } from '@src/lib/commandTypes'
import {
  editorReadOnlyPoliciesFacet,
  editorsService,
} from '@src/lib/editors/registry/contract'
import { getContainedRelativePath } from '@src/lib/fileSystem/pathContainment'
import { switchProjectBranch } from '@src/lib/git/switchProjectBranch'
import {
  type OpenProjectSession,
  projectSessionService,
} from '@src/lib/projectSession/next/contract'
import { projectMount } from '@src/lib/projectSession/next/types'
import { editorSaveService } from '@src/lib/save/registry/contract'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { projectCommandsHidden } from '@src/lib/workspaces/registry/projectCommands'
import {
  commandsFacet,
  commandSystemService,
  GLOBAL_COMMAND_SCOPES,
} from '@src/registry/contracts/commands'
import { fileOperationsService } from '@src/registry/contracts/fileOperations'
import { observeService } from '@src/registry/inputs'
import { contribute, factory } from 'plankton'

const switchBranch = {
  name: 'Switch branch',
  groupId: 'git',
  scopes: GLOBAL_COMMAND_SCOPES,
  needsReview: false,
}

export const gitBranches = factory({
  dependencies: {
    projects: observeService(projectSessionService),
    editors: observeService(editorsService),
    saving: observeService(editorSaveService),
    files: observeService(fileOperationsService),
    commands: observeService(commandSystemService),
    tabs: observeService(workspaceTabsService),
    projectCommandsHidden,
  },
  create(inputs) {
    const electron = globalThis.window?.electron
    const git = electron?.gitVersions
    if (!git) return {}
    const switching = signal<OpenProjectSession | undefined>(undefined)
    const revision = signal(0)
    let disposed = false

    const workingCopy = computed(() => {
      const session = inputs.projects.current.value?.currentSession.value
      const project = session?.project.value
      if (
        project &&
        !project.storage &&
        !project.version &&
        project.metadata.readWriteAccess &&
        !inputs.projectCommandsHidden.value
      )
        return session
    })
    const active = computed(() => {
      const session = workingCopy.value
      const palette = inputs.commands.current.value
      if (!session || !palette) return
      const path = session.project.peek().contents.path
      const current = () =>
        !disposed &&
        !session.signal.aborted &&
        workingCopy.peek() === session &&
        inputs.commands.current.peek() === palette
      const select = (command: Command) => {
        palette.send({ type: 'Open' })
        palette.send({ type: 'Select command', data: { command } })
      }

      const checkout = async (root: string, name: string) => {
        if (!current() || switching.peek()) return
        const sibling = inputs.tabs
          .required()
          .items.peek()
          .some((tab) => {
            if (tab.scope === 'global' || tab.opening === session) return false
            const other = tab.opening.project.peek()
            return (
              projectMount(other).watchLocalDirectory &&
              getContainedRelativePath(
                electron.path,
                root,
                other.contents.path
              ) !== undefined
            )
          })
        if (sibling)
          return new Error(
            'Close other projects in this repository before switching branches.'
          )
        switching.value = session
        try {
          return await switchProjectBranch(session, {
            projects: inputs.projects.required(),
            editors: inputs.editors.required(),
            saving: inputs.saving.required(),
            files: inputs.files.required(),
            checkout: async () => {
              if (!current()) return new Error('The active project changed.')
              await git.switchBranch(path, root, name)
              revision.value++
            },
            unlock: () => {
              switching.value = undefined
            },
          })
        } finally {
          switching.value = undefined
        }
      }

      const open = async () => {
        if (!current() || switching.peek()) return
        try {
          const { names, current: branch, root } = await git.branches(path)
          if (!current() || !palette.actor.getSnapshot().matches('Closed'))
            return
          if (!names.length) return new Error('No local branches found.')
          select({
            ...switchBranch,
            args: {
              branch: {
                inputType: 'options',
                required: true,
                options: names.map((name) => ({
                  name,
                  value: name,
                  isCurrent: name === branch,
                })),
              },
            },
            onSubmit: (data) => {
              const name = data?.branch
              if (
                typeof name === 'string' &&
                name !== branch &&
                names.includes(name)
              )
                return checkout(root, name)
            },
          })
        } catch (error) {
          return error instanceof Error
            ? error
            : new Error('Unable to list Git branches.')
        }
      }
      const command = { ...switchBranch, onSubmit: open }
      return { path, command, launch: () => select(command) }
    })
    return {
      exports: (path: string) => {
        const project = active.value
        if (project?.path === path)
          return { owner: String(revision.value), switchBranch: project.launch }
      },
      items: [
        contribute(commandsFacet, () => active.value?.command),
        contribute(editorReadOnlyPoliciesFacet, () => ({
          id: 'git.switching',
          matches: '*' as const,
          readOnly: (opening) => !!opening && switching.value === opening,
        })),
      ],
      dispose() {
        disposed = true
      },
    }
  },
})
