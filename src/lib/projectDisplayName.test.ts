import { expect, it } from 'vitest'
import { projectLabels } from '@src/lib/projectDisplayName'

it('falls back to full IDs for matching suffixes and keeps repeated views of a single project plain', () => {
  expect(
    projectLabels([
      { label: 'Clamp', cloudId: 'a-12345678' },
      { label: 'Clamp', cloudId: 'b-12345678' },
      { label: 'Hub', cloudId: 'c-12345678' },
      { label: 'Hub', cloudId: 'c-12345678' },
      { label: 'Plate' },
      { label: 'Plate', cloudId: 'd-87654321' },
    ])
  ).toEqual([
    'a-12345678 · Clamp',
    'b-12345678 · Clamp',
    'Hub',
    'Hub',
    'Plate',
    '87654321 · Plate',
  ])
})

it('keeps generated labels distinct from literal titles, including equivalent Unicode text', () => {
  const labels = projectLabels([
    { label: 'Café', cloudId: 'a-12345678' },
    { label: 'Café', cloudId: 'b-87654321' },
    { label: '12345678 · Cafe\u0301', cloudId: 'c-00000000' },
    { label: 'a-12345678 · Café', cloudId: 'd-00000000' },
    { label: 'Other', cloudId: 'e-87654321' },
  ])
  expect(new Set(labels.map((label) => label.normalize())).size).toBe(5)
  expect(labels.slice(1)).toEqual([
    '87654321 · Café',
    '12345678 · Cafe\u0301',
    'a-12345678 · Café',
    'Other',
  ])
})
