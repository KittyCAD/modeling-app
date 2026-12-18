/* eslint-disable no-restricted-imports -- This isolated production fixture uses real local module paths rather than application aliases. */
import { label } from './shared'
export async function describeWorker() {
  return `${label}:${await (await fetch('/payload.txt')).text()}`
}
