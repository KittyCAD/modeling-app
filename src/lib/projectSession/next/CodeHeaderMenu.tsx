import { Menu } from '@headlessui/react'
import { useSignals } from '@preact/signals-react/runtime'
import { HeaderMenu } from '@src/components/layout/Panel/HeaderMenu'
import { CustomIcon } from '@src/components/CustomIcon'
import { useApp } from '@src/lib/boot'
import { selectCommand } from '@src/lib/commandUtils'
import { formatterFor } from '@src/lib/editors/format'
import type { EditorView } from '@codemirror/view'
import type { Editor } from '@src/lib/editors/registry/contract'
import { openExternalBrowserIfDesktop } from '@src/lib/openWindow'
import { withSiteBaseURL } from '@src/lib/withBaseURL'
import toast from 'react-hot-toast'

function DocsLink({ label, path }: { label: string; path: string }) {
  return (
    <Menu.Item>
      <a
        className="menuButton"
        href={withSiteBaseURL(path)}
        target="_blank"
        rel="noopener noreferrer"
        onClick={openExternalBrowserIfDesktop()}
      >
        <span>{label}</span>
        <small>
          zoo.dev
          <CustomIcon
            name="link"
            className="inline-block ml-1 text-align-top w-3 h-3"
          />
        </small>
      </a>
    </Menu.Item>
  )
}

export function CodeHeaderMenu({
  editor,
  view,
}: {
  editor: Editor
  view?: EditorView
}) {
  useSignals()
  const { commands } = useApp()
  const format = view && formatterFor(view).value
  const kcl = editor.classification.value?.languageId === 'kcl'
  async function copyCode() {
    try {
      await navigator.clipboard.writeText(editor.contents.peek())
      toast.success("Copied current file's code to clipboard.")
    } catch {
      toast.error('Failed to copy code to clipboard.')
    }
  }
  return (
    <HeaderMenu buttonLabel="Code Editor menu">
      {format && view && (
        <Menu.Item disabled={editor.readOnly.value}>
          <button
            type="button"
            className="menuButton"
            onClick={() => format(view)}
          >
            Format code
          </button>
        </Menu.Item>
      )}
      <Menu.Item>
        <button
          type="button"
          className="menuButton"
          onClick={() => void copyCode()}
        >
          Copy code
        </button>
      </Menu.Item>
      {kcl && <DocsLink label="Read the KCL docs" path="/docs/kcl-lang" />}
      {kcl && (
        <DocsLink label="Read the KCL Book" path="/docs/kcl-book/intro.html" />
      )}
      <Menu.Item>
        <button
          type="button"
          className="menuButton"
          onClick={() =>
            selectCommand(commands, {
              name: 'add-kcl-file-to-project',
              groupId: 'application',
            })
          }
        >
          Add file to project
        </button>
      </Menu.Item>
      {kcl && <DocsLink label="View all samples" path="/docs/kcl-samples" />}
    </HeaderMenu>
  )
}
