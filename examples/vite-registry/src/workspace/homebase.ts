import type { GlobalWorkspace } from '../layout/model.ts'

export const homebase: GlobalWorkspace = {
  id: 'homebase', name: 'Homebase', scope: 'global',
  root: { kind: 'area', id: 'cloud-libraries', areaType: 'cloud-libraries' },
}
