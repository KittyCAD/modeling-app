import { ChatBubble } from '@src/components/ExchangeCard'
import { MarkdownText } from '@src/components/MarkdownText'
import { CustomIcon } from '@src/components/CustomIcon'
import { submitPromptOnEnter } from '@src/lib/zookeeper/components/promptKeyboard'
import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { createPortal } from 'react-dom'
import styles from './ZookeeperConversation.module.css'

export function useConversationPreview<T>(onDismiss?: () => void) {
  const [preview, setPreview] = useState<T>()
  const replyInput = useRef<HTMLTextAreaElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  const keep = () => clearTimeout(timer.current)
  const dismiss = () => {
    keep()
    setPreview(undefined)
    onDismiss?.()
  }
  const close = () => {
    keep()
    if (replyInput.current === document.activeElement) return
    // zds-performance-exception: feedback-lifetime -- Let the pointer enter the reply controls before dismissing the preview.
    timer.current = setTimeout(dismiss, 150)
  }
  return { preview, setPreview, keep, close, dismiss, replyInput }
}

function questionChoices(question: string) {
  const choices: string[] = []
  const prompt: string[] = []
  for (const line of question.split(/\r?\n/)) {
    const match = /^\s*(?:[-*]|\d+[.)])\s+(.+)$/.exec(line)
    if (match && choices.length < 4) {
      choices.push(match[1].trim())
    } else {
      prompt.push(line)
    }
  }
  return { prompt: prompt.join('\n').trim(), choices }
}

export function ConversationQuestionPreview({
  projectName,
  side = 'right',
  question,
  anchor,
  replyInputRef,
  onReply,
  onOpen,
  onClose,
  onDismiss,
}: {
  projectName: string
  side?: 'left' | 'right'
  question?: string
  anchor: HTMLElement
  replyInputRef?: React.RefObject<HTMLTextAreaElement | null>
  onReply: (message: string) => Promise<Error | undefined>
  onOpen: () => void
  onClose: () => void
  onDismiss: () => void
}) {
  const [reply, setReply] = useState('')
  const [error, setError] = useState<string>()
  const [sending, setSending] = useState(false)
  const dialog = useRef<HTMLDivElement>(null)
  const replyInput = useRef<HTMLTextAreaElement>(null)
  useImperativeHandle(replyInputRef, () => replyInput.current!, [])
  const mounted = useRef(false)
  const isReplyOnly = question === undefined
  const pendingQuestion = isReplyOnly ? undefined : questionChoices(question)

  const position = useCallback(() => {
    const popup = dialog.current
    if (!anchor.isConnected || !popup) return
    const rect = anchor.getBoundingClientRect()
    const left =
      side === 'left'
        ? `calc(${rect.left - popup.offsetWidth}px - 1ch)`
        : `${rect.right + 6}px`
    popup.style.left = `clamp(8px, ${left}, ${window.innerWidth - popup.offsetWidth - 8}px)`
    popup.style.top = `${Math.max(8, Math.min(rect.top, window.innerHeight - popup.offsetHeight - 8))}px`
  }, [anchor, side])

  useLayoutEffect(position)
  useLayoutEffect(() => {
    if (!dialog.current) return
    const resize =
      typeof ResizeObserver === 'undefined'
        ? undefined
        : new ResizeObserver(position)
    resize?.observe(dialog.current)
    resize?.observe(anchor)
    window.addEventListener('scroll', position, true)
    window.addEventListener('resize', position)
    return () => {
      resize?.disconnect()
      window.removeEventListener('scroll', position, true)
      window.removeEventListener('resize', position)
    }
  }, [anchor, position])

  useLayoutEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  useLayoutEffect(() => {
    if (isReplyOnly) replyInput.current?.focus({ preventScroll: true })
  }, [isReplyOnly])
  const sendReply = async (message: string) => {
    const answer = message.trim()
    if (!answer || sending) return
    setSending(true)
    try {
      const failure = await onReply(answer)
      if (!mounted.current) return
      if (failure) {
        setError(failure.message)
        return
      }
      setReply('')
      onDismiss()
    } catch (failure) {
      if (mounted.current) {
        setError(failure instanceof Error ? failure.message : String(failure))
      }
    } finally {
      if (mounted.current) setSending(false)
    }
  }
  return createPortal(
    <div
      ref={dialog}
      role="dialog"
      aria-label={`${pendingQuestion ? 'Question' : 'Conversation'} from ${projectName}`}
      className={`pointer-events-none fixed z-50 grid max-h-[calc(100vh-1rem)] w-[min(22rem,calc(100vw-1rem))] grid-cols-[2.25rem_minmax(0,1fr)] grid-rows-[minmax(0,1fr)_auto] ${side === 'right' ? 'sm:-translate-x-9' : ''}`}
      onMouseEnter={onOpen}
      onMouseLeave={(event) => {
        if (isReplyOnly && event.currentTarget.contains(document.activeElement))
          return
        onClose()
      }}
      onFocusCapture={onOpen}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) onClose()
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation()
          onDismiss()
        }
      }}
    >
      <div
        className={`pointer-events-none col-start-2 row-start-1 row-end-3 rounded-b-md shadow-lg ${side === 'left' && pendingQuestion ? 'rounded-tl-md' : 'rounded-tr-md'}`}
      />
      {pendingQuestion && (
        <div className="pointer-events-auto col-start-2 row-start-1 min-h-0 overflow-auto">
          <ChatBubble
            side="left"
            wfull
            className={`py-3 !rounded-br-none !shadow-none ${side === 'left' ? '!rounded-tr-none' : '!rounded-tl-none'}`}
          >
            {pendingQuestion.prompt && (
              <MarkdownText
                text={pendingQuestion.prompt}
                className="whitespace-normal"
              />
            )}
            {pendingQuestion.choices.length > 0 && (
              <div
                className={`grid gap-2 ${pendingQuestion.prompt ? 'mt-2' : ''}`}
              >
                {pendingQuestion.choices.map((choice) => (
                  <button
                    key={choice}
                    type="button"
                    aria-disabled={sending || undefined}
                    onClick={() => void sendReply(choice)}
                    className="m-0 w-full whitespace-normal rounded-md border b-4 bg-white px-3 py-2 text-left text-sm leading-snug text-1 dark:bg-1 hover:bg-primary/10 dark:hover:bg-primary/10 focus-visible:outline focus-visible:outline-primary"
                  >
                    {choice}
                  </button>
                ))}
              </div>
            )}
            {error && (
              <p role="alert" className="mt-2 text-sm text-2">
                {error}
              </p>
            )}
          </ChatBubble>
        </div>
      )}
      <div
        role="img"
        aria-label="mlEphant"
        className={`col-start-1 row-start-1 z-10 h-7 w-7 justify-self-end translate-x-1 avatar bg-img-mel ${pendingQuestion ? 'self-end translate-y-1/2' : 'self-start'}`}
      />
      <form
        className={`pointer-events-auto col-start-2 ${pendingQuestion ? 'row-start-2' : 'row-start-1 row-end-3'}`}
        onSubmit={(event) => {
          event.preventDefault()
          void sendReply(reply)
        }}
      >
        <div
          className={`rounded-b-md border b-4 bg-1 p-2 focus-within:b-default ${pendingQuestion ? '' : 'rounded-tr-md'}`}
        >
          <div className="flex items-end gap-2">
            <textarea
              ref={replyInput}
              aria-label="Reply to Zookeeper"
              enterKeyHint="send"
              readOnly={sending}
              value={reply}
              onChange={(event) => setReply(event.target.value)}
              onKeyDown={(event) =>
                submitPromptOnEnter(event, () =>
                  event.currentTarget.form?.requestSubmit()
                )
              }
              className="min-w-0 flex-1 resize-none overflow-auto border-none bg-transparent text-sm leading-5 outline-none"
              rows={2}
              placeholder={pendingQuestion ? 'Other' : 'Message Zookeeper'}
            />
            <div className="flex items-center gap-1">
              <button
                type="button"
                aria-label={
                  pendingQuestion ? 'Close question' : 'Close conversation'
                }
                onClick={onDismiss}
                className="m-0 grid h-7 w-7 place-items-center rounded border-none bg-transparent p-0 text-2 hover:bg-primary/10"
              >
                <CustomIcon
                  name="close"
                  aria-hidden="true"
                  className="h-4 w-4"
                />
              </button>
              <button
                type="submit"
                aria-label="Send"
                disabled={!reply.trim()}
                aria-disabled={sending || undefined}
                className={`${styles.send} m-0 grid h-7 w-7 place-items-center rounded-sm border-none bg-chat p-0 text-on-chat hover:bg-chat disabled:opacity-60`}
              >
                <CustomIcon name="arrowShortUp" className="h-5 w-5" />
              </button>
            </div>
          </div>
          {!pendingQuestion && error && (
            <p role="alert" className="mt-2 text-sm text-2">
              {error}
            </p>
          )}
        </div>
      </form>
    </div>,
    document.body
  )
}
