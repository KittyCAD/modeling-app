/** A world may later be materialized on Windows even if it was made on Linux. */
export function isWorldPath(name: string): boolean {
  return (
    typeof name === 'string' &&
    name
      .split(/\//)
      .every(
        (part) =>
          /^[\w.-][\w. -]{0,254}$/.test(part) &&
          !/[. ]$/.test(part) &&
          !/^(\.git|__proto__)$/i.test(part) &&
          !/^(con|prn|aux|nul|com[1-9]|lpt[1-9]) *(?:\.|$)/i.test(part)
      )
  )
}

export const maxDepth = 16
const extensions =
  /\.(?:ts|tsx|js|jsx|mjs|cjs|mts|cts|css|html|json|jsonc|md|svg|txt|glsl|frag|vert|wgsl|yaml|yml|toml|csv|xml|kcl)$/i
const privateName =
  /^(?:node_modules|credentials?|secrets?|passwords?|id_rsa|id_ed25519|auth\.json)(?:\.|$)/i

export function isDraftPath(name: string, directory = false): boolean {
  if (!isWorldPath(name)) return false
  const segments = name.split(/\//)
  return (
    segments.length <= maxDepth &&
    !segments.some(
      (segment) => segment.startsWith('.') || privateName.test(segment)
    ) &&
    (directory || extensions.test(name))
  )
}
