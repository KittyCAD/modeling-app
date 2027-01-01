import { useEffect, useRef } from 'react'
import { useApp } from '@src/lib/boot'
import { routerService } from '@src/lib/navigation/registry/contract'
import { posix } from '@chainner/node-path'
import toast from 'react-hot-toast'
import { stepConversionService } from '@src/lib/zookeeper/registry/contract'
import { useNewProjectChat } from '@src/lib/zookeeper/components/useNewProjectChat'
import { homeComposerPrompts } from '@src/lib/zookeeper/registry/composer'

export function useHomeStepConversion() {
  const { registry, settings } = useApp()
  const router = registry.required(routerService)
  const { start: startProject } = useNewProjectChat({ onError: toast.error })
  const conversion = registry.optional(stepConversionService)
  const convertStep = () => {
    const from = router.selection.peek()
    conversion?.convert({
      isCurrent: () => router.selection.peek() === from,
      start(text, file) {
        const mode =
          registry.optional(homeComposerPrompts)?.reasoning.peek() ??
          settings.current.peek().app.zookeeperMode.user
        return startProject(text, mode, [file], posix.parse(file.name).name)
      },
    })
  }
  const latest = useRef(convertStep)
  latest.current = convertStep
  useEffect(() => conversion?.attachHome(() => latest.current()), [conversion])
  return convertStep
}
