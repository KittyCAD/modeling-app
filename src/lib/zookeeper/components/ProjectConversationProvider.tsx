import type { ProjectConversationInputs } from '@src/lib/zookeeper/registry/projectConversationInputs'
import { effect, computed, type ReadonlySignal } from '@preact/signals-core'
import { useSignal } from '@preact/signals-react'
import { discardDictation } from '@src/lib/zookeeper/components/ComposerDictation'
import { useSignals } from '@preact/signals-react/runtime'
import {
  useLayoutEffect,
  Suspense,
  useMemo,
  useRef,
  type ReactNode,
} from 'react'
import type { EditorAreaGroup } from '@src/lib/editors/registry/contract'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import { ProjectComposerLauncher } from '@src/lib/zookeeper/components/ProjectComposerLauncher'
import { ProjectZookeeperContext } from '@src/lib/zookeeper/components/ProjectZookeeperContext'
import { ProjectChatConnection } from '@src/lib/zookeeper/components/ProjectChat'
import type { ZookeeperSessionController } from '@src/lib/zookeeper/registry/controller'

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
  useSignals()
  const controller = useSignal<ZookeeperSessionController>()
  const composerOrigin = useRef<number>(undefined)
  const conversation = controller.value?.currentConversationId.value
  const follow = controller.value?.follow
  const tracking = follow?.running.value && follow.following.value
  useLayoutEffect(() => () => discardDictation(), [opening, conversation])
  useLayoutEffect(
    () =>
      effect(() => {
        const current = controller.value
        if (current) return inputs.prompts.value?.attach(current, opening)
      }),
    [controller, inputs, opening]
  )
  const chat = useMemo(
    () => ({
      opening,
      auth: inputs.auth,
      settings: inputs.settings,
      editableCopy: inputs.editableCopy,
      controller,
      composerOrigin,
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
        <ProjectChatConnection
          activeGroup={active}
          opening={opening}
          inputs={inputs}
          output={controller}
        />
      </Suspense>
      <ProjectComposerLauncher
        key={tabId ?? opening.project.peek().contents.path}
      >
        <div className="relative flex min-h-0 flex-1 flex-col">
          {children}
          {tracking && (
            <div
              aria-hidden="true"
              data-testid="follow-zookeeper-outline"
              className="pointer-events-none absolute inset-0 z-40 shadow-[inset_0_0_0_3px_theme(colors.ml-green)]"
            />
          )}
        </div>
      </ProjectComposerLauncher>
    </ProjectZookeeperContext.Provider>
  )
}
