import styles from './CommandForm.module.css'
import type { ArgumentRenderer } from '@src/lib/composer/registry/contract'
import { noAutofillInputProps } from '@src/lib/autofill'
const Input: ArgumentRenderer['Component'] = ({
  props,
  field: { arg, options, value, selected, required },
  update,
}) =>
  options ? (
    <span className={styles.dropdown}>
      <select
        {...props}
        value={selected < 0 ? '' : selected}
        onChange={(e) => update(options[e.target.selectedIndex - 1]?.value)}
      >
        <option value="" disabled={required}>
          {required ? 'Choose…' : 'None'}
        </option>
        {options.map((o, i) => (
          <option key={i} value={i} disabled={o.disabled}>
            {o.name}
          </option>
        ))}
      </select>
    </span>
  ) : arg.inputType === 'text' ? (
    <textarea
      {...noAutofillInputProps}
      {...props}
      rows={3}
      value={String(value ?? '')}
      onChange={(e) =>
        update(e.target.value || (arg.allowEmpty ? '' : undefined))
      }
    />
  ) : (
    <input
      {...noAutofillInputProps}
      {...props}
      type={
        arg.inputType === 'number' || arg.inputType === 'color'
          ? arg.inputType
          : 'text'
      }
      step={arg.inputType === 'number' ? 'any' : undefined}
      value={String(value ?? '')}
      onChange={(e) =>
        update(
          e.target.value === ''
            ? undefined
            : arg.inputType === 'number'
              ? e.target.valueAsNumber
              : e.target.value
        )
      }
    />
  )
export const inputs = [
  'string',
  'color',
  'text',
  'boolean',
  'number',
  'options',
].map((id) => ({ id, Component: Input }))
