import type { DiagnosticJson, SceneSummary } from '@chanmeng666/archlang'
import type { ReadonlySignal } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import { ArchLang3D } from '@src/lib/archlang/ArchLang3D'
import type { archLangExecutorCapability } from '@src/lib/archlang/executor'
import type {
  CapabilityData,
  ExecutionResult,
} from '@src/lib/executors/registry/contract'

export const archLangViews = [
  { mode: 'plan', label: 'Plan' },
  { mode: '3d', label: '3D' },
  { mode: 'facts', label: 'Facts' },
  { mode: 'checks', label: 'Checks' },
] as const

type Mode = (typeof archLangViews)[number]['mode']
type ArchLangResult = CapabilityData<typeof archLangExecutorCapability>

export function ArchLangView({
  mode,
  result,
}: {
  mode: Mode
  result: ReadonlySignal<ExecutionResult<ArchLangResult>>
}) {
  useSignals()
  const { data, error, input, running, stale } = result.value

  if (running || stale) {
    return (
      <p className="p-4 text-sm" role="status">
        Compiling ArchLang...
      </p>
    )
  }
  if (error) {
    return (
      <p className="p-4 text-sm" role="alert">
        {error.message}
      </p>
    )
  }
  if (!data || !input) return null

  if (mode === 'checks' || !data.svg) {
    return <Checks diagnostics={data.diagnostics} />
  }
  if (mode === '3d') {
    return (
      <ArchLang3D
        source={input.contents}
        svg={data.svg}
        title={data.facts?.plan ?? 'Floor plan'}
      />
    )
  }
  if (mode === 'facts') {
    return data.facts?.ok && <Facts facts={data.facts} />
  }

  const pages = data.pages ?? [
    { level: undefined, name: undefined, svg: data.svg },
  ]
  return (
    <section aria-label="Floor plan" className="bg-2 flex-1 overflow-auto p-4">
      {pages.map(({ level, name, svg }) => {
        const storey =
          name ?? (level === undefined ? undefined : `Level ${level}`)
        return (
          <figure key={level ?? 'plan'} className="mx-auto mb-4 max-w-5xl">
            {storey && (
              <figcaption className="mb-2 text-sm">{storey}</figcaption>
            )}
            {/* Render user-authored SVG in the browser's image context. */}
            <img
              className="w-full bg-white"
              alt={
                storey
                  ? `Floor plan, ${storey}`
                  : data.facts?.caption || 'Floor plan'
              }
              src={`data:image/svg+xml,${encodeURIComponent(svg)}`}
            />
          </figure>
        )
      })}
    </section>
  )
}

function Facts({ facts }: { facts: SceneSummary }) {
  const levels = facts.levels ?? [facts]
  const area =
    facts.totals.floor_area_all_levels_m2 ?? facts.totals.floor_area_m2
  return (
    <section
      aria-label="Plan facts"
      className="flex-1 overflow-auto p-4 text-sm"
    >
      <h2 className="mb-1 text-base font-semibold">{facts.plan}</h2>
      <p className="mb-4">Total floor area: {area} m²</p>
      {levels.map((level) => {
        const storey =
          'level' in level ? (level.name ?? `Level ${level.level}`) : undefined
        return (
          <table
            key={'level' in level ? level.level : 'plan'}
            className="mb-4 w-full text-left"
          >
            {storey && (
              <caption className="mb-2 text-left font-semibold">
                {storey}
              </caption>
            )}
            <thead className="bg-2">
              <tr>
                <th className="p-2" scope="col">
                  Room
                </th>
                <th className="p-2" scope="col">
                  Use
                </th>
                <th className="p-2 text-right" scope="col">
                  Floor area (m²)
                </th>
                <th className="p-2 text-right" scope="col">
                  Net area (m²)
                </th>
              </tr>
            </thead>
            <tbody>
              {level.rooms.map((room) => (
                <tr key={room.id} className="b-4 border-b">
                  <th className="p-2 font-normal" scope="row">
                    {room.label ?? room.id}
                  </th>
                  <td className="p-2">{room.uses.join(', ')}</td>
                  <td className="p-2 text-right tabular-nums">
                    {room.area_m2}
                  </td>
                  <td className="p-2 text-right tabular-nums">
                    {room.net_area_m2 ?? '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )
      })}
    </section>
  )
}

function Checks({ diagnostics }: { diagnostics: DiagnosticJson[] }) {
  return (
    <section
      aria-label="ArchLang checks"
      className="flex-1 overflow-auto p-4 text-sm"
    >
      {diagnostics.length === 0 ? (
        <p>No compiler errors or check warnings.</p>
      ) : (
        <ul className="space-y-3">
          {diagnostics.map((diagnostic, index) => (
            <li key={index} className="b-4 border-b pb-3">
              <div className="text-2 mb-1 text-xs">
                {diagnostic.severity === 'error' ? 'Error' : 'Warning'}
                {diagnostic.code && ` · ${diagnostic.code}`}
                {diagnostic.level !== undefined &&
                  ` · Level ${diagnostic.level}`}
                {diagnostic.line &&
                  ` · Line ${diagnostic.line}, column ${diagnostic.col}`}
              </div>
              <p>{diagnostic.message}</p>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
