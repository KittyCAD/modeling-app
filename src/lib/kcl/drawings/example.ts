const examples = import.meta.glob<string>('./example/*.kcl', {
  query: '?raw',
  import: 'default',
  eager: true,
})
export const exampleFiles = new Map(
  Object.entries(examples).map(([name, contents]) => [
    name.replace('./example/', '/'),
    contents,
  ])
)
export function snapshot(files: Map<string, string>) {
  return {
    src: '/main.kcl',
    files: new Map(
      Array.from(files, ([name, contents]) => [
        name,
        new TextEncoder().encode(contents),
      ])
    ),
  }
}
