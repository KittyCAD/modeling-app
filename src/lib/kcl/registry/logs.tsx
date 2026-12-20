import { defineEditorArea } from '@src/lib/editors/areas'
import { ExecutionLogs } from '@src/lib/kcl/logs/ExecutionLogs'
import { createExecutionLogs } from '@src/lib/kcl/logs/model'
import type { ResolvedTheme } from '@src/lib/theme'

export function createLogsView(
  readTheme: () => ResolvedTheme,
  enabled?: () => boolean
) {
  const logs = createExecutionLogs()
  const view = defineEditorArea(({ editor }) => logs.messages(editor))({
    id: 'kcl.logs',
    zookeeper: { placement: 'bottom' },
    enabled,
    label: 'Logs',
    mnemonic: 'l',
    icon: 'logs',
    matches: ({ languageId }) => languageId === 'kcl',
    priority: -120,
    Component: ({ context }) => (
      <div className="relative min-h-0 min-w-0 flex-1">
        <ExecutionLogs messages={context} readTheme={readTheme} />
      </div>
    ),
  })
  return { view, track: logs.track }
}
