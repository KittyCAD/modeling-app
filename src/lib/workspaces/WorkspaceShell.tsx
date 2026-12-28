import { HomeAnnouncements } from '@src/lib/home/HomeAnnouncements'
import type { WorkspaceController } from '@src/lib/workspaces/registry/tabScopes'
import { ArrangeBarProvider } from '@src/lib/workspaces/ArrangeBarTarget'
import { useLayoutEffect, type ReactNode } from 'react'
import { useSignals } from '@preact/signals-react/runtime'
import type { WorkspaceShellInputs } from '@src/lib/workspaces/registry/shellInputs'
import { WorkspaceHeader } from '@src/lib/workspaces/WorkspaceHeader'

/** Both rows and the canvas follow the same tab. A locked Area owns only its local view. */
export function WorkspaceShell({
  inputs,
  controller,
  children,
}: {
  controller: WorkspaceController
  inputs: WorkspaceShellInputs
  children?: ReactNode
}) {
  useSignals()
  useLayoutEffect(() => controller.connect(), [controller])
  const { header, content } = controller.read()
  return (
    <ArrangeBarProvider>
      <div className="relative flex h-screen w-screen flex-col overflow-hidden bg-default text-default">
        <WorkspaceHeader inputs={inputs} state={header} />
        {children}
        <HomeAnnouncements workspaceId={header.selection?.workspace?.id}>
          {content}
        </HomeAnnouncements>
      </div>
    </ArrangeBarProvider>
  )
}
