import type { GlobalWorkspace } from '../layout/model.ts'

export const homebase: GlobalWorkspace = {
  id: 'homebase', name: 'Homebase', scope: 'global',
  root: {
    kind: 'tabs', id: 'homebase-areas', active: 'cloud-libraries',
    children: [
      { kind: 'area', id: 'cloud-libraries', areaType: 'cloud-libraries' },
      { kind: 'area', id: 'recent-resources', areaType: 'recent-resources' },
      { kind: 'area', id: 'all-conversations', areaType: 'zookeeper' },
    ],
  },
}
