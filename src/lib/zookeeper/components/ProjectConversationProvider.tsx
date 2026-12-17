import { computed, type ReadonlySignal } from '@preact/signals-core'
import { useSignal } from '@preact/signals-react'
import { discardDictation } from '@src/lib/zookeeper/components/ComposerDictation'
import { useSignals } from '@preact/signals-react/runtime'
import {
  useLayoutEffect,
  lazy,
  Suspense,
  useMemo,
  useRef,
  type ReactNode,
} from 'react'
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
  inputs: Omit<ProjectShellInputs, 'session'>
  active: ReadonlySignal<EditorAreaGroup | undefined>
  tabId?: string
  children: ReactNode
}) {
  useSignals()
  const controller = useSignal<ZookeeperSessionController>()
  const composerOrigin = useRef<number>(undefined)
  const conversation = controller.value?.currentConversationId.value
  useLayoutEffect(() => () => discardDictation(), [opening, conversation])
  const chat = useMemo(
    () => ({
      opening,
      auth: inputs.auth,
      settings: inputs.settings,
      editableCopy: inputs.editableCopy,
      controller,
      composerOrigin,
      editor: computed(() => active.value?.editor),
      model: computed(() => {
        const view = active.value
        return (
          view &&
          inputs.modelingContexts.value?.value.get(view)?.zookeeperModel?.value
        )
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
