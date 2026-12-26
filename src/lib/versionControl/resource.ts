import { useEffect, useState } from 'react'

type Query<T> = (signal: AbortSignal) => Promise<T>
type Result<T> =
  | { state: 'loading' }
  | { state: 'ready'; value: T }
  | { state: 'error' }

/** Check the request identity during render as well as during completion.
 * A selection or account change must not flash a previous version's content. */
export function useQuery<T>(query: Query<T>, attempt = 0): Result<T> {
  const [last, update] = useState<{
    query: Query<T>
    attempt: number
    result: Result<T>
  }>()
  useEffect(() => {
    const controller = new AbortController()
    void query(controller.signal).then(
      (value) => {
        if (!controller.signal.aborted) {
          update({ query, attempt, result: { state: 'ready', value } })
        }
      },
      () => {
        if (!controller.signal.aborted) {
          update({ query, attempt, result: { state: 'error' } })
        }
      }
    )
    return () => controller.abort()
  }, [query, attempt])
  return last?.query === query && last.attempt === attempt
    ? last.result
    : { state: 'loading' }
}
export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 30000)
}
