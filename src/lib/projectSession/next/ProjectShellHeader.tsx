import { useSignals } from '@preact/signals-react/runtime'
import { AppHeaderView } from '@src/lib/appHeader/AppHeaderView'
import { useApp } from '@src/lib/boot'
import { APP_NAME } from '@src/lib/constants'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import { projectSessionMenuService } from '@src/lib/projectSession/next/projectMenu'

/** Supply the header actions for the project session rendered by this shell. */
export function ProjectShellHeader({
  session,
}: {
  session?: OpenProjectSession
}) {
  useSignals()
  const { registry } = useApp()
  const ProjectMenu = registry.optional(projectSessionMenuService)?.Component
  return (
    <AppHeaderView
      startItems={[
        {
          id: 'project.menu',
          content: session ? (
            ProjectMenu && <ProjectMenu session={session} />
          ) : (
            <span className="hidden self-center px-2 text-sm lg:block">
              {APP_NAME}
            </span>
          ),
        },
      ]}
    />
  )
}
