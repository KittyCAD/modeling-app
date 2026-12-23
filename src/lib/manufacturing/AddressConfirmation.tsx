import { Dialog } from '@headlessui/react'
import { ActionButton } from '@src/components/ActionButton'
import type { AddressContent } from '@kittycad/lib'
import type { AddressSuggestion } from '@src/lib/manufacturing/submission'

export function MailingAddress({
  postal,
  contact,
}: {
  postal: AddressContent['postal']
  contact?: AddressContent['contact']
}) {
  return (
    <div className="min-w-0 [overflow-wrap:anywhere]">
      {contact && <div>{contact.recipient}</div>}
      {contact?.company && <div>{contact.company}</div>}
      <div>{postal.street1}</div>
      {postal.street2 && <div>{postal.street2}</div>}
      <div>
        {postal.city}, {postal.state} {postal.zip}
      </div>
      <div>{postal.country}</div>
      {contact?.phone && <div>{contact.phone}</div>}
    </div>
  )
}

export function AddressConfirmation({
  suggestion,
}: {
  suggestion: AddressSuggestion
}) {
  const edit = () => suggestion.choose('edit')
  return (
    <Dialog open onClose={edit} className="relative z-50">
      <div className="fixed inset-0 bg-black/60" aria-hidden="true" />
      <div className="fixed inset-0 grid place-items-center overflow-auto p-4">
        <Dialog.Panel className="studio-dialog w-full max-w-xl p-5 text-default [overflow-wrap:anywhere]">
          <Dialog.Title className="text-lg font-semibold">
            Address Validation
          </Dialog.Title>
          <Dialog.Description>
            We did not find an exact match for your address. Edit it or use the
            suggested address below.
          </Dialog.Description>
          <dl className="mt-4 grid gap-3 sm:grid-cols-2">
            {(['entered', 'suggested'] as const).map((source) => {
              const original = source === 'entered'
              return (
                <div
                  key={source}
                  className="flex flex-col items-start gap-3 rounded-lg border b-4 p-3"
                >
                  <dt className="font-medium">
                    {original ? 'Address you entered' : 'Suggested address'}
                  </dt>
                  <dd className="m-0">
                    <MailingAddress postal={suggestion[source].postal} />
                  </dd>
                  <ActionButton
                    Element="button"
                    type="button"
                    className="mt-auto"
                    variant={original ? 'secondary' : 'primary'}
                    onClick={
                      original ? edit : () => suggestion.choose('suggested')
                    }
                  >
                    {original ? 'Edit address' : 'Use suggested address'}
                  </ActionButton>
                </div>
              )
            })}
          </dl>
        </Dialog.Panel>
      </div>
    </Dialog>
  )
}
