import { stepSnapshot, version } from '@src/lib/step/snapshot'
import { contribute, factory } from 'plankton'
import {
  editorReadOnlyPoliciesFacet,
  observations as editorInputs,
} from '@src/lib/editors/registry/contract'
import {
  defineExecutorCapability,
  executorCapabilityFacet,
} from '@src/lib/executors/registry/contract'
import fsZds from '@src/lib/fs-zds'
import { sceneFactory } from '@src/lib/kcl/registry/scene'
import { getRelativePathIfContained } from '@src/lib/paths'
import { sceneSourcesFacet } from '@src/lib/viewer/registry/contract'
import { workspaceDefinitionsFacet } from '@src/lib/workspaces/registry/contract'
import { area, withFiles } from '@src/lib/workspaces/presets'

const extensions = ['.step', '.stp']
const matches = ({ src }: { src: string }) =>
  extensions.includes(fsZds.extname(src).toLowerCase())

export default factory({
  key: 'step.preview',
  dependencies: { openScene: sceneFactory, editors: editorInputs },
  create: ({ openScene, editors }) => {
    const capability = defineExecutorCapability({
      id: 'step.preview',
      matches,
      revision: ({ editor }) =>
        editors.editorsService.current.value?.openingFor(editor)?.project.value
          .contents,
      async execute(_contents, { editor, src, signal }) {
        const owner = () =>
          editors.editorsService.current.peek()?.openingFor(editor)
        const opening = owner()
        const tree = opening?.project.peek().contents
        const path = tree && getRelativePathIfContained(tree.path, src)
        if (!opening || !tree || !path)
          return new Error('Open a project STEP file to preview it.')
        const cancelled = () =>
          signal.aborted ||
          opening.signal.aborted ||
          owner() !== opening ||
          editor.src.peek() !== src ||
          opening.project.peek().contents !== tree
        if (cancelled()) return new Error('STEP preview was cancelled.')
        try {
          const bytes = await opening.files.readBytes(path)
          if (cancelled()) return new Error('STEP preview was cancelled.')
          return { sources: stepSnapshot(bytes, 'mesh') }
        } catch (cause) {
          return new Error('Unable to read the STEP file.', { cause })
        }
      },
    })
    return {
      items: [
        contribute(executorCapabilityFacet, () => capability),
        contribute(sceneSourcesFacet, () => ({
          id: 'step',
          matches,
          open: (host) => openScene(host, capability, version),
        })),
        contribute(editorReadOnlyPoliciesFacet, () => ({
          id: 'step.preview',
          matches,
          readOnly: () => true,
        })),
        contribute(workspaceDefinitionsFacet, () => ({
          workspace: {
            id: 'step.preview',
            label: '3D Viewer',
            defaultScope: 'file' as const,
            defaultVersion: 1,
            layout: withFiles({
              kind: 'split',
              id: 'step-content',
              direction: 'vertical',
              sizes: [70, 30],
              // Code also hosts the action to import this preview into the last KCL file.
              children: [
                area('viewer', 'file'),
                area('codeEditor', 'file', 'editors.code'),
              ],
            }),
            fileRules: extensions.map((extension) => ({
              kind: 'extension' as const,
              extension,
            })),
          },
        })),
      ],
    }
  },
})
