const drawing = {
  play: 'M7 4l12 8-12 8z',
  pause: 'M7 4v16M17 4v16',
  previous: 'M15 5l-7 7 7 7',
  next: 'M9 5l7 7-7 7',
  printer:
    'M6 8V3h12v5M6 17H3V8h18v9h-3M6 13h12v8H6zM17 10.5h1M9 16h6M9 18.5h4',
  close: 'M6 6l12 12M6 18L18 6',
  refresh: 'M20 11a8 8 0 1 0-2 6m2-12v6h-6',
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 6v6l4 2',
  spool:
    'M20 11a8 8 0 1 1-16 0 8 8 0 1 1 16 0M15 11a3 3 0 1 1-6 0 3 3 0 1 1 6 0M12 19h9',
  layers: 'M2 7l10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5',
  box: 'M3 7l9-5 9 5v10l-9 5-9-5zM3 7l9 5 9-5M12 12v10',
  top: 'M4 4h16v16H4zM8 8h8v8H8z',
  fit: 'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6M8 12h8m-4-4v8',
  bed: 'M2 12l10-7 10 7-10 7zM7 8.5l10 7m0-7l-10 7',
  save: 'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
  check: 'M4 12l5 5L20 6',
  plus: 'M5 12h14M12 5v14',
  minus: 'M5 12h14',
  info: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 11v5M12 8h.01',
  settings:
    'M3 7h6m4 0h8M3 17h10m4 0h4M13 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0M17 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
  arrow: 'M5 12h14m-6-6 6 6-6 6',
}
export function Icon({
  name,
  size = 16,
}: {
  name: keyof typeof drawing
  size?: number
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={drawing[name]} />
    </svg>
  )
}
