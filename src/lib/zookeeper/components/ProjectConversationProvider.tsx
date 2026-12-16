import { effect, computed, type ReadonlySignal } from '@preact/signals-core'
import { useSignal } from '@preact/signals-react'
import { useEffect, lazy, Suspense, useMemo, type ReactNode } from 'react'
import type { EditorAreaGroup } from '@src/lib/editors/registry/contract'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import type { ProjectShellInputs } from '@src/lib/projectSession/next/shellInputs'
import { ProjectComposerLauncher } from '@src/lib/zookeeper/components/ProjectComposerLauncher'
import { ProjectZookeeperContext } from '@src/lib/zookeeper/components/ProjectZookeeperContext'
import type { ZookeeperSessionController } from '@src/lib/zookeeper/registry/controller'

const Connection = lazy(() =>
  import('@src/lib/zookeeper/components/ProjectZookeeper').then(
    ({ ProjectZookeeperConnection }) => ({
      default: ProjectZookeeperConnection,
    })
  )
)

export function ProjectConversationProvider({
  opening,
  inputs,
  active,
  tabId,
  children,
}: {
  opening: OpenProjectSession
  inputs: ProjectConversationInputs
  active: ReadonlySignal<EditorAreaGroup | undefined>
  tabId?: string
  children: ReactNode
}) {
  const controller = useSignal<ZookeeperSessionController>()
  useEffect(
    () =>
      effect(() => {
        const current = controller.value
        if (current) return inputs.prompts.value?.attach(current)
      }),
    [controller, inputs]
  )
  const chat = useMemo(
    () => ({
      opening,
      auth: inputs.auth,
      settings: inputs.settings,
      editableCopy: inputs.editableCopy,
      controller,
      editor: computed(() => active.value?.editor),
      document: computed(() => {
        const view = active.value
        return view && inputs.documentFor(view)
      }),
    }),
    [opening, inputs, active, controller]
  )
  return (
    <ProjectZookeeperContext.Provider value={chat}>
      <Suspense fallback={null}>
        <Connection
          activeGroup={active}
          opening={opening}
          inputs={inputs}
          output={controller}
        />
      </Suspense>
      <ProjectComposerLauncher
        key={tabId ?? opening.project.peek().contents.path}
      >
        {children}
      </ProjectComposerLauncher>
    </ProjectZookeeperContext.Provider>
  )
}
