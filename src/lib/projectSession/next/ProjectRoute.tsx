import { ArrangeBarProvider } from '@src/lib/workspaces/ArrangeBarTarget'
import { useQueryParamEffects } from '@src/hooks/useQueryParamEffects'
import { useSignals } from '@preact/signals-react/runtime'
import { AppHeader } from '@src/lib/appHeader/AppHeader'
import { Spinner } from '@src/components/Spinner'
import type { ProjectShellInputs } from '@src/lib/projectSession/next/shellInputs'
import { ProjectView } from '@src/lib/projectSession/next/ProjectView'

/** Connect the route to its selected project session. */
export function ProjectRoute({ inputs }: { inputs: ProjectShellInputs }) {
  useSignals()
  useQueryParamEffects()
  const session = inputs.session.value
  if (session)
    return (
      <ArrangeBarProvider>
        <ProjectView inputs={inputs} session={session} />
      </ArrangeBarProvider>
    )

  // Home's loader closes the session before the router commits its destination.
  // Keep chrome visible during that gap without rendering disposed project views.
  return (
    <div className="flex h-screen flex-col bg-default text-default">
      <AppHeader items={inputs.header} appearance="project-shell" />
      <div
        role="status"
        className="flex flex-1 items-center justify-center gap-2"
      >
        <Spinner aria-hidden="true" className="h-5 w-5" />
        <span>Loading Design Studio...</span>
      </div>
    </div>
  )
}
