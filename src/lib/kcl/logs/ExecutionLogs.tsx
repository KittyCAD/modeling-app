import ReactJsonView from '@microlink/react-json-view'
import type { ReadonlySignal } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import type { ResolvedTheme } from '@src/lib/theme'

export function ExecutionLogs({
  messages,
  readTheme,
}: {
  messages: ReadonlySignal<string[]>
  readTheme: () => ResolvedTheme
}) {
  useSignals()
  return (
    <div className="overflow-hidden">
      <div className="absolute inset-0 p-2 flex flex-col overflow-auto">
        <ReactJsonView
          src={messages.value}
          collapsed={1}
          collapseStringsAfterLength={60}
          enableClipboard={false}
          displayArrayKey={false}
          displayDataTypes={false}
          displayObjectSize={true}
          indentWidth={2}
          quotesOnKeys={false}
          name={false}
          theme={readTheme() === 'light' ? 'rjv-default' : 'monokai'}
        />
      </div>
    </div>
  )
}
