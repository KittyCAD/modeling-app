import { signal } from '@preact/signals-core'
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { EngineHealthItem } from '@src/lib/kcl/modeling/EngineHealthItem'
import { observeEngineHealth } from '@src/lib/engineConnection/health'
import { EngineConnectionEvents } from '@src/lib/engineConnection/utils'

afterEach(cleanup)
function scene(presentation: 'streamed' | 'local') {
  const connection = Object.assign(new EventTarget(), {
    webrtc: presentation === 'streamed',
    connected: true,
  })
  const health = observeEngineHealth(
    Object.assign(new EventTarget(), { connection, isReady: true })
  )
  return {
    resource: { engineHealth: health.state, presentation },
    connection,
    dispose: health.dispose,
  }
}
it('shows diagnostics for each view, and follows reconnects and renderer changes', () => {
  const streamed = scene('streamed')
  const local = scene('local')
  const resource = signal<typeof streamed.resource | undefined>(
    streamed.resource
  )
  const sibling = signal(local.resource)
  try {
    render(
      <>
        <section aria-label="First view">
          <EngineHealthItem context={{ session: { resource } }} />
        </section>
        <section aria-label="Second view">
          <EngineHealthItem context={{ session: { resource: sibling } }} />
        </section>
      </>
    )
    const first = within(screen.getByRole('region', { name: 'First view' }))
    const second = within(screen.getByRole('region', { name: 'Second view' }))
    fireEvent.click(first.getByRole('button', { name: /Engine health/ }))
    expect(first.getByText('ICE')).toBeTruthy()
    expect(first.getByText('WebRTC')).toBeTruthy()
    fireEvent.click(second.getByRole('button', { name: /Engine health/ }))
    expect(second.getByText('WebSocket')).toBeTruthy()
    expect(second.queryByText('ICE')).toBeNull()
    act(() => {
      streamed.connection.dispatchEvent(
        new Event(EngineConnectionEvents.Closed)
      )
    })
    expect(
      first.getByRole('button', { name: /Engine health \(Offline\)/ })
    ).toBeTruthy()
    expect(
      second.getByRole('button', { name: /Engine health \(Strong\)/ })
    ).toBeTruthy()
    act(() => {
      resource.value = local.resource
    })
    expect(
      first.getByRole('button', { name: /Engine health \(Strong\)/ })
    ).toBeTruthy()
    expect(first.queryByText('ICE')).toBeNull()
    act(() => {
      resource.value = undefined
    })
    expect(first.queryByRole('button')).toBeNull()
  } finally {
    streamed.dispose()
    local.dispose()
  }
})
