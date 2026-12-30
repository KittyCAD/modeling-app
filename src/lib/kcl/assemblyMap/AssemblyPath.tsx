import { ActionButton } from '@src/components/ActionButton'
import {
  assemblyTitle,
  type VerticalResult,
} from '@src/lib/kcl/assemblyMap/vertical'
import { Fragment, useLayoutEffect, useRef } from 'react'

export function AssemblyPath({
  data,
  items,
}: {
  data: VerticalResult
  items: { path: string; onClick?: () => void }[]
}) {
  const nav = useRef<HTMLElement>(null)
  const current = items.at(-1)?.path ?? data.graph.root
  useLayoutEffect(() => {
    if (nav.current) nav.current.scrollLeft = nav.current.scrollWidth
  }, [current, items.length])

  const trail = items.length ? items : [{ path: current }]
  return (
    <nav ref={nav} aria-label="Assembly path">
      {trail.map(({ path, onClick }, level) => {
        const name = data.graph.modules.get(path)?.name
        const title = assemblyTitle(data, path)
        return (
          <Fragment key={path}>
            {level > 0 && (
              <span aria-hidden="true" className="shrink-0 mr-2 text-3">
                /
              </span>
            )}
            {onClick ? (
              <ActionButton
                Element="button"
                type="button"
                size="sm"
                variant="ghost"
                className="shrink-0 max-w-full"
                title={name}
                onClick={onClick}
              >
                <span className="truncate">{title}</span>
              </ActionButton>
            ) : (
              <span
                aria-current="location"
                title={name}
                className="max-w-full shrink-0 truncate text-default font-medium"
              >
                {title}
              </span>
            )}
          </Fragment>
        )
      })}
    </nav>
  )
}
