import { SaveStatusHeaderItem } from '@src/components/SaveStatusHeaderItem'
import { appHeaderStartItemsFacet } from '@src/registry/contracts/appHeader'
import { AppContext } from '@src/lib/appContext'
import { contribute } from 'plankton'
import { createElement, useContext } from 'react'

function LegacySaveStatusHeaderItem() {
  const registry = useContext(AppContext)?.registry
  return registry ? createElement(SaveStatusHeaderItem, { registry }) : null
}

export default contribute(appHeaderStartItemsFacet, () => ({
  id: 'file-save-status',
  order: 20,
  Component: LegacySaveStatusHeaderItem,
}))
