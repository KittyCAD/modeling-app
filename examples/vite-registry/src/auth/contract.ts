import type { ReadonlySignal } from '@preact/signals-core'
import { facet, service } from '../core/architecture.ts'

export interface Identity {
  readonly provider: string
  readonly id: string
  readonly name: string
  readonly email?: string
}

export interface IdentitySession {
  readonly identity: Identity
  request?: (path: string, signal: AbortSignal) => Promise<Response>
  openModeling?: (version: string | undefined, signal: AbortSignal) => WebSocket
  openConversation?: (id: string, signal: AbortSignal) => WebSocket
  revoke: () => Promise<void>
}

export interface IdentityChallenge {
  readonly verificationUrl: string
  readonly code: string
  complete: (signal: AbortSignal) => Promise<IdentitySession>
}

export interface IdentityProvider {
  readonly id: string
  readonly label: string
  begin: (signal: AbortSignal) => Promise<IdentityChallenge>
}

export type AuthState =
  | { readonly status: 'signed-out'; readonly error?: string }
  | { readonly status: 'starting'; readonly providerLabel: string }
  | { readonly status: 'waiting'; readonly providerLabel: string; readonly code: string; readonly verificationUrl: string }
  | { readonly status: 'signed-in'; readonly identity: Identity }

export interface AuthService {
  readonly state: ReadonlySignal<AuthState>
  signIn: (provider: IdentityProvider) => Promise<void>
  cancel: () => void
  signOut: () => Promise<void>
  request: (provider: string, path: string, signal: AbortSignal) => Promise<Response>
  openModeling: (version: string | undefined, signal: AbortSignal) => WebSocket
  openConversation: (id: string, signal: AbortSignal) => WebSocket
}

export const authService = service<AuthService>('Auth')
export const identityProviders = facet((providers: readonly IdentityProvider[]) => providers)
