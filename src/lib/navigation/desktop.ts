import { ZOO_STUDIO_PROTOCOL } from '@src/lib/constants'

/** The renderer owns decoding each component. Decoding the whole link here corrupts escaped file names and command arguments. */
export function desktopLaunchPath(link: string | undefined) {
  const prefix = ZOO_STUDIO_PROTOCOL + '://'
  if (!link?.startsWith(prefix)) return
  return '/' + link.slice(prefix.length).replace(/^\/+/, '')
}

export type Address = Pick<URL, 'pathname' | 'search' | 'hash'>

export function getDesktopHandoffUrl({ pathname, search, hash }: Address) {
  return `${ZOO_STUDIO_PROTOCOL}://${pathname.slice(1)}${search}${hash}`
}

/** Read the renderer's inner route without interpreting a web fragment as a desktop path. */
export function entryAddress(
  { pathname, search, hash }: Address,
  desktop: boolean
): Address {
  if (!desktop || (!hash.startsWith('#/') && !hash.startsWith('#?')))
    return { pathname, search, hash }
  const route = hash.startsWith('#?') ? '/' + hash.slice(1) : hash.slice(1)
  const fragment = route.indexOf('#')
  const path = fragment < 0 ? route : route.slice(0, fragment)
  const query = path.indexOf('?')
  return {
    pathname: query < 0 ? path : path.slice(0, query),
    search:
      query < 0 ? search : path.slice(query) === '?' ? '' : path.slice(query),
    hash: fragment < 0 ? '' : route.slice(fragment),
  }
}
