import type { ReactNode } from 'react'

export function ZookeeperNotice({
  title,
  description,
  error = false,
  role,
  children,
}: {
  title: string
  description?: string
  error?: boolean
  role: 'alert' | 'status'
  children: ReactNode
}) {
  return (
    <div
      className={`m-3 flex flex-col gap-3 rounded-xl border bg-2 p-3.5 text-left text-default ${
        error ? 'border-destroy-60/70' : 'b-3/40'
      }`}
      role={role}
    >
      <div className="flex flex-col gap-1">
        <p className="text-sm font-semibold">{title}</p>
        {description && (
          <p className="text-[13px] leading-normal text-2">{description}</p>
        )}
      </div>
      {children}
    </div>
  )
}
