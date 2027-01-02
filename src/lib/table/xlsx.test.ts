import JSZip from 'jszip'
import { expect, it } from 'vitest'
import { readWorkbook } from '@src/lib/table/xlsx'

it('reads sheets in order and uses saved values without computing formulas', async () => {
  const rel =
    'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
  const zip = new JSZip()
  zip.file(
    'xl/workbook.xml',
    `<workbook xmlns:r="${rel}"><sheets>
    <sheet name="Parts" sheetId="1" r:id="rId1"/>
    <sheet name="Blank" sheetId="2" r:id="rId2"/>
  </sheets></workbook>`
  )
  zip.file(
    'xl/_rels/workbook.xml.rels',
    `<Relationships>
    <Relationship Id="rId1" Type="${rel}/worksheet" Target="worksheets/sheet1.xml"/>
    <Relationship Id="rId2" Type="${rel}/worksheet" Target="worksheets/sheet2.xml"/>
  </Relationships>`
  )
  zip.file(
    'xl/worksheets/sheet1.xml',
    `<worksheet><sheetData>
    <row r="1">
      <c r="A1" t="inlineStr"><is><t> 001 </t></is></c>
      <c r="B1"><f>1+1</f><v>42</v></c>
      <c r="C1"><f>5+6</f></c>
      <c r="D1" t="b"><v>0</v></c>
      <c r="E1"><v>10000000000000001</v></c>
    </row>
  </sheetData></worksheet>`
  )
  zip.file('xl/worksheets/sheet2.xml', '<worksheet><sheetData/></worksheet>')
  const bytes = await zip.generateAsync({ type: 'uint8array' })
  const { sheets } = await readWorkbook(bytes)
  expect(sheets.map((sheet) => sheet.name)).toEqual(['Parts', 'Blank'])
  expect(sheets[0].rows).toEqual([
    [' 001 ', '42', '', 'FALSE', '10000000000000001'],
  ])
  expect(sheets[1].rows).toEqual([])
})

it('rejects a sparse worksheet before allocating the full grid', async () => {
  const zip = new JSZip()
  zip.file(
    'xl/worksheets/sheet1.xml',
    '<worksheet><sheetData><row r="50000"><c r="ZZ50000"><v>1</v></c></row></sheetData></worksheet>'
  )
  const bytes = await zip.generateAsync({ type: 'uint8array' })
  await expect(readWorkbook(bytes)).rejects.toThrow(RangeError)
})
