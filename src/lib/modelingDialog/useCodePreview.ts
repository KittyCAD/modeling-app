import type { EditorView } from '@codemirror/view'
import { useEffect, useRef, useState } from 'react'
import { resolveArguments } from '@src/components/ModelingDialog/arguments'
import type { KclManager } from '@src/lang/KclManager'
import {
  runModelingCodemod,
  type ModelingCodemod,
} from '@src/lang/modifyAst/modelingCodemod'
import { recast } from '@src/lang/wasm'
import { modelingCommandCodemods } from '@src/lib/commandBarConfigs/modelingCommandCodemods'
import { codePreviewFor } from '@src/lib/editors/codePreview'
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
  openEditor?: () => EditorView | Error
}) {
  const [view, setView] = useState<EditorView>()
  const owner = useRef({}).current
  const preview = view ? codePreviewFor(view) : undefined
  const isOpen = preview?.value?.owner === owner
  const command = context.selectedCommand
  const { argumentsToSubmit } = context
  const codemod =
    command && Object.hasOwn(modelingCommandCodemods, command.name)
      ? (modelingCommandCodemods[
          command.name as keyof typeof modelingCommandCodemods
        ] as ModelingCodemod<Record<string, unknown>>)
      : undefined
  const path = model.path
  const code = model.codeSignal.value
  const ast = model.astSignal.value
  const stale = model.hasEditsSinceLastExecutionSignal.value

  useEffect(() => {
    return () => {
      if (preview?.peek()?.owner === owner) preview.value = undefined
    }
  }, [preview, owner, path, command])

  useEffect(() => {
    if (
      !isOpen ||
      !preview ||
      preview.peek()?.owner !== owner ||
      !codemod ||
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

    let cancelled = false
    const isCurrent = () =>
      !cancelled &&
      preview.peek()?.owner === owner &&
      model.path === path &&
      model.code === code &&
      model.astSignal.peek() === ast &&
      commands.getSnapshot().context.selectedCommand === command

    const generate = async () => {
      if (!isCurrent()) return
      const wasmInstance = await model.wasmInstancePromise
      if (!isCurrent()) return
      const resolved = await resolveArguments(
        { selectedCommand: command, argumentsToSubmit },
        draft,
        model.rustContext,
        ast,
        model.artifactGraph
      )
      if (!isCurrent()) return
      if (isErr(resolved)) return resolved
      const result = await runModelingCodemod({
        codemod,
        commandArgs: resolved,
        kclManager: model,
        wasmInstance,
        sourceSnapshot: { ast, code },
      })
      if (!isCurrent()) return
      if (isErr(result)) return result
      const afterText = recast(result.modifiedAst, wasmInstance)
      if (isErr(afterText)) return afterText
      preview.value = { ...base, status: 'ready', beforeText: code, afterText }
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
      cancelled = true
      clearTimeout(timer)
    }
  }, [
    argumentsToSubmit,
    ast,
    code,
    codemod,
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

  return {
    available: Boolean(openEditor && codemod),
    isOpen,
    toggle: () => {
      if (isOpen && preview) {
        preview.value = undefined
      } else if (codemod && openEditor) {
        const next = openEditor()
        if (isErr(next)) {
          trap(next)
          return
        }
        codePreviewFor(next).value = { owner, theme, status: 'loading' }
        setView(next)
      }
    },
  }
}
