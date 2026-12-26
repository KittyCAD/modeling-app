import type { Page } from '@src/lib/docs/catalog'

export const pageSize = 40

/** Each reader owns its destinations, including how many results it revealed. */
export type View =
  | { kind: 'home' }
  | { kind: 'article'; page: Page; hash?: string }
  | { kind: 'topic'; topic: string; limit: number }
  | { kind: 'search'; query: string; limit: number }

export type Navigation =
  | View
  | { kind: 'edit'; query: string }
  | { kind: 'back' }
  | { kind: 'more' }

export function navigate(history: View[], next: Navigation): View[] {
  const current = history[history.length - 1]
  switch (next.kind) {
    case 'back':
      return history.length > 1 ? history.slice(0, -1) : history
    case 'more':
      return current.kind === 'search' || current.kind === 'topic'
        ? [
            ...history.slice(0, -1),
            { ...current, limit: current.limit + pageSize },
          ]
        : history
    case 'edit':
      // Typing revises one entry. A search from chat starts a new one.
      if (!next.query.trim())
        return current.kind === 'search' ? history.slice(0, -1) : history
      return [
        ...(current.kind === 'search' ? history.slice(0, -1) : history),
        { kind: 'search', query: next.query, limit: pageSize },
      ]
    case 'search':
      if (current.kind === 'search' && current.query === next.query)
        return history
      break
    case 'article':
      if (
        current.kind === 'article' &&
        current.page === next.page &&
        current.hash === next.hash
      )
        return history
      break
    case 'topic':
      if (current.kind === 'topic' && current.topic === next.topic)
        return history
      break
    case 'home':
      if (current.kind === 'home') return history
      break
  }
  return [...history, next]
}
