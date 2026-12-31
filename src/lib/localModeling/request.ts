import type { ModelingDocument } from '@src/lib/kcl/modeling/document'
import type {
  LocalModelingApplication,
  LocalModelingContextChange,
} from '@src/lib/localModeling/apply'
import type { LocalModelingModel } from '@src/lib/localModeling/model'
import type { Selections } from '@src/machines/modelingSharedTypes'

type RequestContext = {
  getCurrentCode: () => string
  getCurrentFilePath: () => string
  getSelection: () => Selections | null
  getCurrentModelingDocument?: () => ModelingDocument | undefined
  getCurrentEditorIdentity?: () => unknown
  getCurrentAccountId?: () => string | undefined
  activateCurrentModelingCommands?: () => void
}

type RequestResult =
  | LocalModelingApplication
  | { status: 'unsupported'; reason: string }

function selectionKey(selection: Selections | null): string {
  return JSON.stringify({
    graph: (selection?.graphSelections ?? []).map((item) => ({
      target:
        item.engineEntityId ??
        item.entityRef ??
        item.artifact?.id ??
        item.codeRef?.range,
      patternIndex: item.patternIndex,
    })),
    other: selection?.otherSelections ?? [],
  })
}

export async function runLocalModelingRequest(
  localModel: LocalModelingModel,
  input: string,
  context: RequestContext,
  signal: AbortSignal
): Promise<RequestResult> {
  const fileAtRequest = context.getCurrentFilePath()
  if (!fileAtRequest) {
    return {
      status: 'unavailable',
      reason: 'Open an editable model before using Mini.',
    }
  }

  const codeAtRequest = context.getCurrentCode()
  const selection = context.getSelection()
  const selectionAtRequest = selectionKey(selection)
  const documentAtRequest = context.getCurrentModelingDocument?.()
  const editorAtRequest = context.getCurrentEditorIdentity?.()
  const accountAtRequest = context.getCurrentAccountId?.()
  const parameterNames = documentAtRequest?.getNumericParameterNames?.() ?? []
  const getContextChange = (): LocalModelingContextChange => {
    if (
      context.getCurrentAccountId &&
      context.getCurrentAccountId() !== accountAtRequest
    ) {
      return 'account'
    }
    if (
      documentAtRequest?.signal.aborted ||
      context.getCurrentModelingDocument?.()?.signal !==
        documentAtRequest?.signal
    )
      return 'file'
    if (
      context.getCurrentEditorIdentity &&
      context.getCurrentEditorIdentity() !== editorAtRequest
    )
      return 'file'
    if (context.getCurrentFilePath() !== fileAtRequest) return 'file'
    if (context.getCurrentCode() !== codeAtRequest) return 'code'
    if (selectionKey(context.getSelection()) !== selectionAtRequest)
      return 'selection'
    return undefined
  }

  signal.throwIfAborted()
  const { suggestLocalModelingCommand } = await import(
    '@src/lib/localModeling/command'
  )
  const proposal = await suggestLocalModelingCommand(
    localModel,
    input,
    signal,
    parameterNames
  )
  signal.throwIfAborted()
  if (proposal.status !== 'suggested') return proposal
  if (!getContextChange()) context.activateCurrentModelingCommands?.()

  const { applyLocalModelingSuggestion } = await import(
    '@src/lib/localModeling/apply'
  )
  signal.throwIfAborted()
  return applyLocalModelingSuggestion(
    proposal.suggestion,
    selection ?? { graphSelections: [], otherSelections: [] },
    signal,
    getContextChange,
    context.getCurrentModelingDocument
  )
}
