import { homeAreas } from '@src/lib/home/registry/areas'
import { apiAreas } from '@src/lib/apiAccount/registry/areas'
import { projectFilesArea } from '@src/lib/projectExplorer/registry/area'
import { zookeeperArea } from '@src/lib/zookeeper/registry/area'
export const builtInAreas = [
  ...homeAreas,
  ...apiAreas,
  projectFilesArea,
  zookeeperArea,
]
