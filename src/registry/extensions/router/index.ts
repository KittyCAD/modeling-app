import { signal } from '@preact/signals-core'
import {
  type RouterRegistryService,
  type RouterRuntimeValues,
  routerService,
} from '@src/registry/contracts/router'
import { factory as defineFactory, provide, type Factory } from 'plankton'
import {
  parsePath,
  type Location,
  type NavigateFunction,
  type NavigateOptions,
  type To,
} from 'react-router-dom'

const initialLocation: Location = {
  pathname: '/',
  search: '',
  hash: '',
  state: null,
  key: 'default',
}

export const createRouterRegistryService = (
  initial: Location = initialLocation
): RouterRegistryService => {
  const location = signal<Location>(initial)
  const isReady = signal(false)
  let activeNavigate: NavigateFunction | undefined
  const navigate: NavigateFunction = (
    to: To | number,
    options?: NavigateOptions
  ) => {
    if (activeNavigate)
      return typeof to === 'number'
        ? activeNavigate(to)
        : activeNavigate(to, options)
    if (typeof to === 'number') return
    const path = typeof to === 'string' ? parsePath(to) : to
    location.value = {
      pathname: path.pathname ?? location.peek().pathname,
      search: path.search ?? '',
      hash: path.hash ?? '',
      key: crypto.randomUUID(),
      state: options?.state ?? null,
    }
  }
  const resetNavigate = (navigateToReset: NavigateFunction) => {
    if (activeNavigate !== navigateToReset) {
      return
    }

    activeNavigate = undefined
    isReady.value = false
  }

  const serviceImpl: RouterRegistryService = {
    location,
    isReady,
    navigate,
    getLocation: () => location.value,
    setLocation: (nextLocation) => {
      location.value = nextLocation
    },
    setNavigate: (nextNavigate) => {
      activeNavigate = nextNavigate
      isReady.value = true

      return () => resetNavigate(nextNavigate)
    },
    seed: (values: RouterRuntimeValues) => {
      serviceImpl.setLocation(values.location)
      return serviceImpl.setNavigate(values.navigate)
    },
    reset: () => {
      location.value = initial
      activeNavigate = undefined
      isReady.value = false
    },
  }

  return serviceImpl
}
export const routerExtension = defineFactory({
  key: 'router-extension',
  create: () => {
    const serviceImpl = createRouterRegistryService()

    return {
      items: [provide(routerService, serviceImpl)],
      dispose: serviceImpl.reset,
    }
  },
}) satisfies Factory
export default [routerExtension]
