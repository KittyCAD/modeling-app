import type { ReadonlySignal } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import { ActionButton } from '@src/components/ActionButton'
import { type ReviewTarget, reviewModel } from '@src/lib/dfm/featureReport'
import { useState } from 'react'
import toast from 'react-hot-toast'

type Review = {
  target: ReviewTarget
  result?: Awaited<ReturnType<typeof reviewModel>>
}

export function DfmInspector({
  context,
}: {
  context: ReadonlySignal<ReviewTarget>
}) {
  useSignals()
  const target = context.value
  const [review, setReview] = useState<Review>()
  const current = review?.target === target ? review : undefined
  const result = current?.result
  const busy = current && !result

  async function run() {
    if (typeof target === 'string') {
      return
    }
    setReview({ target })
    const result = await reviewModel(target).catch((error: unknown) =>
      error instanceof Error ? error : new Error('Unable to review this model.')
    )
    if (context.peek() === target) {
      setReview({ target, result })
    }
  }

  async function copy(json: string) {
    try {
      await navigator.clipboard.writeText(json)
      toast.success('Feature report copied.')
    } catch {
      toast.error('Select and copy the report below.')
    }
  }

  return (
    <section className="h-full overflow-auto p-3 text-sm space-y-3">
      <ActionButton
        Element="button"
        type="button"
        variant="accent"
        size="sm"
        disabled={typeof target === 'string' || busy}
        onClick={() => void run()}
      >
        {busy ? 'Reviewing...' : 'Review Model'}
      </ActionButton>
      {typeof target === 'string' ? (
        <p>{target}</p>
      ) : result instanceof Error ? (
        <p role="alert">{result.message}</p>
      ) : result ? (
        <>
          <p className="select-text break-all font-mono text-xs text-2">
            Solid {result.id}
          </p>
          <dl className="grid grid-cols-[1fr_auto] gap-2 border-y b-4 py-3 tabular-nums">
            <dt>Blind holes</dt>
            <dd className="font-semibold">{result.blind}</dd>
            <dt>Through holes</dt>
            <dd className="font-semibold">{result.through}</dd>
          </dl>
          <details className="space-y-2">
            <summary className="cursor-pointer font-medium">
              Feature report JSON
            </summary>
            <ActionButton
              Element="button"
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => void copy(result.json)}
            >
              Copy JSON
            </ActionButton>
            <pre className="select-text whitespace-pre-wrap break-all rounded-md bg-2 p-2 text-xs">
              {result.json}
            </pre>
          </details>
        </>
      ) : null}
    </section>
  )
}
