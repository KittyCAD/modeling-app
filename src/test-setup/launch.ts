import { projectLaunch } from '@src/lib/cloudProjects/registry/launch'
import { commandLaunch } from '@src/lib/commandBar/registry/launch'
import { fileLaunch } from '@src/lib/projectSession/registry/launch'
import { promptLaunch } from '@src/lib/zookeeper/registry/launch'
import { launchInstructions } from '@src/lib/navigation/registry/launch'

export const testLaunches = launchInstructions([
  promptLaunch,
  commandLaunch,
  projectLaunch,
  fileLaunch,
])
