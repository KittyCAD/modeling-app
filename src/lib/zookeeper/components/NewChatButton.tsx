export function NewChatButton({
  label = 'New chat',
  onClick,
}: {
  label?: string
  onClick: () => void
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className="m-0 flex h-6 shrink-0 items-center gap-1 self-end rounded border-0 bg-transparent px-1.5 py-0 text-xs font-medium text-2 hover:bg-3 hover:text-default"
      onClick={onClick}
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 16 16"
        className="h-4 w-4"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M10 3H3v10h10V8m-6 1 1-.2L14 3.2 12.8 2 7.2 7.7z" />
      </svg>
      New
    </button>
  )
}
