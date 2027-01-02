import { ActionButton } from '@src/components/ActionButton'
import { useState, useEffect, useRef } from 'react'
import { renderSafeMarkdown, attachSafeLinkHandler } from '@src/lib/markdown'
import type { ReplyDetail } from '@src/lib/zookeeper/replyFacts'

export function Markdown({ text }: { text: string }) {
  const body = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (body.current) return attachSafeLinkHandler(body.current)
  }, [])
  return (
    <div
      className="parsed-markdown"
      ref={body}
      dangerouslySetInnerHTML={{
        __html: renderSafeMarkdown(text, { allowImages: false }),
      }}
    />
  )
}

/** Hidden explanations can include long examples. Parse them only when read. */
export function Explanation({ detail }: { detail: ReplyDetail }) {
  const [expanded, setExpanded] = useState(false)
  if (!detail.body) return <p className="text-xs text-2">{detail.label}</p>
  return (
    <div className="rounded-lg bg-2 px-1 py-0.5">
      <ActionButton
        Element="button"
        variant="ghost"
        size="sm"
        iconStart={{ icon: expanded ? 'caretUp' : 'caretDown' }}
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
        className="w-full !justify-start text-left text-xs text-2"
      >
        {detail.label}
      </ActionButton>
      {expanded && (
        <div className="max-h-72 overflow-auto p-2 text-sm break-words">
          {detail.format === 'markdown' ? (
            <Markdown text={detail.body} />
          ) : detail.format === 'code' ? (
            <pre>
              <code>{detail.body}</code>
            </pre>
          ) : (
            <p className="whitespace-pre-wrap">{detail.body}</p>
          )}
        </div>
      )}
    </div>
  )
}
