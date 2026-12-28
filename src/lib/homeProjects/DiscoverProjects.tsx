import { useEffect, useRef, useState } from 'react'
import { useSignals } from '@preact/signals-react/runtime'
import { ActionButton } from '@src/components/ActionButton'
import type { ProjectLibrary } from '@src/lib/projectLibraries'
import {
  getProjectLibraryOperation,
  projectLibraryTypesFacet,
} from '@src/lib/projectLibraries/registry/contract'
import type { Registry } from 'plankton'
import toast from 'react-hot-toast'

/** A scan always targets one explicitly chosen location, even on the overview. */
export function DiscoverProjects({
  registry,
  libraries,
}: {
  registry: Registry
  libraries: readonly ProjectLibrary[]
}) {
  useSignals()
  const types = registry.observe(projectLibraryTypesFacet).value
  const targets = libraries.flatMap((library) => {
    const operation = getProjectLibraryOperation(
      types.get(library.type),
      library,
      'discover'
    )
    return operation ? [{ library, operation }] : []
  })
  const pending = useRef<AbortController | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  useEffect(() => () => pending.current?.abort(), [])
  async function discover(id: string) {
    const target = targets.find(({ library }) => library.id === id)
    if (!target || pending.current) return
    const controller = new AbortController()
    pending.current = controller
    setBusy(true)
    try {
      const count = await target.operation.run({
        library: target.library,
        signal: controller.signal,
      })
      if (!controller.signal.aborted)
        toast.success(
          `Found ${count} project${count === 1 ? '' : 's'} in ${target.library.title}.`
        )
    } catch {
      if (!controller.signal.aborted)
        toast.error(`Could not search ${target.library.title} for projects.`)
    } finally {
      pending.current = undefined
      if (!controller.signal.aborted) setBusy(false)
    }
  }
  if (!targets.length) return null
  const label = busy ? 'Finding projects…' : 'Find Projects'
  if (targets.length === 1)
    return (
      <ActionButton
        Element="button"
        type="button"
        variant="secondary"
        size="sm"
        disabled={busy}
        title={`Look for projects in ${targets[0].library.path}`}
        onClick={() => void discover(targets[0].library.id)}
      >
        {label}
      </ActionButton>
    )
  return (
    <select
      className="bg-default text-default text-sm"
      aria-label="Find projects in a local library"
      value=""
      disabled={busy}
      onChange={(event) => void discover(event.target.value)}
    >
      <option disabled value="">
        {label}
      </option>
      {targets.map(({ library }) => (
        <option key={library.id} value={library.id}>
          {library.commandLabel ?? library.title}
        </option>
      ))}
    </select>
  )
}
