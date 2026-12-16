// Keep the client-only Zookeeper service paired with its executor on the branch preview.
export function isOpenCascadePreview() {
  return (
    globalThis.location?.hostname ===
    'modeling-app-git-codex-occt-executor.vercel.dev.zoo.dev'
  )
}

export function defaultKclEngine() {
  return isOpenCascadePreview() ? 'opencascade' : 'zoo'
}
