import { use, useState } from 'react'

import CommandBarBasicInput from '@src/components/CommandBar/CommandBarBasicInput'
import { createLiteral } from '@src/lang/create'
import { noAutofillFormProps, noAutofillInputProps } from '@src/lib/autofill'
import { suggestAppearance } from '@src/lib/appearanceSuggestions'
import type { AppearanceSuggestionResult } from '@src/lib/appearanceSuggestions'
import { useApp } from '@src/lib/boot'
import type { CommandArgument, KclCommandValue } from '@src/lib/commandTypes'
import { APPEARANCE_TEXT_HELPER_FEATURE_FLAG } from '@src/lib/constants'
import { isDesktop } from '@src/lib/isDesktop'

type ColorArgument = CommandArgument<unknown> & {
  inputType: 'string' | 'color' | 'tagDeclarator'
  name: string
}

export default function CommandBarAppearanceInput({
  arg,
  stepBack,
  onSubmit,
}: {
  arg: ColorArgument
  stepBack: () => void
  onSubmit: (value: unknown) => void
}) {
  const { commands, userFeatures, wasmPromise } = useApp()
  const enabled = userFeatures.useHas(
    APPEARANCE_TEXT_HELPER_FEATURE_FLAG,
    false
  )
  const [description, setDescription] = useState('')
  const [result, setResult] = useState<AppearanceSuggestionResult>()
  const wasmInstance = use(wasmPromise)

  function kclPercent(value: number): KclCommandValue {
    const text = String(value)
    return {
      valueAst: createLiteral(value, wasmInstance),
      valueText: text,
      valueCalculated: text,
    }
  }

  return (
    <>
      <CommandBarBasicInput arg={arg} stepBack={stepBack} onSubmit={onSubmit} />
      {isDesktop() && enabled && (
        <div className="mx-4 mb-4 border-t b-4 pt-4">
          <form
            {...noAutofillFormProps}
            onSubmit={(event) => {
              event.preventDefault()
              setResult(suggestAppearance(description))
            }}
            className="flex flex-col gap-2"
          >
            <label
              htmlFor="appearance-description"
              className="text-sm font-semibold"
            >
              Describe appearance
            </label>
            <div className="flex gap-2">
              <input
                {...noAutofillInputProps}
                id="appearance-description"
                data-testid="appearance-description"
                type="text"
                value={description}
                maxLength={160}
                placeholder="matte black plastic"
                className="min-w-0 flex-1 px-2 py-1 border b-4 rounded bg-transparent"
                onChange={(event) => {
                  setDescription(event.currentTarget.value)
                  setResult(undefined)
                }}
              />
              <button
                type="submit"
                className="px-3 py-1 rounded bg-2 hover:bg-3"
              >
                Suggest
              </button>
            </div>
          </form>
          {result?.status === 'unsupported' && (
            <p role="status" className="mt-2 text-sm">
              {result.reason}
            </p>
          )}
          {result?.status === 'suggested' && (
            <div
              data-testid="appearance-suggestion"
              className="mt-3 flex items-center gap-3 text-sm"
            >
              <span
                role="img"
                aria-label={`Suggested color ${result.suggestion.color}`}
                className="size-8 shrink-0 rounded border b-4"
                style={{ backgroundColor: result.suggestion.color }}
              />
              <div className="min-w-0 flex-1">
                <p className="capitalize">{result.suggestion.label}</p>
                <p>
                  {result.suggestion.color}, Metalness{' '}
                  {result.suggestion.metalness}%, Roughness{' '}
                  {result.suggestion.roughness}%, Opacity{' '}
                  {result.suggestion.opacity}%
                </p>
              </div>
              <button
                type="button"
                data-testid="use-appearance-suggestion"
                className="shrink-0 px-3 py-1 rounded bg-2 hover:bg-3"
                onClick={() => {
                  const { color, metalness, roughness, opacity } =
                    result.suggestion
                  commands.send({
                    type: 'Apply appearance suggestion',
                    data: {
                      color,
                      metalness: kclPercent(metalness),
                      roughness: kclPercent(roughness),
                      opacity: kclPercent(opacity),
                    },
                  })
                }}
              >
                Use suggestion
              </button>
            </div>
          )}
        </div>
      )}
    </>
  )
}
