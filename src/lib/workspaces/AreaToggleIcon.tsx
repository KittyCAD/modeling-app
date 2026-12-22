export function AreaToggleIcon({ collapsed }: { collapsed: boolean }) {
  return (
    <svg
      aria-hidden
      width="16"
      height="16"
      viewBox="0 0 16 16"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
    >
      <path d="M3.75 8h8.5" />
      {collapsed && <path d="M8 3.75v8.5" />}
    </svg>
  )
}
