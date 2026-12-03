import { Spinner } from '@src/components/Spinner'

export function ProjectThumbnailProgress() {
  return (
    <span
      role="status"
      className="pointer-events-none absolute inset-x-1 bottom-1 z-10 mx-auto flex w-fit max-w-[calc(100%_-_0.5rem)] items-center gap-1.5 rounded-sm border b-4 bg-1 px-1.5 py-1 text-left text-[11px] font-medium leading-tight text-1 shadow-sm"
    >
      <Spinner
        aria-hidden="true"
        className="size-3 shrink-0 motion-reduce:[&>circle]:animate-none"
      />
      Updating thumbnail
    </span>
  )
}
