import { signal } from '@preact/signals-core'
import { editorReadOnlyPoliciesFacet } from '@src/lib/editors/registry/contract'
import type { FileOperationsMount } from '@src/lib/fileSystem/mounts'
import fsZds from '@src/lib/fs-zds'
import {
  type VersionHistoryContribution,
  versionHistorySourcesFacet,
} from '@src/lib/versionControl/registry/contract'
import { fileOperationsMountsFacet } from '@src/registry/contracts/fileOperations'
import { contribute } from 'plankton'

export function versionHistoryProvider(
  provider: VersionHistoryContribution,
  mount: FileOperationsMount
) {
  return [
    contribute(versionHistorySourcesFacet, () => provider),
    contribute(fileOperationsMountsFacet, () => mount),
    contribute(editorReadOnlyPoliciesFacet, () => ({
      id: provider.id + '.saved-version',
      matches: ({ src }) => src.startsWith(mount.root + fsZds.sep),
      readOnly: signal(true),
    })),
  ]
}
