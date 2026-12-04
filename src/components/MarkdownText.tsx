import { attachSafeLinkHandler, renderSafeMarkdown } from '@src/lib/markdown'

export type MarkdownTextProps = {
  text: string
  className?: string
  as?: 'span' | 'div'
}

function attachMarkdownLinks(element: HTMLElement | null) {
  if (element) return attachSafeLinkHandler(element)
}

export function MarkdownText({
  text,
  className,
  as: Element = 'span',
}: MarkdownTextProps) {
  return (
    <Element
      ref={attachMarkdownLinks}
      className={`parsed-markdown ${Element === 'span' ? 'inline-block ' : ''}${className ?? ''}`}
      dangerouslySetInnerHTML={{
        __html: renderSafeMarkdown(text),
      }}
    />
  )
}
