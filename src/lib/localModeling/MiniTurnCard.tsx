import type { MiniTurn } from '@src/lib/localModeling/history'

export function MiniTurnCard({ turn }: { turn: MiniTurn }) {
  return (
    <section
      aria-label="Mini local turn"
      className="mx-auto flex w-full max-w-3xl flex-col gap-3 px-3 py-3 text-sm"
      data-testid="mini-local-turn"
    >
      <div className="flex items-center justify-between text-xs text-2">
        <span>Mini · local</span>
        <time dateTime={new Date(turn.at).toISOString()}>
          {new Date(turn.at).toLocaleTimeString()}
        </time>
      </div>
      <div className="flex justify-end">
        <p className="max-w-[85%] whitespace-pre-wrap rounded-xl bg-2 px-3 py-2">
          {turn.request}
        </p>
      </div>
      <div className="flex justify-start">
        <div className="max-w-[85%] rounded-xl bg-2 px-3 py-2">
          <p className="mb-1 text-xs text-2">
            {turn.status === 'applied' ? 'Model updated' : 'No edit applied'}
          </p>
          <p className="whitespace-pre-wrap">{turn.message}</p>
        </div>
      </div>
    </section>
  )
}
