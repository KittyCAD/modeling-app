import type { EditorView } from '@codemirror/view'
import { useEffect, useRef, useState } from 'react'
import { resolveArguments } from '@src/components/ModelingDialog/arguments'
import type { KclManager } from '@src/lang/KclManager'
import { dialogSubmissionCommand } from '@src/lib/commandUtils'
import {
  codePreviewFor,
  type OpenCodePreview,
} from '@src/lib/editors/codePreview'
import type { ResolvedTheme } from '@src/lib/theme'
import { isErr, trap } from '@src/lib/trap'
import type {
  CommandBarActorType,
  CommandBarContext,
} from '@src/machines/commandBarMachine'

export function useCodePreview({
  context,
  draft,
  incomplete,
  model,
  commands,
  theme,
  openEditor,
}: {
  context: CommandBarContext
  draft: Record<string, unknown>
  incomplete: boolean
  model: KclManager
  commands: CommandBarActorType
  theme: ResolvedTheme
  openEditor?: OpenCodePreview
}) {
  const [view, setView] = useState<EditorView>()
  const owner = useRef({}).current
  const opening = useRef<AbortController | undefined>(undefined)
  const preview = view ? codePreviewFor(view) : undefined
  const isOpen = preview?.value?.owner === owner
  const command = context.selectedCommand
  const { argumentsToSubmit } = context
  const previewCode = (
    argumentsToSubmit.nodeToEdit
      ? command
      : dialogSubmissionCommand(command, context.commands)
  )?.previewCode
  const path = model.path
  const code = model.codeSignal.value
  const ast = model.astSignal.value
  const stale = model.hasEditsSinceLastExecutionSignal.value

  useEffect(() => {
    return () => {
      opening.current?.abort()
      if (preview?.peek()?.owner === owner) preview.value = undefined
    }
  }, [preview, owner, path, command])

  useEffect(() => {
    if (
      !isOpen ||
      !preview ||
      preview.peek()?.owner !== owner ||
      !previewCode ||
      !command
    )
      return
    const base = { owner, theme }
    if (stale || incomplete) {
      preview.value = {
        ...base,
        status: 'error',
        message: stale
          ? 'Run the current model to preview changes.'
          : 'Complete the arguments to preview changes.',
      }
      return
    }
    preview.value = { ...base, status: 'loading' }

    const request = new AbortController()
    const isCurrent = () =>
      !request.signal.aborted &&
      preview.peek()?.owner === owner &&
      model.path === path &&
      model.code === code &&
      model.astSignal.peek() === ast &&
      commands.getSnapshot().context.selectedCommand === command

    const generate = async () => {
      const resolved = await resolveArguments(
        { selectedCommand: command, argumentsToSubmit },
        draft,
        model.rustContext,
        ast,
        model.artifactGraph
      )
      if (!isCurrent()) return
      if (isErr(resolved)) return resolved
      const result = await previewCode(resolved, request.signal)
      if (!isCurrent()) return
      if (isErr(result)) return result
      preview.value = {
        ...base,
        status: 'ready',
        beforeText: result.before,
        afterText: result.after,
      }
    }

    const publishError = (error: unknown) => {
      if (isCurrent()) {
        preview.value = {
          ...base,
          status: 'error',
          message: isErr(error) ? error.message : 'Preview generation failed.',
        }
      }
    }
    const timer = setTimeout(() => {
      void generate().then((error) => {
        if (error) publishError(error)
      }, publishError)
    }, 200)
    return () => {
      request.abort()
      clearTimeout(timer)
    }
  }, [
    argumentsToSubmit,
    ast,
    code,
    previewCode,
    command,
    commands,
    draft,
    incomplete,
    isOpen,
    model,
    owner,
    path,
    preview,
    stale,
    theme,
  ])

  async function openPreview(open: OpenCodePreview) {
    opening.current?.abort()
    const request = new AbortController()
    opening.current = request
    try {
      const next = await open(request.signal)
      if (
        !next ||
        request.signal.aborted ||
        model.path !== path ||
        commands.getSnapshot().context.selectedCommand !== command
      )
        return
      if (isErr(next)) {
        trap(next)
        return
      }
      codePreviewFor(next).value = { owner, theme, status: 'loading' }
      setView(next)
    } catch (error) {
      if (!request.signal.aborted) trap(error)
    } finally {
      if (opening.current === request) opening.current = undefined
    }
  }

  return {
    available: Boolean(openEditor && previewCode),
    isOpen,
    toggle: () => {
      if (isOpen && preview) {
        preview.value = undefined
      } else if (previewCode && openEditor) {
        void openPreview(openEditor)
      }
    },
  }
}
