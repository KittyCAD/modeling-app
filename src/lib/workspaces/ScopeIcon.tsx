import kitt from '@public/kitt-8bit-winking.svg?url'
import { posix } from '@chainner/node-path'
import { importFileExtensions } from '@src/lang/wasmFileExtensions'
import { projectFileIcon } from '@src/lib/projectExplorer/fileIcon'
import { wasmPromiseFacet } from '@src/registry/contracts/wasm'
import { useEffect, useState } from 'react'
import { useSignals } from '@preact/signals-react/runtime'
import { CustomIcon } from '@src/components/CustomIcon'
import { useApp } from '@src/lib/boot'
import { reportRejection } from '@src/lib/trap'
import type { WorkspaceTab } from '@src/lib/workspaces/tabs'

function tabIcon(tab: WorkspaceTab, importExtensions: string[]) {
  if (tab.scope === 'global') return 'layout'
  if (tab.scope === 'project') return 'folder'
  return projectFileIcon(posix.basename(tab.file ?? ''), importExtensions)
}

export function ScopeIcon({ tab }: { tab: WorkspaceTab }) {
  const app = useApp()
  useSignals()
  const wasm = app.registry.observe(wasmPromiseFacet).value
  const [importExtensions, setImportExtensions] = useState<string[]>([])
  // Keep the tab strip usable while the model import formats load.
  useEffect(() => {
    let current = true
    if (!wasm) setImportExtensions([])
    void wasm
      ?.then((module) => {
        if (current) setImportExtensions(importFileExtensions(module))
      })
      .catch(reportRejection)
    return () => {
      current = false
    }
  }, [wasm])
  const name = tabIcon(tab, importExtensions)
  const [clicks, setClicks] = useState(0)
  const icon = (
    <CustomIcon
      name={name}
      aria-hidden
      className="h-4 w-4 shrink-0 text-primary"
    />
  )
  if (name !== 'fileBox') return icon
  if (clicks >= 10) {
    return (
      <img
        src={kitt}
        alt=""
        title="Kitt"
        draggable={false}
        className="h-5 w-4 shrink-0 object-contain"
      />
    )
  }
  return (
    <span
      aria-hidden
      className="flex shrink-0"
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
          return
        setClicks((count) => count + 1)
      }}
    >
      {icon}
    </span>
  )
}
