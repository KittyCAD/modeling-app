export function appendLocalKclStatement(
  currentCode: string,
  statement: string
): string | Error {
  if (!statement.trim()) {
    return new Error('The model did not propose a KCL edit.')
  }
  return `${currentCode}${currentCode.endsWith('\n') ? '' : '\n'}${statement.trim()}\n`
}
