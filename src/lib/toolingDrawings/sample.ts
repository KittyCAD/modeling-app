const inputs = import.meta.glob<string>('/docs/app/examples/tooling/*.kcl', {
  eager: true,
  import: 'default',
  query: '?raw',
})
export const sample = Object.fromEntries(
  Object.entries(inputs).map(([path, text]) => [
    path.slice(path.lastIndexOf('/') + 1),
    text,
  ])
)
