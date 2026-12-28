import { CustomIcon } from '@src/components/CustomIcon'

/** Keep the original diagnostic available when the engine wraps a helpful explanation. */
export function ViewerError({ message }: { message: string }) {
  const explanation = message.match(
    /^engine: command \S+ resulted in errors:\s*(\S[\s\S]*)$/i
  )?.[1]

  return (
    <div className="absolute inset-x-2 top-2 z-10 mx-auto max-h-[50%] max-w-md overflow-auto rounded-lg border border-warn-70/30 bg-default p-3 text-sm text-default shadow-sm dark:border-warn-40/30">
      <div className="flex items-start gap-2" role="alert">
        <CustomIcon
          name="triangleExclamation"
          aria-hidden="true"
          className="mt-0.5 size-4 shrink-0 text-warn-70 dark:text-warn-40"
        />
        <p className="m-0 min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]">
          {explanation ??
            (message.trim() || 'Couldn’t display the 3D preview.')}
        </p>
      </div>
      {explanation && (
        <details key={message} className="ml-6 mt-1 text-xs text-2">
          <summary className="cursor-pointer hover:text-default">
            Technical details
          </summary>
          <pre className="mb-0 mt-2 select-text whitespace-pre-wrap [overflow-wrap:anywhere]">
            {message}
          </pre>
        </details>
      )}
    </div>
  )
}
