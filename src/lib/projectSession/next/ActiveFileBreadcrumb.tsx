import { useSignals } from '@preact/signals-react/runtime'
import fsZds from '@src/lib/fs-zds'
import { getRelativePathIfContained } from '@src/lib/paths'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import type { Editor } from '@src/lib/editors/registry/contract'

/** Show the active editor as a project-relative breadcrumb in the familiar header. */
export function ActiveFileBreadcrumb({
  session,
  activeEditor,
}: {
  session: OpenProjectSession
  activeEditor?: Editor
}) {
  useSignals()
  const source = activeEditor?.src.value
  if (!source) return null
  const relative = getRelativePathIfContained(
    session.project.value.contents.path,
    source
  )
  if (!relative) return null
  const name = fsZds.basename(relative)
  return (
    <>
      <span className="shrink-0 whitespace-pre" aria-hidden="true">
        {relative === name ? ' / ' : ' /../ '}
      </span>
      <span
        data-testid="app-header-file-name"
        title={relative}
        className="min-w-0 truncate whitespace-nowrap"
      >
        {name}
      </span>
    </>
  )
}
