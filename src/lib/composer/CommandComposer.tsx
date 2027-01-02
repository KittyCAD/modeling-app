import { keywords } from '@src/lib/composer/keywords'
import { Effect } from 'effect'
import { CommandForm } from '@src/lib/composer/CommandForm'
import { formContext } from '@src/lib/composer/resolveForm'
import { isModelingDialogCommand } from '@src/lib/commandUtils'
import { useSignals } from '@preact/signals-react/runtime'
import { useApp } from '@src/lib/boot'
import type { Command } from '@src/lib/commandTypes'
import { Composer, type Props } from '@src/lib/composer/Composer'
import { draftSteps } from '@src/lib/composer/retrieval'
import { commandBehavior, disabled } from '@src/lib/composer/registry/commands'
import {
  composerAttachmentsFacet,
  inlineComposerService,
  composerInputsFacet,
  composerControlsFacet,
  composerBehaviorsFacet,
} from '@src/lib/composer/registry/contract'
import { useSuggestions } from '@src/lib/composer/useSuggestions'
import { semanticSearchService } from '@src/lib/semanticSearch/registry/contract'
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  useRef,
  useLayoutEffect,
} from 'react'

const noRenderers = [] as const
export function CommandComposer({
  options,
  inline = false,
  ...props
}: { options: Command[]; inline?: boolean } & Partial<
  Omit<Props, 'behaviors'>
>) {
  useSignals()
  const { commands, registry, settings } = useApp()
  const dictation = settings?.current?.value.composer?.onDeviceDictation
  const catalog = useRef<readonly Command[]>(options)
  useLayoutEffect(() => {
    catalog.current = options
    return () => {
      catalog.current = []
    }
  }, [options])
  const [executing, setExecuting] = useState(false)
  const [draft, setDraft] = useState(props.initialText ?? '')
  const search = registry?.optional(semanticSearchService) ?? keywords
  const chat = props.surface === 'conversation'
  const query = props.draftText ?? draft
  const showCommands = !chat || query.startsWith('/')
  const suggestions = useSuggestions(
    commands && showCommands ? search : undefined,
    chat ? query.slice(1) : query,
    options
  )
  const renderers = registry?.observe(composerInputsFacet).value ?? noRenderers
  const [form, setForm] = useState<{
    initial: ReturnType<typeof formContext>
    source?: Command
  }>()
  const close = useCallback(() => {
    setForm(undefined)
    if (!inline) commands.send({ type: 'Close' })
  }, [commands, inline])
  const supported = useCallback(
    (command: Command) =>
      command.args &&
      !isModelingDialogCommand(command) &&
      Object.values(command.args).every(
        (arg) =>
          arg.hidden === true ||
          renderers.some((r) => r.id === (arg.renderer ?? arg.inputType))
      ),
    [renderers]
  )
  const valid =
    form?.initial.selectedCommand &&
    supported(form.initial.selectedCommand) &&
    (!form.source || (options.includes(form.source) && !disabled(form.source)))
  useLayoutEffect(() => {
    if (inline && valid)
      return registry?.optional(inlineComposerService)?.registerForm()
  }, [inline, valid, registry])
  useEffect(() => {
    if (form && !valid) close()
  }, [form, valid, close])
  const choose = useCallback(
    (command: Command, argDefaultValues?: Record<string, unknown>) => {
      const source = options.includes(command) ? command : undefined
      if (command.prepare) {
        const captured = command.prepare()
        if (!captured) return
        command = { ...captured, prepare: undefined }
      }
      if (supported(command)) {
        setForm({
          source,
          initial: formContext(
            commands.actor.getSnapshot().context,
            command,
            argDefaultValues
          ),
        })
        return 'form' as const
      }
      if (inline) {
        // The command bar closes at submission, before async work finishes.
        const selected = command
        command = {
          ...selected,
          operation: {
            ...selected.operation,
            prepare: (input) =>
              Effect.map(selected.operation.prepare(input), (action) =>
                Effect.acquireUseRelease(
                  Effect.sync(() => setExecuting(true)),
                  () => action,
                  () => Effect.sync(() => setExecuting(false))
                )
              ),
          },
        }
        commands.send({ type: 'Open' })
      }
      commands.send({
        type: 'Select command',
        data: argDefaultValues ? { command, argDefaultValues } : { command },
      })
    },
    [commands, inline, supported, options]
  )
  const registered = registry?.observe(composerAttachmentsFacet).value
  const acceptsFiles = !props.onSubmit || !!props.fileDraft
  const sources = useMemo(
    () =>
      acceptsFiles
        ? [...(registered ?? []), ...(props.attachmentSources ?? [])]
        : [],
    [acceptsFiles, registered, props.attachmentSources]
  )
  const behavior = useMemo(
    () =>
      showCommands
        ? commandBehavior(
            options,
            choose,
            () => suggestions ?? [],
            sources.flatMap((s) => (s.command ? [s.command] : []))
          )
        : undefined,
    [choose, options, suggestions, sources, showCommands]
  )
  const contributed =
    registry
      ?.observe(composerBehaviorsFacet)
      .value.filter((b) => !b.surface || b.surface === props.surface) ?? []
  // Contributed menus take precedence. A slash query
  // must never be sent as a chat message when no command is selected.
  const behaviors = !behavior
    ? contributed
    : chat
      ? [...contributed, { id: behavior.id, menu: behavior.actions }]
      : [behavior, ...contributed]
  return (
    <Composer
      mode={
        form && valid
          ? (clear, collapse) => (
              <CommandForm
                initial={form.initial}
                renderers={renderers}
                onCancel={() => collapse(() => setForm(undefined))}
                onClose={() => {
                  clear()
                  close()
                }}
              />
            )
          : undefined
      }
      surface={inline ? 'inline' : 'palette'}
      label="Composer"
      dictation={
        dictation && {
          onDevice: dictation.currentSignal.value,
          rememberOnDevice: () =>
            settings.send({
              type: 'set.composer.onDeviceDictation',
              data: { level: 'user', value: true },
            }),
        }
      }
      placeholder="Search or ask"
      search={search}
      commands={
        showCommands
          ? {
              options,
              currentOptions: () => catalog.current,
              steps: draftSteps(suggestions ?? [], options, disabled),
              disabled,
              choose,
            }
          : undefined
      }
      behaviors={behaviors}
      testId={inline ? undefined : 'cmd-bar-search'}
      onClose={inline ? undefined : () => commands.send({ type: 'Close' })}
      {...props}
      disabled={props.disabled || executing}
      controls={[
        ...(registry?.observe(composerControlsFacet).value ?? []),
        ...(props.controls ?? []),
      ]}
      attachmentSources={sources}
      onDraftChange={(text) => {
        setDraft(text)
        props.onDraftChange?.(text)
      }}
    />
  )
}
