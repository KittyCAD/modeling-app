export function SignInAlertIcon({
  tone = 'error',
}: {
  tone?: 'error' | 'warning'
}) {
  const color =
    tone === 'warning'
      ? 'text-warn-70 dark:text-warn-40'
      : 'text-destroy-60 dark:text-destroy-40'
  return (
    <svg
      aria-hidden="true"
      className={`size-5 shrink-0 ${color}`}
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M8.5 4a1.73 1.73 0 0 1 3 0l6 10.4A1.73 1.73 0 0 1 16 17H4a1.73 1.73 0 0 1-1.5-2.6Z" />
      <path d="M10 7.5V11" />
      <circle cx="10" cy="13.75" r="0.9" fill="currentColor" stroke="none" />
    </svg>
  )
}
