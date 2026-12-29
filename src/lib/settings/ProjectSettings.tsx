import { useSignals } from '@preact/signals-react/runtime'
import type { ReadonlySignal } from '@preact/signals-core'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import { SettingsView } from '@src/routes/Settings'

/** The new shell uses its captured settings target without borrowing the legacy project's settings or connection. */
export function ProjectSettings({
  currentSession,
}: {
  currentSession: ReadonlySignal<OpenProjectSession | undefined>
}) {
  useSignals()
  const session = currentSession.value
  if (!session || session.signal.aborted) return null
  return (
    <SettingsView
      currentSession={currentSession}
      projectPath={session.project.value.contents.path}
      projectReadOnly={!session.project.value.metadata.readWriteAccess}
    />
  )
}
