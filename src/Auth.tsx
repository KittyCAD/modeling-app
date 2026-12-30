import Loading from '@src/components/Loading'
import { ApiOverrideRecovery } from '@src/lib/auth/ApiOverrideRecovery'
import { useApp } from '@src/lib/boot'

// Wrapper around protected routes, used in src/Router.tsx
export const Auth = ({ children }: React.PropsWithChildren) => {
  const { auth } = useApp()
  const authState = auth.useAuthState()
  const isLoggingIn = authState.matches('checkIfLoggedIn')

  return isLoggingIn ? (
    <Loading
      className="h-screen w-screen"
      slowConnectionAction={<ApiOverrideRecovery />}
    >
      <span data-testid="initial-load">Loading Design Studio...</span>
    </Loading>
  ) : (
    <>{children}</>
  )
}
