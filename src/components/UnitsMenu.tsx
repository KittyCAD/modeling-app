import { useProjectEditingLocked } from '@src/lib/zookeeper/useProjectEditingLocked'
import { UnitsMenuView } from '@src/components/UnitsMenuView'
import { use, useEffect, useState } from 'react'
import toast from 'react-hot-toast'

import { changeDefaultUnits } from '@src/lang/wasm'
import { useSingletons } from '@src/lib/boot'
import { DEFAULT_DEFAULT_LENGTH_UNIT } from '@src/lib/constants'
import { err } from '@src/lib/trap'

export function UnitsMenu() {
  const { kclManager } = useSingletons()
  const editingLocked = useProjectEditingLocked()
  const wasmInstance = use(kclManager.wasmInstancePromise)
  const [fileSettings, setFileSettings] = useState(kclManager.fileSettings)
  const currentUnit =
    fileSettings.defaultLengthUnit ?? DEFAULT_DEFAULT_LENGTH_UNIT

  useEffect(() => {
    setFileSettings(kclManager.fileSettings)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- TODO: blanket-ignored fix me!
  }, [
    kclManager.fileSettings,
    kclManager.sceneInfra.baseUnitChange,
    kclManager.sceneInfra.camControls.cameraChange,
  ])

  return (
    <UnitsMenuView
      disabled={editingLocked}
      currentUnit={currentUnit}
      onUnitChange={(unit) => {
        if (kclManager.isProjectEditingLocked()) return
        const newCode = changeDefaultUnits(kclManager.code, unit, wasmInstance)
        if (err(newCode)) {
          toast.error(`Failed to set per-file units: ${newCode.message}`)
        } else {
          kclManager.updateCodeEditor(newCode, {
            shouldExecute: true,
            shouldResetCamera: true,
          })
          toast.success(`Updated per-file units to ${unit}.`)
        }
      }}
    />
  )
}
