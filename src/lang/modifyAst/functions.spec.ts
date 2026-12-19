import { join } from 'node:path'
import { expect, it } from 'vitest'
import { editFunctionCall } from '@src/lang/modifyAst/functions'
import { getNodePathFromSourceRange } from '@src/lang/queryAstNodePathUtils'
import { assertParse, recast } from '@src/lang/wasm'
import { loadAndInitialiseWasmInstance } from '@src/lang/wasmUtilsNode'
import { isErr } from '@src/lib/trap'

const source = `// Dimensions for the café 🏢
@settings(kclVersion = 3.0)
import makePart from "part.kcl"
height = 10mm
first = makePart(
  height / 2,
  visible = enabled, // Keep this argument comment.
  caption = "first",
  extras = [1, 2],
)
// Keep the other instance.
second = makePart(20mm, visible = true, caption = "second", extras = [3])
`

it.each([
  { input: 'height / 2', name: null, expected: 'height + 8cm' },
  { input: 'height', name: 'height', expected: 'height = height + 8cm' },
])(
  'preserves the original AST and comments when editing $input',
  async ({ input, name, expected }) => {
    const code = source.replace('height / 2', input)
    const wasm = await loadAndInitialiseWasmInstance(
      join(process.cwd(), 'public/kcl_wasm_lib_bg.wasm')
    )
    const ast = assertParse(code, wasm)
    const before = structuredClone(ast)
    const declaration = ast.body[2]
    if (declaration.type !== 'VariableDeclaration')
      throw new Error('Expected a declaration')
    const call = declaration.declaration.init
    if (call.type !== 'CallExpressionKw' || !call.unlabeled)
      throw new Error('Expected a call with a first argument')
    const nodeToEdit = getNodePathFromSourceRange(ast, [
      call.start,
      call.end,
      0,
    ])
    const replacement = assertParse('input = height + 8cm', wasm).body[0]
    if (replacement.type !== 'VariableDeclaration')
      throw new Error('Expected a declaration')
    const edit = editFunctionCall({
      ast,
      nodeToEdit,
      arguments: [
        {
          name,
          start: call.unlabeled.start,
          value: replacement.declaration.init,
        },
      ],
      wasmInstance: wasm,
    })
    if (isErr(edit)) throw edit
    expect(ast).toEqual(before)
    expect(recast(edit.modifiedAst, wasm)).toBe(
      recast(assertParse(source.replace('height / 2', expected), wasm), wasm)
    )
  }
)
