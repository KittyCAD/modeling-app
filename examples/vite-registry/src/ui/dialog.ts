import { buttonVariants } from './button.ts'

export function createDialog(title: string, close: () => void) {
  const dialog = document.createElement('dialog')
  dialog.className = 'ui-dialog'
  dialog.setAttribute('aria-label', title)
  const header = document.createElement('header')
  const heading = document.createElement('h2')
  heading.textContent = title
  const closeButton = document.createElement('button')
  closeButton.type = 'button'
  closeButton.className = buttonVariants({ variant: 'ghost' })
  closeButton.textContent = 'Close'
  closeButton.addEventListener('click', close)
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault()
    close()
  })
  header.append(heading, closeButton)
  dialog.append(header)
  return dialog
}
