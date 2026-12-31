import { MarkdownText } from '@src/components/MarkdownText'
import { useMemo, useId, useRef, useState, useEffect } from 'react'
import type { CommandBarContext } from '@src/machines/commandBarMachine'
import type { ArgumentRenderer } from '@src/lib/composer/registry/contract'
import { Effect } from 'effect'
import { commandForm, prepareSubmission } from '@src/lib/composer/resolveForm'
import { noAutofillFormProps } from '@src/lib/autofill'
import composer from './Composer.module.css'
import styles from './CommandForm.module.css'

export function CommandForm({
  initial,
  renderers,
  onClose,
  onCancel = onClose,
}: {
  initial: CommandBarContext
  renderers: readonly ArgumentRenderer[]
  onClose: () => void
  onCancel?: () => void
}) {
  const command = initial.selectedCommand
  const [error, setError] = useState<string>()
  const [review, setReview] = useState<Effect.Effect<unknown, Error>>()
  const [checking, setChecking] = useState(false)
  const pending = useRef<AbortController | undefined>(undefined)
  useEffect(
    () => () => {
      pending.current?.abort()
    },
    []
  )
  const [edits, setEdits] = useState<Record<string, unknown>>({})
  const id = useId()
  const form = useRef<HTMLFormElement>(null)
  const { fields, values } = useMemo(
    () => commandForm(initial, edits),
    [initial, edits]
  )
  useEffect(() => {
    form.current?.querySelector<HTMLElement>('input,select,textarea')?.focus()
  }, [])
  useEffect(() => {
    if (review && !error)
      form.current
        ?.querySelector<HTMLButtonElement>('button[type=submit]')
        ?.focus()
  }, [review, error])
  if (!command) return null
  const context = { ...initial, argumentsToSubmit: values }
  async function submit() {
    if (pending.current) return
    const controller = new AbortController()
    pending.current = controller
    setChecking(true)
    setError(undefined)
    try {
      const task =
        review ??
        (await Effect.runPromise(
          prepareSubmission(context, fields),
          controller
        ))
      if (controller.signal.aborted) return
      if (!review && command?.needsReview) {
        setReview(task)
        return
      }
      await Effect.runPromise(task, controller)
      if (!controller.signal.aborted) onClose()
    } catch (cause) {
      if (!controller.signal.aborted) {
        setReview(undefined)
        setError(cause instanceof Error ? cause.message : String(cause))
      }
    } finally {
      if (!controller.signal.aborted) {
        pending.current = undefined
        setChecking(false)
      }
    }
  }
  function cancel() {
    pending.current?.abort()
    command?.onCancel?.()
    onCancel()
  }
  const title = command.displayName || String(command.name)
  const message =
    review &&
    (typeof command.reviewMessage === 'function'
      ? command.reviewMessage(context)
      : command.reviewMessage)
  return (
    <form
      {...noAutofillFormProps}
      ref={form}
      className={styles.form}
      aria-label={title}
      aria-busy={checking}
      onKeyDown={(event) => {
        if (
          event.key === 'Escape' &&
          !event.defaultPrevented &&
          !event.nativeEvent.isComposing
        ) {
          event.preventDefault()
          event.stopPropagation()
          cancel()
        }
      }}
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}
    >
      <header className="flex items-center justify-between gap-2">
        <div className={composer.pin}>
          <span
            className="truncate font-medium"
            data-testid="command-name"
            title={title}
          >
            {title}
          </span>
          <button
            type="button"
            aria-label="Cancel"
            title="Exit command (Esc)"
            onClick={cancel}
          >
            ×
          </button>
        </div>
        <button
          type="submit"
          data-testid={review ? 'command-bar-submit' : 'command-bar-continue'}
          className={styles.run}
          disabled={checking || !!(review && error)}
        >
          {checking
            ? 'Checking…'
            : review
              ? 'Confirm'
              : command.needsReview
                ? 'Review'
                : (command.submitLabel ?? 'Run')}
        </button>
      </header>
      <fieldset disabled={checking} className={styles.fields}>
        {fields.map((field) => {
          // Submit fixed arguments but don't ask users to confirm a sole choice.
          if (
            field.arg.skip &&
            field.required &&
            field.selected >= 0 &&
            field.options?.filter((option) => !option.disabled).length === 1
          )
            return null
          const { name, arg, required, options, selected } = field
          const Input = renderers.find(
            (r) => r.id === (arg.renderer ?? arg.inputType)
          )?.Component
          if (!Input) return null
          const label =
            arg.displayName ||
            name
              .replace(/([a-z])([A-Z])/g, '$1 $2')
              .replace(/^./, (c) => c.toUpperCase())
          const fieldId = id + name
          const help = fieldId + '-help'
          const props = {
            id: fieldId,
            name,
            required,
            'aria-describedby': arg.description ? help : undefined,
            'data-testid': 'cmd-bar-arg-value',
          }
          function update(next: unknown) {
            setReview(undefined)
            setError(undefined)
            setEdits((previous) => ({ ...previous, [name]: next }))
          }
          return (
            <div
              key={name}
              className={styles.field}
              data-wide={
                !!arg.description ||
                arg.inputType === 'text' ||
                arg.inputType === 'path'
              }
            >
              <label htmlFor={fieldId} data-testid="cmd-bar-arg-name">
                {label}
                {!required && (
                  <span className="ml-2 font-normal text-2 text-xs">
                    Optional
                  </span>
                )}
              </label>
              <Input props={props} field={field} update={update} />
              {arg.description && (
                <small className="text-2" id={help}>
                  <MarkdownText text={arg.description} allowImages={false} />
                </small>
              )}
              {options?.[selected]?.description && (
                <small className="text-2">
                  {options[selected].description}
                </small>
              )}
            </div>
          )
        })}
      </fieldset>
      {command.status === 'experimental' && (
        <p className="text-sm">
          This command is experimental. Its output may change in future
          versions.
        </p>
      )}
      {message && <div className="text-sm">{message}</div>}
      {error && (
        <p
          role="alert"
          className="text-destroy-70"
          data-testid="cmd-bar-review-validation-error"
        >
          {error}
        </p>
      )}
    </form>
  )
}
