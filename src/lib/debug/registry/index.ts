import { debugPreferences } from '@src/lib/debug/registry/preferences'
import { settingsFacet } from '@src/lib/settings/registry/contract'
import { contribute } from 'plankton'
export default [contribute(settingsFacet, () => debugPreferences)]
