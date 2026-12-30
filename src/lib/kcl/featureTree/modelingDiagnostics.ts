import { toUtf8 } from '@src/lang/errors'
import { ROOT_MODULE_ID } from '@src/lang/wasm'
import { buildOperationTree } from '@src/lib/kcl/featureTree/featureTreeOperationTree'
import type { ModelingFeatureTreeExecution } from '@src/lib/kcl/featureTree/modelingExecution'
import type { ModelingSourceLocation } from '@src/lib/kcl/modeling/revealSource'
import { reportRejection } from '@src/lib/trap'

export function featureTreeParseNotice(
  execution: ModelingFeatureTreeExecution,
  reveal: ((location: ModelingSourceLocation) => Promise<void>) | undefined
) {
  const state = execution.value
  const failure = state.parseFailure
  if (!failure) return
  const diagnostic = failure.error.diagnostics.find(
    ({ severity }) => severity === 'error'
  )
  const bytes = failure.sources.files.get(failure.sources.src)
  const source = bytes && new TextDecoder().decode(bytes)
  const hasReference =
    buildOperationTree(state.operations, ROOT_MODULE_ID, state.program).length >
    0
  const message = failure.error.message
  if (source === undefined || !diagnostic || !reveal)
    return { hasReference, message }

  const isCurrent = () => {
    const current = execution.value.parseFailure
    return (
      current?.error === failure.error && current.sources === failure.sources
    )
  }
  const range = toUtf8([diagnostic.from, diagnostic.to, ROOT_MODULE_ID], source)
  const showError = () => {
    reveal({ range, source, isCurrent }).catch(reportRejection)
  }
  const action = diagnostic.actions?.[0]
  const quickFix = action &&
    !state.documentReadOnly && {
      name: action.name,
      run: () => {
        reveal({
          range,
          source,
          isCurrent,
          apply: (view) => action.apply(view, diagnostic.from, diagnostic.to),
        }).catch(reportRejection)
      },
    }
  return { hasReference, message, showError, quickFix: quickFix || undefined }
}
