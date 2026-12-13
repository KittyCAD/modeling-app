export interface LocalClientCommand {
  definition: {
    id: string
    title: string
    description: string
    input_schema: Record<string, unknown>
  }
  execute(args: Record<string, unknown>, signal: AbortSignal): Promise<unknown>
}

export function hasOnlyLocalCommandArguments(
  args: Record<string, unknown>,
  allowed: readonly string[]
) {
  return Object.keys(args).every((key) => allowed.includes(key))
}
