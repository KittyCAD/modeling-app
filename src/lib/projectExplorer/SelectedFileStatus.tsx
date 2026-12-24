import { ActionButton } from '@src/components/ActionButton'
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
  file,
  arrangement,
  filesArea,
}: {
  tab: WorkspaceTab
  wasm: Promise<ModuleType> | undefined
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

  return (
    <ActionButton
      Element="button"
      variant="ghost"
      size="sm"
      type="button"
      className="self-center !gap-2 !text-[13px] !font-semibold !text-default"
      title={file}
      aria-label={`Reveal ${posix.basename(file)} in Project Files`}
      onClick={reveal}
    >
      <ScopeIcon tab={tab} wasm={wasm} />
      <span className="max-w-[min(27vw,18rem)] truncate">
        {posix.basename(file)}
      </span>
    </ActionButton>
  )
}
