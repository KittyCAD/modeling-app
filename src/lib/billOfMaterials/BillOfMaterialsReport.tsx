import { browserSaveFile } from '@src/lib/browserSaveFile'
import { fields } from '@src/lib/billOfMaterials/details'
import { bomCsv } from '@src/lib/billOfMaterials/csv'
import { ActionButton } from '@src/components/ActionButton'
import { CustomIcon } from '@src/components/CustomIcon'
import type { RowSelection } from '@src/lib/billOfMaterials/navigation'
import type {
  BomPart,
  parseBillOfMaterials,
} from '@src/lib/billOfMaterials/billOfMaterials'
import fsZds from '@src/lib/fs-zds'
import { getRelativePathIfContained } from '@src/lib/paths'
import { AreaMenu } from '@src/lib/workspaces/AreaMenu'
import { useEffect, useState } from 'react'
import { createPortal, flushSync } from 'react-dom'
import styles from './BillOfMaterials.module.css'

export default function BillOfMaterialsReport({
  source,
  project,
  result,
  running,
  files,
  sourceAction,
  selections,
}: {
  running?: boolean
  files?: string[]
  sourceAction?: (file: string) => (() => void) | undefined
  selections?: Map<BomPart, RowSelection>
  source?: string
  project?: { path: string; title: string }
  result: ReturnType<typeof parseBillOfMaterials> | undefined
}) {
  const bom = result instanceof Error || running ? undefined : result
  const [printing, setPrinting] = useState(false)
  useEffect(() => {
    if (!printing) {
      return
    }
    const finish = () => setPrinting(false)
    window.addEventListener('afterprint', finish)
    return () => window.removeEventListener('afterprint', finish)
  }, [printing])
  if (bom && bom.parts.length === 0 && bom.total !== null) {
    return (
      <div className={`${styles.scroll} min-h-0 flex-1`}>
        <div className="flex min-h-full flex-col items-center justify-center gap-3 p-3 text-center text-sm">
          <CustomIcon name="clipboard" aria-hidden className="size-10 text-2" />
          <h2 className="font-medium">No imported parts</h2>
          <p className="max-w-xs text-2">
            Open a KCL assembly that imports parts to see them here.
          </p>
        </div>
      </div>
    )
  }
  const sourceLinks =
    (!bom || bom.total === null) &&
    !printing &&
    [...new Set(files)].map((file) => {
      if (bom?.parts.some((part) => part.file === file)) return null
      const open = sourceAction?.(file)
      return (
        open && (
          <button
            key={file}
            type="button"
            className={styles.file}
            title={`Open ${file} in a new tab`}
            onClick={open}
          >
            {file}
          </button>
        )
      )
    })
  const contents = (
    <>
      {result instanceof Error || running ? (
        <>
          {result instanceof Error ? (
            <p role="alert">{result.message}</p>
          ) : (
            <output>Checking quantities…</output>
          )}
          {sourceLinks}
        </>
      ) : !bom ? (
        <p>Open a KCL file to see its bill of materials.</p>
      ) : (
        <>
          {bom.total === null && (
            <p className="mb-3 text-2">
              <strong>Partial BOM.</strong> Some imports or quantities could not
              be resolved. Check for computed counts or custom operations.
            </p>
          )}
          {bom.parts.length === 0 ? (
            <>
              <p>
                Studio couldn’t identify which imports are parts. Check the
                source files. Subassemblies aren’t expanded.
              </p>
              {sourceLinks}
            </>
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
                  {bom.parts.map((part) => {
                    const selection = printing
                      ? undefined
                      : selections?.get(part)
                    const open = printing
                      ? undefined
                      : sourceAction?.(part.file)
                    return (
                      <tr
                        key={`${part.file}::${part.name}`}
                        className={
                          selection?.selected
                            ? 'border-b b-4 bg-primary/10'
                            : 'border-b b-4'
                        }
                      >
                        <td className="py-2 pr-2 [overflow-wrap:anywhere]">
                          {selection ? (
                            <button
                              type="button"
                              className={styles.part}
                              aria-pressed={selection.selected}
                              title="Select in Modeling"
                              onClick={selection.select}
                            >
                              {part.name}
                            </button>
                          ) : (
                            <span className="block first-letter:uppercase">
                              {part.name}
                            </span>
                          )}
                          {open ? (
                            <button
                              type="button"
                              className={`${styles.file} text-xs text-2`}
                              title={`Open ${part.file} in a new tab`}
                              onClick={open}
                            >
                              {part.file}
                            </button>
                          ) : (
                            <span className="text-xs text-2 break-all">
                              {part.file}
                            </span>
                          )}
                          {fields.map(({ key, label }) => {
                            const value = part.details?.get(key)
                            return (
                              value && (
                                <span key={key} className="block text-xs">
                                  <span className="text-2">{label} </span>
                                  {value}
                                </span>
                              )
                            )
                          })}
                        </td>
                        <td className="text-right align-middle tabular-nums">
                          {part.quantity ?? 'Unknown'}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
              {bom.total === null && sourceLinks}
              <p className="mt-2 text-xs text-2">
                Only direct imports are counted. Open a subassembly to see its
                parts.
              </p>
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
      variant="secondary"
      size="sm"
      className="shrink-0"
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
  return (
    <>
      <AreaMenu>
        <ActionButton
          Element="button"
          type="button"
          variant="secondary"
          size="sm"
          aria-label="Export CSV"
          title="Export CSV"
          disabled={!bom?.parts.length}
          onClick={() => {
            if (!bom?.parts.length) return
            const name = source
              ? fsZds.basename(source).replace(/\.kcl$/i, '')
              : 'parts'
            void browserSaveFile(
              new Blob([bomCsv(bom)], { type: 'text/csv;charset=utf-8' }),
              `${name}-bom.csv`,
              'export-bom'
            )
          }}
        >
          CSV
        </ActionButton>
        {printButton}
      </AreaMenu>
      <div
        className={`${styles.report} min-h-0 min-w-0 flex-1 text-sm text-default`}
      >
        <div className={`${styles.scroll} h-full`}>
          <div className={`${styles.contents} mx-auto flex flex-col`}>
            {contents}
          </div>
        </div>
      </div>
      {printing &&
        createPortal(
          <article className={styles.printSheet}>
            <h1>Bill of Materials</h1>
            {source && <p>{printSource(source, project)}</p>}
            {contents}
          </article>,
          document.body
        )}
    </>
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
