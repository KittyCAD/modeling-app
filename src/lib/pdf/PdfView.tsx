import { useSignals } from '@preact/signals-react/runtime'
import { ActionButton } from '@src/components/ActionButton'
import { browserSaveFile } from '@src/lib/browserSaveFile'
import type { EditorSurfaceProps } from '@src/lib/editors/registry/contract'
import fsZds from '@src/lib/fs-zds'
import { reportRejection } from '@src/lib/trap'

export default function PdfView({ editor }: EditorSurfaceProps) {
  useSignals()
  const src = editor.src.value
  const bytes = editor.binary?.value
  if (!src || !bytes) return null
  const name = fsZds.basename(src)
  return (
    <div className="m-auto flex flex-col items-center gap-3 p-4 text-center text-sm">
      <p className="break-all font-medium">{name}</p>
      <p className="text-2">Download this PDF to view or print it.</p>
      <ActionButton
        Element="button"
        type="button"
        variant="primary"
        onClick={() => {
          const file = new Blob([bytes.slice()], { type: 'application/pdf' })
          void browserSaveFile(file, name, 'pdf-download').catch(
            reportRejection
          )
        }}
      >
        Download PDF
      </ActionButton>
    </div>
  )
}
