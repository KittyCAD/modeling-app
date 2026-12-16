import type { RefObject } from 'react'
import { useEffect, useId, useRef } from 'react'

import { noAutofillFormProps, noAutofillInputProps } from '@src/lib/autofill'
import { useApp } from '@src/lib/boot'
import type { CommandArgument } from '@src/lib/commandTypes'

function CommandBarTextareaInput({
  arg,
  stepBack,
  onSubmit,
}: {
  arg: CommandArgument<unknown> & {
    inputType: 'text'
    name: string
  }
  stepBack: () => void
  onSubmit: (event: unknown) => void
}) {
  const { commands } = useApp()
  const { context } = commands.useState()
  const defaultValue =
    context.argumentsToSubmit[arg.name] ??
    (typeof arg.defaultValue === 'function'
      ? arg.defaultValue(context)
      : arg.defaultValue)
  const formRef = useRef<HTMLFormElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const descriptionId = useId()
  useTextareaAutoGrow(inputRef)

  useEffect(() => {
    if (inputRef.current) {
      inputRef.current.focus()
      inputRef.current.select()
    }
  }, [arg, inputRef])

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    onSubmit(inputRef.current?.value)
  }

  return (
    <form
      {...noAutofillFormProps}
      id="arg-form"
      className="flex flex-col items-stretch gap-2 mx-4 my-4 "
      onSubmit={handleSubmit}
      ref={formRef}
    >
      <label className="flex items-start rounded border border-chalkboard-100 dark:border-chalkboard-80">
        <span
          data-testid="cmd-bar-arg-name"
          className={
            arg.hideInputLabel
              ? 'sr-only'
              : 'capitalize px-2 py-1 rounded-br bg-chalkboard-100 dark:bg-chalkboard-80 text-chalkboard-10 border-b border-b-chalkboard-100 dark:border-b-chalkboard-80'
          }
        >
          {arg.displayName || arg.name}
        </span>
        <textarea
          {...noAutofillInputProps}
          data-testid="cmd-bar-arg-value"
          id="arg-form"
          name={arg.inputType}
          ref={inputRef}
          required={!arg.allowEmpty}
          aria-describedby={arg.description ? descriptionId : undefined}
          className="flex-grow mx-2 my-1 !bg-transparent focus:outline-none min-h-12"
          placeholder="Enter a value"
          defaultValue={
            typeof defaultValue === 'string' ? defaultValue : undefined
          }
          onKeyDown={(event) => {
            if (event.key === 'Backspace' && event.metaKey) {
              stepBack()
            } else if (
              event.key === 'Enter' &&
              (event.metaKey || event.shiftKey)
            ) {
              // Insert a newline
              event.preventDefault()
              const target = event.currentTarget
              const value = target.value
              const selectionStart = target.selectionStart
              const selectionEnd = target.selectionEnd
              target.value =
                value.substring(0, selectionStart) +
                '\n' +
                value.substring(selectionEnd)
              target.selectionStart = selectionStart + 1
              target.selectionEnd = selectionStart + 1
              target.dispatchEvent(new Event('input', { bubbles: true }))
            } else if (event.key === 'Enter') {
              event.preventDefault()
              formRef.current?.dispatchEvent(
                new Event('submit', { bubbles: true })
              )
            } else if (event.key === 'Escape') {
              commands.send({ type: 'Close' })
            }
          }}
          autoFocus
        />
      </label>
      {arg.description && (
        <p id={descriptionId} className="text-xs text-2">
          {arg.description}
        </p>
      )}
    </form>
  )
}

/**
 * Modified from https://www.reddit.com/r/reactjs/comments/twmild/comment/i3jf330/?utm_source=share&utm_medium=web3x&utm_name=web3xcss&utm_term=1&utm_content=share_button
 * Thank you to @sidkh for the original code
 */
const useTextareaAutoGrow = (ref: RefObject<HTMLTextAreaElement | null>) => {
  useEffect(() => {
    const listener = () => {
      if (ref.current === null) return
      ref.current.style.padding = '0px'
      ref.current.style.height = ref.current.scrollHeight + 'px'
      ref.current.style.removeProperty('padding')
    }

    if (ref.current === null) return
    // Run initially to set all this stuff at the start
    listener()
    ref.current.addEventListener('input', listener)

    return () => {
      if (ref.current === null) return
      // eslint-disable-next-line react-hooks/exhaustive-deps -- TODO: blanket-ignored fix me!
      ref.current.removeEventListener('input', listener)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- TODO: blanket-ignored fix me!
  }, [ref.current])
}

export default CommandBarTextareaInput
