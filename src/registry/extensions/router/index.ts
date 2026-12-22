import { signal } from '@preact/signals-core'
import {
  type RouterRegistryService,
  type RouterRuntimeValues,
  routerService,
} from '@src/registry/contracts/router'
import { factory as defineFactory, provide, type Factory } from 'plankton'
import {
  entryFor,
  type Entry,
  type Navigate,
  type NavigationOptions,
  type Destination,
} from '@src/lib/navigation/entry'

const initialLocation: Entry = {
  pathname: '/',
  search: '',
  hash: '',
  state: null,
  key: 'default',
}

export const createRouterRegistryService = (
  initial: Entry = initialLocation
): RouterRegistryService => {
  const location = signal<Entry>(initial)
  const isReady = signal(false)
  let activeNavigate: Navigate | undefined
  const navigate: Navigate = (
    to: Destination | number,
    options?: NavigationOptions
  ) => {
    if (activeNavigate)
      return typeof to === 'number'
        ? activeNavigate(to)
        : activeNavigate(to, options)
    if (typeof to === 'number') return
    location.value = entryFor(to, location.peek(), options?.state)
  }
  const resetNavigate = (navigateToReset: Navigate) => {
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
