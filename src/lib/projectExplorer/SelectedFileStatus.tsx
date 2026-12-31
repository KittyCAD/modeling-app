import { Popover } from '@headlessui/react'
import { getActionButtonClasses } from '@src/components/actionButtonStyles'
import { CustomIcon } from '@src/components/CustomIcon'
import { posix } from '@chainner/node-path'
import { lazy, Suspense, useLayoutEffect, useRef } from 'react'
import toast from 'react-hot-toast'
import { visibleTree } from '@src/lib/projectExplorer/areaAutomation'
import {
  openAndRevealArea,
  type AvailableArea,
} from '@src/lib/workspaces/automation'
import type { ProjectFileInputs } from '@src/lib/projectSession/next/ProjectFilesPane'
import type { Arrangement } from '@src/lib/workspaces/layout'
import { ScopeIcon } from '@src/lib/workspaces/ScopeIcon'
import type { WorkspaceTab } from '@src/lib/workspaces/tabs'

const ProjectFilePicker = lazy(
  () => import('@src/lib/projectExplorer/ProjectFilePicker')
)

export function SelectedFileStatus({
  tab,
  inputs,
  project,
  file,
  arrangement,
  filesArea,
}: {
  tab: WorkspaceTab
  inputs?: ProjectFileInputs
  project: string
  file: string
  arrangement: Arrangement
  filesArea: AvailableArea
}) {
  const trigger = useRef<HTMLButtonElement>(null)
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
      <Popover as="span" className="inline-flex shrink-0">
        <Popover.Button
          ref={trigger}
          className={getActionButtonClasses({
            variant: 'ghost',
            size: 'sm',
            className:
              'group !text-[13px] !font-semibold !text-default aria-expanded:bg-3',
          })}
          title={file}
          aria-label={`Switch file, ${name}`}
          aria-haspopup="dialog"
        >
          <ScopeIcon tab={tab} wasm={inputs?.wasm} />
          <span className="max-w-[min(22vw,16rem)] truncate">{name}</span>
          <CustomIcon
            name="caretDown"
            aria-hidden
            className="text-2 group-aria-expanded:rotate-180 app-motion:transition-transform"
          />
        </Popover.Button>
        <Popover.Panel>
          {({ close }) => (
            <Suspense fallback={null}>
              <ProjectFilePicker
                trigger={trigger}
                inputs={inputs}
                file={file}
                close={close}
                reveal={reveal}
              />
            </Suspense>
          )}
        </Popover.Panel>
      </Popover>
    </span>
  )
}
