import { commandBarStyles } from '@src/components/CommandBar/commandBarStyles'
import { CustomIcon } from '@src/components/CustomIcon'
import { Spinner } from '@src/components/Spinner'
import { noAutofillInputProps } from '@src/lib/autofill'
import type { useCalculateKclExpression } from '@src/lib/useCalculateKclExpression'
import { roundOffWithUnits } from '@src/lib/utils'

export function CoordinateInput({
  label,
  value,
  onChange,
  calculation,
  inputRef,
  onKeyDown,
  testId,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  calculation: ReturnType<typeof useCalculateKclExpression>
  inputRef: React.RefObject<HTMLInputElement | null>
  onKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => void
  testId: string
}) {
  return (
    <label className="flex gap-4 items-center border-b border-transparent">
      <span className="text-2 w-4">{label}</span>
      <input
        {...noAutofillInputProps}
        ref={inputRef}
        data-testid={testId}
        type="text"
        placeholder={`${label} coordinate`}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onFocus={(e) => e.target.select()}
        onKeyDown={onKeyDown}
        className={`${commandBarStyles.field} flex-1 px-2 py-1 placeholder:text-2`}
      />
      <CustomIcon name="equal" className="w-5 h-5 text-2" />
      <span
        className={
          calculation.calcResult === 'NAN'
            ? 'text-destroy-80 dark:text-destroy-40'
            : 'text-succeed-80 dark:text-succeed-40'
        }
      >
        {calculation.isExecuting ? (
          <Spinner className="text-inherit w-4 h-4" />
        ) : calculation.calcResult === 'NAN' ? (
          "Can't calculate"
        ) : calculation.calcResult ? (
          roundOffWithUnits(calculation.calcResult, 4)
        ) : (
          ''
        )}
      </span>
    </label>
  )
}
