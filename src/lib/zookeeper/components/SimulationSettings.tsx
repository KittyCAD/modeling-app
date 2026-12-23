import { useEffect, useState } from 'react'
import {
  loadSimulationPreference,
  onSimulationPreference,
  saveSimulationPreference,
  type Preference,
} from '@src/lib/zookeeper/simulationConsent'

export function SimulationSettings({
  accountId,
  token,
}: {
  accountId: string
  token: string
}) {
  const [permission, setPermission] = useState<Preference>()
  const [saving, setSaving] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [saveError, setSaveError] = useState('')
  const error = loadError || saveError
  useEffect(() => {
    if (saving) return
    let generation = 0
    function refresh() {
      const request = ++generation
      void loadSimulationPreference(token).then((result) => {
        if (request !== generation) return
        if (result instanceof Error) {
          setPermission(undefined)
          setLoadError(result.message)
        } else {
          setLoadError('')
          setPermission(result)
        }
      })
    }
    refresh()
    window.addEventListener('focus', refresh)
    const unsubscribe = onSimulationPreference(accountId, (saved) => {
      generation++
      setLoadError('')
      setSaveError('')
      setPermission(saved)
    })
    return () => {
      generation++
      window.removeEventListener('focus', refresh)
      unsubscribe()
    }
  }, [accountId, token, saving])

  function save(choice: string) {
    if (choice !== 'ask' && choice !== 'always_allow' && choice !== 'never')
      return
    setSaving(true)
    setSaveError('')
    void saveSimulationPreference(accountId, token, choice).then((result) => {
      if (result instanceof Error) setSaveError(result.message)
      else setPermission(result)
      setSaving(false)
    })
  }
  return (
    <section id="zookeeperSimulations" className="flex flex-col gap-2">
      <label className="flex flex-wrap items-center justify-between gap-2">
        Simulation permissions
        <select
          className="rounded-md border b-4 bg-default px-2 py-1.5 text-default"
          disabled={!permission || saving}
          value={permission ?? ''}
          onChange={(event) => save(event.target.value)}
        >
          {!permission && (
            <option value="">{error ? 'Unavailable' : 'Loading...'}</option>
          )}
          <option value="ask">Ask every time</option>
          <option value="always_allow">Always Allow</option>
          <option value="never">Never</option>
        </select>
      </label>
      <p className="text-xs text-2">
        Simulations use credits. This setting applies to your account across all
        projects and devices. You can always view saved results.
      </p>
      {error && <p role="alert">{error}</p>}
    </section>
  )
}
