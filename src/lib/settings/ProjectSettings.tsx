import { useSignals } from '@preact/signals-react/runtime'
import { useApp } from '@src/lib/boot'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import { SettingsView } from '@src/routes/Settings'

/** The new shell shares user settings without borrowing the legacy project's settings or connection. */
export function ProjectSettings() {
  useSignals()
  const session = useApp().registry.optional(projectSessionService)
    ?.currentSession.value
  if (!session || session.signal.aborted) return null
  // TODO(#15355): supply project settings from a session-owned adapter before
  // exposing that scope here; the legacy settings actor must not edit this project.
  return <SettingsView projectPath={undefined} />
}
