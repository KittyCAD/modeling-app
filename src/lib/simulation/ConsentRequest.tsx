import type { Offer } from '@src/lib/simulation/consent'
export function ConsentRequest({ name, summary, choose }: Offer) {
  return (
    <section className="rounded-lg border b-4 p-3 text-sm">
      <strong>Allow simulation in {name}?</strong>
      <p>{summary}</p>
      <p>
        Simulations use credits. Always Allow and Never apply to all projects on
        this account.
      </p>
      <div className="flex flex-wrap gap-2">
        <button onClick={() => choose('allow_once')}>Allow Once</button>
        <button onClick={() => choose('always_allow')}>Always Allow</button>
        <button onClick={() => choose('never')}>Never</button>
        <button onClick={() => choose()}>Decline</button>
      </div>
    </section>
  )
}
