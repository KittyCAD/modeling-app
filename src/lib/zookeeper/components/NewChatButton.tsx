export function NewChatButton({
  inList = false,
  onClick,
}: {
  inList?: boolean
  onClick: () => void
}) {
  const label = inList ? 'New chat in this workspace' : 'New chat'
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={`m-0 flex shrink-0 items-center border-0 bg-transparent font-medium hover:bg-3 focus-visible:outline focus-visible:outline-primary ${inList ? 'w-full gap-2 rounded-md p-2 text-sm text-default' : 'h-6 gap-1 rounded px-1.5 py-0 text-xs text-2 hover:text-default'}`}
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
      {inList ? 'New chat' : 'New'}
    </button>
  )
}
