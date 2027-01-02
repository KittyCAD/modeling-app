import { pathInput } from '@src/lib/homeProjects/PathControl'
import { composerInputsFacet } from '@src/lib/composer/registry/contract'
import { contribute } from 'plankton'

export default [contribute(composerInputsFacet, () => pathInput)]
