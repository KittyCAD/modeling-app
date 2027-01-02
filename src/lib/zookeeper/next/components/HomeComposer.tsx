import { attachments } from '@src/lib/zookeeper/attachments'
import { useState } from 'react'
import { useSignals } from '@preact/signals-react/runtime'
import { useApp } from '@src/lib/boot'
import { newProjectService } from '@src/lib/homeProjects/registry/contract'
import { chatService } from '@src/lib/zookeeper/next/registry/contract'
import { Prompt } from '@src/lib/zookeeper/components/Prompt'
import {
  homeDestination,
  type Choice,
} from '@src/lib/zookeeper/next/components/HomeProjectPicker'
import { startChat } from '@src/lib/zookeeper/startChat'

export function HomeComposer() {
  useSignals()
  const { registry } = useApp()
  const service = registry.optional(chatService)?.value
  const [selection, setSelection] = useState<{
    owner: typeof service
    choice?: Choice
  }>()
  const choice = selection?.owner === service ? selection?.choice : undefined
  const choose = (value?: Choice) =>
    setSelection({ owner: service, choice: value })
  const draft = service?.drafts.ready.value
    ? service.drafts.get('home')
    : undefined
  const text = draft?.value
  return (
    <div className="grid h-full place-items-center overflow-auto p-4">
      <div className="w-full max-w-xl">
        <h2 className="text-2xl text-center font-semibold mb-4">
          What would you like to design?
        </h2>
        {service && draft ? (
          <Prompt
            draft={draft}
            destination={homeDestination(choice, choose)}
            send={async (prompt, files) => {
              const picked = attachments(draft)
              const original = picked.peek()
              const submitted = await startChat(
                service,
                () => registry.optional(chatService)?.peek() === service,
                text?.trim() || prompt,
                files?.files,
                registry.optional(newProjectService)?.destination(),
                choice?.project,
                prompt
              )
              if (submitted) {
                if (
                  registry.optional(chatService)?.peek() === service &&
                  draft.peek() === text
                ) {
                  draft.value = ''
                  if (picked.peek() === original) picked.value = []
                }
                choose(undefined)
              }
              return submitted
            }}
          />
        ) : service ? (
          'Loading drafts…'
        ) : (
          'Sign in to use Zookeeper'
        )}
        {service?.drafts.problem.value && (
          <p role="alert">{service.drafts.problem.value}</p>
        )}
      </div>
    </div>
  )
}
