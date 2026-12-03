import { LayoutPanelHeader } from '@src/components/layout/Panel'
import { defineEditorView } from '@src/lib/editors/views'
import { ExecutionLogs } from '@src/lib/kcl/logs/ExecutionLogs'
import { createExecutionLogs } from '@src/lib/kcl/logs/model'
import type { ResolvedTheme } from '@src/lib/theme'

export function createLogsView(readTheme: () => ResolvedTheme) {
  const logs = createExecutionLogs()
  const view = defineEditorView(({ editor }) => logs.messages(editor))({
    id: 'kcl.logs',
    label: 'Logs',
    matches: ({ languageId }) => languageId === 'kcl',
    priority: -120,
    Component: ({ context }) => (
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <LayoutPanelHeader id="kcl-logs" icon="logs" title="Logs" />
        <div className="relative min-h-0 flex-1">
          <ExecutionLogs messages={context} readTheme={readTheme} />
        </div>
      </div>
    ),
  })
  return { view, track: logs.track }
}
