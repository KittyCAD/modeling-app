import { useId } from 'react'
import type { Page } from '@src/lib/docs/catalog'
import styles from './Docs.module.css'

export function DocsResult({
  hit,
  showTopic,
  onClick,
}: {
  hit: Pick<Page, 'title' | 'topic' | 'excerpt'>
  showTopic: boolean
  onClick: () => void
}) {
  const descriptionId = useId()
  return (
    <button
      type="button"
      className={`${styles.row} ${styles.result}`}
      aria-label={hit.title}
      aria-describedby={descriptionId}
      onClick={onClick}
    >
      <span className="font-medium">{hit.title}</span>
      {showTopic && <span className="text-2 text-xs">{hit.topic}</span>}
      <span
        id={descriptionId}
        className="line-clamp-2 text-2 text-xs leading-relaxed"
      >
        {hit.excerpt}
      </span>
    </button>
  )
}
