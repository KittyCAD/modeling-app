import { rust } from '@codemirror/lang-rust'
import { editorSourceHighlight } from '@src/editor/plugins/theme'
import {
  codeEditorsExtensionFacet,
  editorLanguagesFacet,
} from '@src/lib/editors/registry/contract'
import { withProjectShellFeature } from '@src/lib/projectSession/next/feature'
import { contribute } from 'plankton'

export default withProjectShellFeature(
  [
    contribute(editorLanguagesFacet, () => ({
      id: 'rust',
      matches: '.rs',
      mediaType: 'text/x-rust',
    })),
    contribute(codeEditorsExtensionFacet, () => ({
      id: 'editors.rust',
      matches: ({ languageId }) => languageId === 'rust',
      extensions: [rust(), editorSourceHighlight],
    })),
  ],
  'rust'
)
