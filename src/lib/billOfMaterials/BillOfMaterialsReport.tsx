import { ActionButton } from '@src/components/ActionButton'
import { LayoutPanel, LayoutPanelHeader } from '@src/components/layout/Panel'
import type { parseBillOfMaterials } from '@src/lib/billOfMaterials/billOfMaterials'
import fsZds from '@src/lib/fs-zds'
import type { Layout } from '@src/lib/layout/types'
import { getRelativePathIfContained } from '@src/lib/paths'
import { AreaMenu } from '@src/lib/workspaces/AreaMenu'
import { useEffect, useState } from 'react'
import { createPortal, flushSync } from 'react-dom'
import styles from './BillOfMaterials.module.css'

export default function BillOfMaterialsReport({
  layout,
  source,
  project,
  result,
  onClose,
}: {
  layout?: Pick<Layout, 'id' | 'label'>
  source?: string
  project?: { path: string; title: string }
  result: ReturnType<typeof parseBillOfMaterials> | undefined
  onClose?: () => void
}) {
  const title = layout?.label ?? 'Bill of materials'
  const bom = result instanceof Error ? undefined : result
  const [printing, setPrinting] = useState(false)
  useEffect(() => {
    if (!printing) {
      return
    }
    const finish = () => setPrinting(false)
    window.addEventListener('afterprint', finish)
    return () => window.removeEventListener('afterprint', finish)
  }, [printing])
  const contents = (
    <>
      {result instanceof Error ? (
        <p role="alert">{result.message}</p>
      ) : !bom ? (
        <p>Open a KCL file to see its bill of materials.</p>
      ) : (
        <>
          {bom.total === null && (
            <p className="mb-3 text-2">
              <strong>Partial BOM.</strong> Some parts or quantities could not
              be determined from this file.
            </p>
          )}
          {bom.parts.length === 0 ? (
            <p>
              {bom.total === null
                ? 'No parts could be identified.'
                : 'No imported KCL parts found in this file.'}
            </p>
          ) : (
            <>
              <table
                className="w-full border-collapse text-left"
                aria-label="Imported parts"
              >
                <thead>
                  <tr className="border-b b-4 text-2">
                    <th className="pb-2 font-medium">Part</th>
                    <th className="pb-2 text-right font-medium">Qty</th>
                  </tr>
                </thead>
                <tbody>
                  {bom.parts.map((part) => (
                    <tr
                      key={`${part.file}::${part.name}`}
                      className="border-b b-4"
                    >
                      <td className="py-2 pr-2 [overflow-wrap:anywhere]">
                        <span className="block first-letter:uppercase">
                          {part.name}
                        </span>
                        <span className="text-xs text-2 break-all">
                          {part.file}
                        </span>
                      </td>
                      <td className="text-right align-middle tabular-nums">
                        {part.quantity ?? 'Unknown'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {bom.total !== null && (
                <p className={`${styles.total} mt-3 text-2`}>
                  {bom.parts.length} {bom.parts.length === 1 ? 'part' : 'parts'}{' '}
                  · {bom.total} {bom.total === 1 ? 'piece' : 'pieces'}
                </p>
              )}
            </>
          )}
        </>
      )}
    </>
  )

  const printButton = (
    <ActionButton
      Element="button"
      type="button"
      tabIndex={0}
      className="shrink-0 py-1 focus-visible:outline focus-visible:outline-primary"
      aria-label="Print BOM"
      disabled={!bom?.parts.length}
      onClick={() => {
        flushSync(() => setPrinting(true))
        window.print()
      }}
      title="Print or save the bill of materials as a PDF"
    >
      <span>
        Print<span className={styles.printSubject}> BOM</span>
      </span>
    </ActionButton>
  )
  const report = (
    <>
      <div
        className={`${styles.report} min-h-0 min-w-0 flex-1 overflow-auto text-sm text-default`}
      >
        <div className="mx-auto flex max-w-3xl flex-col p-3">{contents}</div>
      </div>
      {printing &&
        createPortal(
          <article className={styles.printSheet}>
            <h1>{title}</h1>
            {source && <p>{printSource(source, project)}</p>}
            {contents}
          </article>,
          document.body
        )}
    </>
  )
  if (!layout)
    return (
      <>
        <AreaMenu>{printButton}</AreaMenu>
        {report}
      </>
    )

  return (
    <LayoutPanel
      title={title}
      id={`${layout.id}-pane`}
      className="min-h-0 min-w-0 border-none"
    >
      <LayoutPanelHeader
        id={layout.id}
        icon="clipboard"
        title={title}
        onClose={onClose}
        Menu={printButton}
      />
      {report}
    </LayoutPanel>
  )
}

function printSource(
  source: string,
  project?: { path: string; title: string }
) {
  const relative = project && getRelativePathIfContained(project.path, source)
  return project && relative
    ? `${project.title} / ${relative.replaceAll(fsZds.sep, ' / ')}`
    : fsZds.basename(source)
}
