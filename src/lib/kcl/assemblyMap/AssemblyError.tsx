import { ActionButton } from '@src/components/ActionButton'
import { ErrorBanner } from '@src/components/ErrorBanner'

export function AssemblyError({
  title,
  error,
  retry,
}: {
  title: string
  error: Error
  retry: () => void
}) {
  return (
    <div className="flex max-w-md flex-col gap-2 bg-default rounded-md">
      <ErrorBanner title={title} message={error.message} />
      <ActionButton
        Element="button"
        variant="ghost"
        size="sm"
        type="button"
        tabIndex={0}
        aria-label="Retry"
        className="self-end"
        iconStart={{ icon: 'refresh', size: 'sm', className: 'p-1' }}
        onClick={retry}
      >
        Retry
      </ActionButton>
    </div>
  )
}
