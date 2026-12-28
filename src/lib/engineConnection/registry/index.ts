import { engineConnectionPreferences } from '@src/lib/engineConnection/registry/preferences'
import { settingsFacet } from '@src/lib/settings/registry/contract'
import { contribute } from 'plankton'
import connection from '@src/lib/engineConnection/registry/extension'
export default [
  contribute(settingsFacet, () => engineConnectionPreferences),
  connection,
]
