import { ActionButton } from '@src/components/ActionButton'
import { CustomIcon } from '@src/components/CustomIcon'
import { posix } from '@chainner/node-path'
import { useLayoutEffect, useRef } from 'react'
import toast from 'react-hot-toast'
import { visibleTree } from '@src/lib/projectExplorer/areaAutomation'
import {
  openAndRevealArea,
  type AvailableArea,
} from '@src/lib/workspaces/automation'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import type { Arrangement } from '@src/lib/workspaces/layout'
import { ScopeIcon } from '@src/lib/workspaces/ScopeIcon'
import type { WorkspaceTab } from '@src/lib/workspaces/tabs'

export function SelectedFileStatus({
  tab,
  wasm,
  project,
  file,
  arrangement,
  filesArea,
}: {
  tab: WorkspaceTab
  wasm: Promise<ModuleType> | undefined
  project: string
  file: string
  arrangement: Arrangement
  filesArea: AvailableArea
}) {
  const frame = useRef(0)
  useLayoutEffect(
    () => () => cancelAnimationFrame(frame.current),
    [arrangement, tab, file]
  )

  function reveal() {
    cancelAnimationFrame(frame.current)
    const placement = openAndRevealArea(arrangement, filesArea)
    if (placement instanceof Error) {
      toast.error(placement.message)
      return
    }
    // A collapsed Area may need to reattach its portal or mount the lazy tree.
    const deadline = performance.now() + 3000
    const select = () => {
      const tree = visibleTree(placement)
      if (tree) {
        const error = tree.reveal(file)
        if (error) toast.error(error.message)
      } else if (performance.now() < deadline) {
        frame.current = requestAnimationFrame(select)
      } else toast.error('Project Files is not ready.')
    }
    select()
  }

  const name = posix.basename(file)
  return (
    <span className="inline-flex min-w-0 items-center pl-2 text-[13px] text-2">
      <CustomIcon
        name="folder"
        aria-hidden
        className="hidden size-4 shrink-0 sm:block"
      />
      <span
        className="max-w-[min(13vw,14rem)] truncate font-medium sm:ml-2"
        title={project}
      >
        {project}
      </span>
      <CustomIcon
        name="caretDown"
        aria-hidden
        className="ml-1 size-4 shrink-0 -rotate-90"
      />
      <ActionButton
        Element="button"
        variant="ghost"
        size="sm"
        type="button"
        className="shrink-0 !text-[13px] !font-semibold !text-default sm:!gap-2"
        title={file}
        aria-label={`Reveal ${name} in Project Files`}
        onClick={reveal}
      >
        <ScopeIcon tab={tab} wasm={wasm} />
        <span className="max-w-[min(22vw,16rem)] truncate">{name}</span>
      </ActionButton>
    </span>
  )
}
