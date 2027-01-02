import { useEffect, useState } from 'react'
import {
  loadSimulationPreference,
  type SimulationPreferences,
  type SavedPreference,
} from '@src/lib/simulation/simulationPreference'

export function SimulationSettings({
  accountId,
  preferences,
  token,
}: {
  preferences: SimulationPreferences
  accountId: string
  token: string
}) {
  const [saved, setSaved] = useState<SavedPreference>()
  const permission = saved?.permission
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
          setSaved(undefined)
          setLoadError(result.message)
        } else {
          setLoadError('')
          setSaved(result)
        }
      })
    }
    refresh()
    const unsubscribe = preferences.subscribe(
      accountId,
      (updated) => {
        generation++
        setLoadError('')
        setSaveError('')
        setSaved(updated)
      },
      refresh
    )
    return () => {
      generation++
      unsubscribe()
    }
  }, [accountId, token, saving, preferences])

  function save(choice: string) {
    if (!saved) return
    if (choice !== 'ask' && choice !== 'always_allow' && choice !== 'never')
      return
    setSaving(true)
    setSaveError('')
    void preferences.save(accountId, token, choice, saved).then((result) => {
      if (result instanceof Error) setSaveError(result.message)
      else setSaved(result)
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
