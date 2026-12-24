// Match the lint command's TypeScript compatibility setup before loading its parser.
import '../../../scripts/register-typescript-eslint-typescript.cjs'
import { RuleTester } from 'eslint'
import tsParser from '@typescript-eslint/parser'
import { afterAll, describe, it } from 'vitest'
import rule from './browser-navigation.mjs'

RuleTester.afterAll = afterAll
RuleTester.describe = describe
RuleTester.it = it

const ruleTester = new RuleTester({
  languageOptions: {
    parser: tsParser,
    ecmaVersion: 2022,
    sourceType: 'module',
  },
})

ruleTester.run('browser-navigation', rule, {
  valid: [
    {
      filename: 'e2e/playwright/lib/appSetup.ts',
      code: 'window.history.back()',
    },
    {
      filename: 'src/lib/navigation/browser.ts',
      code: 'window.location.search',
    },
    `function parse(location) { return location.search }`,
    `window.location.href = externalLink`,
    `window.location.reload()`,
    `import { useState } from 'react'`,
    `import { useLocation } from '@src/lib/applicationState'`,
    `const url = new URL('https://api.zoo.dev'); function useEndpoint() { return url }`,
    `const useLocalState = () => {}; export { useLocalState }`,
  ],
  invalid: [
    ...[
      'window.location.search',
      'document.location.hash',
      'globalThis.location.href',
      'location.pathname',
      'window.history.pushState(null, "", "/home")',
      'history.back()',
      'const {search} = window.location',
    ].map((code) => ({ code, errors: [{ messageId: 'browserState' }] })),
  ],
})
