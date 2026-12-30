import type { ReadonlySignal } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import { AreaMenu } from '@src/lib/workspaces/AreaMenu'
import { areaNotice } from '@src/lib/workspaces/areaNotice'
import Loading from '@src/components/Loading'
import type { VariableMap } from '@src/lang/wasm'
import {
  CopyVariablesButton,
  VariablesTree,
} from '@src/lib/kcl/variables/VariablesTree'
import type { ResolvedTheme } from '@src/lib/theme'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'

export type VariablesState =
  | { type: 'loading' }
  | { type: 'error'; message: string }
  | { type: 'ready'; variables: VariableMap; wasm: ModuleType }

export function VariablesEditorView({
  state,
  readTheme,
}: {
  state: ReadonlySignal<VariablesState>
  readTheme: () => ResolvedTheme
}) {
  useSignals()
  const result = state.value
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      {result.type === 'ready' && (
        <AreaMenu>
          <CopyVariablesButton variables={result.variables} />
        </AreaMenu>
      )}
      <div className="min-h-0 flex-1">
        {result.type === 'loading' ? (
          <Loading>Evaluating variables...</Loading>
        ) : result.type === 'error' ? (
          <div className="h-full overflow-auto p-2.5">
            <p className={areaNotice.blockingError} role="alert">
              {result.message}
            </p>
          </div>
        ) : (
          <VariablesTree
            variables={result.variables}
            wasm={result.wasm}
            theme={readTheme()}
          />
        )}
      </div>
    </div>
  )
}
