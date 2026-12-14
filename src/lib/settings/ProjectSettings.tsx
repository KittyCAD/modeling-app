import { useSignals } from '@preact/signals-react/runtime'
import { useApp } from '@src/lib/boot'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import { SettingsView } from '@src/routes/Settings'

/** The new shell uses its captured settings target without borrowing the legacy project's settings or connection. */
export function ProjectSettings() {
  useSignals()
  const session = useApp().registry.optional(projectSessionService)
    ?.currentSession.value
  if (!session || session.signal.aborted) return null
  return (
    <SettingsView
      projectPath={session.project.value.contents.path}
      projectReadOnly={!session.project.value.metadata.readWriteAccess}
    />
  )
}
