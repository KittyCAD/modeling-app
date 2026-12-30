// A cloud API ID must be one decoded segment, never a path or a mount URI.
export function parseCloudProjectId(value: string) {
  return value && value !== '.' && value !== '..' && !/[\\/:]/.test(value)
    ? value
    : undefined
}
