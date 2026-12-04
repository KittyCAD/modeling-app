import { SaveStatusHeaderItem } from '@src/components/SaveStatusHeaderItem'
import { appHeaderStartItemsFacet } from '@src/registry/contracts/appHeader'
import { contribute } from 'plankton'

export default contribute(appHeaderStartItemsFacet, () => ({
  id: 'file-save-status',
  order: 20,
  Component: SaveStatusHeaderItem,
}))
