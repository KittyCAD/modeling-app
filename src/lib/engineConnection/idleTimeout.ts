/** Older Studio files used a boolean switch or a decimal string. */
export function readIdleTimeout(value: unknown): number | undefined {
  const fiveMinutes = 5 * 60_000
  if (value === true) return fiveMinutes
  if (typeof value === 'string') {
    const timeout = Number(value)
    return /^[+]?[0-9]+$/.test(value) && timeout <= 0xffffffff
      ? timeout
      : fiveMinutes
  }
  return typeof value === 'number' && Number.isInteger(value) && value >= 0
    ? value
    : undefined
}
