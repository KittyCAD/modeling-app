const paths = {
  inspect: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0ZM15 15l6 6M7 10h6M10 7v6',
  folder: 'M3 7V5a1 1 0 0 1 1-1h5l3 3h8a1 1 0 0 1 1 1v2M3 7v12h16l3-9H6l-3 9',
  examples: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  external: 'M14 4h6v6m0-6L10 14m0-9H4v15h15v-6',
  play: 'M6 4l13 8-13 8Z',
  spark:
    'M10 4c1 6 2 7 8 8-6 1-7 2-8 8-1-6-2-7-8-8 6-1 7-2 8-8ZM19 2v6m-3-3h6m-3 11v5m-2.5-2.5h5',
  travel: 'M3 5l6-2 6 2 6-2v16l-6 2-6-2-6 2ZM9 3v16m6-14v16',
  help: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM9 9a3 3 0 1 1 4.5 2.6Q12 12.5 12 14m0 3v.2',
  cube: 'M3 7l9-5 9 5v10l-9 5-9-5ZM3 7l9 5 9-5m-9 5v10',
  full: 'M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5',
  close: 'M6 6l12 12M18 6 6 18',
  undo: 'M10 5 4 11l6 6M4 11h10a6 6 0 0 1 6 6v2',
  history: 'M3 4v6h6M3 10a9 9 0 1 1 1 8m8-11v5l4 2',
  plus: 'M5 12h14M12 5v14',
  back: 'M20 12H4m7-7-7 7 7 7',
  archive: 'M3 4h18v4H3ZM5 8v12h14V8m-10 4h6',
  restore: 'M3 4h18v4H3ZM5 8v12h14V8m-7 9v-6m-3 3 3-3 3 3',
  image:
    'M3 3h18v18H3ZM3 17l5-5 4 4 5-6 4 5M10 8a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0Z',
  camera: 'M2 7h5l2-3h6l2 3h5v13H2ZM16 13a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z',
  send: 'M12 20V4m-7 7 7-7 7 7',
}
export default function PlayIcon({ name }: { name: keyof typeof paths }) {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill={name === 'play' ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name]} />
    </svg>
  )
}
