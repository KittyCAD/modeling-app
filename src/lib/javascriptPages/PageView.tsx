import { useEffect, useState } from 'react'
import type { ReadonlySignal } from '@preact/signals-core'
import type { PageResult } from '@src/lib/javascriptPages/execute'
import { Figure } from '@src/lib/javascriptPages/Figure'
import css from './PageView.module.css'
import { readAssembly, type Assembly } from '@src/lib/javascriptPages/model'
import type { LocalRendererPreferences } from '@src/lib/kcl/scene/presentationPreferences'

export function PageView({
  result,
  preferences,
}: {
  result: PageResult
  preferences: ReadonlySignal<LocalRendererPreferences>
}) {
  const { page, geometry } = result
  const [loaded, setLoaded] = useState<{
    geometry: typeof geometry
    model: Assembly | Error
  }>()
  useEffect(() => {
    if (!geometry) return
    let active = true
    let model: Assembly | undefined
    void readAssembly(geometry.bytes, geometry.owners).then(
      (value) => {
        if (!active) {
          value.dispose()
          return
        }
        model = value
        setLoaded({ geometry, model })
      },
      (cause) => {
        if (active) setLoaded({ geometry, model: new Error(String(cause)) })
      }
    )
    return () => {
      active = false
      model?.dispose()
    }
  }, [geometry])
  const assembly = loaded?.geometry === geometry ? loaded?.model : undefined
  if (assembly instanceof Error)
    return (
      <p role="alert" className="p-3">
        {assembly.message}
      </p>
    )
  return (
    <section className={css.reader} aria-label="JavaScript page content">
      <div className={css.page}>
        <article>
          {page.title && <h1>{page.title}</h1>}
          {page.blocks.map((block, index) => {
            if ('heading' in block)
              return (
                <h2 className="mt-6 text-lg font-medium" key={index}>
                  {block.heading}
                </h2>
              )
            if ('text' in block)
              return (
                <p
                  className="my-4 max-w-prose leading-relaxed break-words"
                  key={index}
                >
                  {block.text}
                </p>
              )
            return assembly ? (
              <Figure
                key={index + JSON.stringify(block.scene)}
                assembly={assembly}
                spec={block.scene}
                preferences={preferences}
              />
            ) : (
              <p role="status" key={index}>
                Opening scene…
              </p>
            )
          })}
        </article>
      </div>
    </section>
  )
}
