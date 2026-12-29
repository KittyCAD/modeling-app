import {
  Component,
  createContext,
  isValidElement,
  useContext,
  useDeferredValue,
  type ReactNode,
  type ComponentProps,
} from 'react'
import { useSignals } from '@preact/signals-react/runtime'
import { reportRejection } from '@src/lib/trap'
import type { Navigation, Presentation } from '@src/lib/navigation/navigation'
import type { NavigationOptions, Destination } from '@src/lib/navigation/entry'

const Context = createContext<
  | (Presentation & Pick<Navigation, 'navigate' | 'href' | 'externalLink'>)
  | undefined
>(undefined)
export function useNavigation() {
  const current = useContext(Context)
  // eslint-disable-next-line suggest-no-throw/suggest-no-throw -- A navigation consumer requires an application host.
  if (!current) throw new Error('Missing navigation host')
  return current
}

export type LinkProps = Omit<ComponentProps<'a'>, 'href'> &
  NavigationOptions & { to: Destination }

/** Preserve native link behavior for external addresses, downloads and modified clicks. */
export function Link({
  to,
  replace,
  state,
  onClick,
  children,
  ...props
}: LinkProps) {
  useSignals()
  const { navigate, href } = useNavigation()
  const external =
    typeof to === 'string' && /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(to)
  return (
    <a
      {...props}
      href={external ? to : href(to)}
      onClick={(event) => {
        onClick?.(event)
        if (
          event.defaultPrevented ||
          external ||
          props.download != null ||
          event.button !== 0 ||
          event.metaKey ||
          event.ctrlKey ||
          event.altKey ||
          event.shiftKey ||
          (props.target && props.target !== '_self')
        )
          return
        event.preventDefault()
        void Promise.resolve(navigate(to, { replace, state })).catch(
          reportRejection
        )
      }}
    >
      {children}
    </a>
  )
}

type FailureView = (error: unknown) => ReactNode
class ScreenBoundary extends Component<
  { children: ReactNode; entryKey: string; fallback: FailureView },
  { key: string; failure?: { error: unknown } }
> {
  state: { key: string; failure?: { error: unknown } } = {
    key: this.props.entryKey,
  }
  static getDerivedStateFromError(error: unknown) {
    return { failure: { error } }
  }
  static getDerivedStateFromProps(
    props: { entryKey: string },
    state: { key: string }
  ) {
    return props.entryKey !== state.key
      ? { key: props.entryKey, failure: undefined }
      : null
  }
  render() {
    return this.state.failure
      ? this.props.fallback(this.state.failure.error)
      : this.props.children
  }
}

export function NavigationView({
  navigation,
  layout,
  renderError,
}: {
  navigation: Navigation
  layout?: (view: ReactNode) => ReactNode
  renderError?: FailureView
}) {
  useSignals()
  const current = navigation.presentation.value
  const deferred = useDeferredValue(current)
  // A mounted shell must receive its new props alongside the live selection.
  // When replacing it, keep the outgoing view visible if the next one suspends.
  const sameView =
    isValidElement(current?.view) &&
    isValidElement(deferred?.view) &&
    current.view.type === deferred.view.type &&
    current.view.key === deferred.view.key
  const screen = sameView || !deferred ? current : deferred
  if (!screen) return null
  const { entry, view, failure } = screen
  const content = renderError ? (
    <ScreenBoundary entryKey={entry.key} fallback={renderError}>
      {failure ? renderError(failure.error) : view}
    </ScreenBoundary>
  ) : (
    view
  )
  return (
    <Context.Provider
      value={{
        ...screen,
        navigate: navigation.navigate,
        href: navigation.href,
        externalLink: navigation.externalLink,
      }}
    >
      {layout ? layout(content) : content}
    </Context.Provider>
  )
}
