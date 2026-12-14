import type { ReactNode } from 'react'

export const zookeeperNoticeActionClassName =
  'h-7 w-fit !border-ml-green !bg-ml-green !text-chalkboard-100 hover:brightness-95 focus-visible:outline-appForeground'

export function ZookeeperNotice({
  title,
  description,
  error = false,
  role,
  children,
}: {
  title: string
  description: string
  error?: boolean
  role: 'alert' | 'status'
  children: ReactNode
}) {
  return (
    <div
      className={`m-4 flex flex-col gap-3 rounded-md border p-4 text-left ${
        error
          ? 'border-destroy-30 bg-destroy-10 dark:border-destroy-70 dark:bg-destroy-80/20'
          : 'border-ml-green bg-ml-green/10 dark:border-ml-green dark:bg-ml-green/10'
      }`}
      role={role}
    >
      <div className="flex flex-col gap-1">
        <p className="font-semibold">{title}</p>
        <p className="text-sm text-chalkboard-70 dark:text-chalkboard-30">
          {description}
        </p>
      </div>
      {children}
    </div>
  )
}
