import { useSignals } from '@preact/signals-react/runtime'
import { useMemo } from 'react'
import { PublishProjectButton } from '@src/components/PublishButton'
import { modelingViewContextsService } from '@src/lib/kcl/registry/contract'
import { getRelativePathIfContained } from '@src/lib/paths'
import { editorSaveService } from '@src/lib/save/registry/contract'
import type { EditorViewInstance } from '@src/lib/editors/registry/contract'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import type { App } from '@src/lib/app'
import { wasmPromiseFacet } from '@src/registry/contracts/wasm'

export function ProjectPublishHeaderItem({
  app,
  session,
  instance,
}: {
  app: App
  session: OpenProjectSession
  instance?: EditorViewInstance
}) {
  useSignals()
  const { contents, metadata, storage } = session.project.value
  const project = useMemo(
    () => ({ path: contents.path, name: contents.name, title: metadata.title }),
    [contents.path, contents.name, metadata.title]
  )
  const editor = instance?.editor
  const model =
    instance &&
    app.registry.optional(modelingViewContextsService)?.value.get(instance)
  const runtime = model?.session.resource.value?.runtime
  const execution = model?.viewExecution.state.value
  const ast = runtime?.ast.value
  const path = editor?.src.value
  const save = app.registry.optional(editorSaveService)
  const wasm = app.registry.observe(wasmPromiseFacet).value
  if (!wasm) return null
  return (
    <PublishProjectButton
      key={path ?? project.path}
      app={app}
      project={project}
      cloudId={storage?.projectId}
      isCloud={storage?.type === 'cloud'}
      projectLifetime={session.signal}
      source={{
        ready: Boolean(
          path &&
            save &&
            ast?.body.length &&
            !runtime?.failed.value &&
            !execution?.error &&
            !execution?.stale &&
            metadata.readWriteAccess &&
            !editor?.readOnly.value &&
            getRelativePathIfContained(project.path, path)
        ),
        wasm,
        signal: editor?.signal,
        save: async () => {
          const currentPath = editor?.src.peek()
          if (
            !editor ||
            !save ||
            !currentPath ||
            currentPath !== path ||
            !getRelativePathIfContained(project.path, currentPath) ||
            model?.viewExecution.state.peek().stale ||
            editor.readOnly.peek() ||
            !session.project.peek().metadata.readWriteAccess
          )
            return new Error('The active file is unavailable for publishing.')
          const contents = editor.contents.peek()
          const error = await save.save(editor)
          if (error) return error
          if (
            editor.src.peek() !== currentPath ||
            editor.contents.peek() !== contents
          )
            return new Error(
              'The active file changed while preparing to publish.'
            )
          return { path: currentPath, contents }
        },
      }}
    />
  )
}
