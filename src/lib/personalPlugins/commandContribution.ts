export function readCommandContribution(value: unknown) {
  if (
    !value ||
    typeof value !== 'object' ||
    !('id' in value) ||
    typeof value.id !== 'string' ||
    !/^[a-z][a-z0-9-]{0,63}$/.test(value.id) ||
    !('title' in value) ||
    typeof value.title !== 'string' ||
    !value.title.trim() ||
    value.title.length > 120
  ) {
    return new Error('Commands require a short id and title.')
  }
  if (
    !('run' in value) ||
    !value.run ||
    typeof value.run !== 'object' ||
    !('callback' in value.run) ||
    typeof value.run.callback !== 'number' ||
    !Number.isInteger(value.run.callback)
  )
    return new Error('Expected a registered command callback')
  return { id: value.id, title: value.title, callback: value.run.callback }
}
