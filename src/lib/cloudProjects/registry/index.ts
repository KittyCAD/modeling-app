import { launchFacet } from '@src/lib/navigation/registry/launch'
import { projectLaunch } from '@src/lib/cloudProjects/registry/launch'
import { contribute } from 'plankton'
import { scopeAddressFacet } from '@src/lib/workspaces/registry/scopeAddresses'
import { cloudAddress } from '@src/lib/cloudProjects/registry/cloudAddress'
import { cloudProjectsExtension } from '@src/lib/cloudProjects/registry/extension'
import library from '@src/lib/cloudProjects/registry/library'
import nextSession from '@src/lib/cloudProjects/registry/nextSession'
import { cloudProjectPollingExtension } from '@src/lib/cloudProjects/registry/polling'
import { cloudProjectSessionExtension } from '@src/lib/cloudProjects/registry/session'
export default [
  contribute(launchFacet, () => projectLaunch),
  contribute(scopeAddressFacet, () => cloudAddress),
  nextSession,
  cloudProjectsExtension,
  cloudProjectSessionExtension,
  cloudProjectPollingExtension,
  library,
]
