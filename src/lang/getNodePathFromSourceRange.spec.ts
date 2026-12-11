import { join } from 'path'
import { getNodeFromPath, traverse } from '@src/lang/queryAst'
import { ARG_INDEX_FIELD, LABELED_ARG_FIELD } from '@src/lang/queryAstConstants'
import { getNodePathFromSourceRange } from '@src/lang/queryAstNodePathUtils'
import { isSketchBlock, topLevelRange } from '@src/lang/util'
import {
  type Name,
  type Parameter,
  type PathToNode,
  assertParse,
  rustImplPathToNode,
} from '@src/lang/wasm'
import { loadAndInitialiseWasmInstance } from '@src/lang/wasmUtilsNode'
import { err } from '@src/lib/trap'
import { describe, expect, it } from 'vitest'
const WASM_PATH = join(process.cwd(), 'public/kcl_wasm_lib_bg.wasm')

describe('getNodePathFromSourceRange', () => {
  describe('testing getNodePathFromSourceRange', () => {
    it('recognizes direct builtin sketches in the editor AST', async () => {
      const instance = await loadAndInitialiseWasmInstance(WASM_PATH)
      const ast = assertParse(
        `@settings(kclVersion = "4.0-preview", experimentalFeatures = allow)
import "std::sketch"
sketch::sketch(on = XY) {}
draw = sketch
draw(on = XY) {}
fn sketch(body: Block) { return body }
sketch() {}`,
        instance
      )
      const calls = ast.body.flatMap((item) =>
        item.type === 'ExpressionStatement' ? [item.expression] : []
      )
      expect(calls.map(isSketchBlock)).toEqual([true, false, false])
    })

    it('resolves a selection inside an attached call block', async () => {
      const instance = await loadAndInitialiseWasmInstance(WASM_PATH)
      const code =
        '@settings(kclVersion = "4.0-preview")\ndraw(1) {\n  width = 4mm\n}'
      const ast = assertParse(code, instance)
      const statement = ast.body[0]
      if (statement.type !== 'ExpressionStatement') {
        throw new Error('Expected a call to draw')
      }
      expect(isSketchBlock(statement.expression)).toBe(false)

      const start = code.indexOf('4mm')
      const range = topLevelRange(start, start + 3)
      const path = getNodePathFromSourceRange(ast, range)
      const selected = getNodeFromPath(ast, path, instance)
      if (err(selected)) throw selected
      expect(selected.node).toMatchObject({ type: 'Literal', raw: '4mm' })

      expect(await rustImplPathToNode(ast, range, instance)).toEqual(path)
      const visited: PathToNode[] = []
      traverse(ast, {
        enter(node, nodePath) {
          if (node === selected.node) visited.push(nodePath)
        },
      })
      expect(visited).toEqual([path])
    })

    it('test it gets the right path for a `lineTo` CallExpression within a SketchExpression', async () => {
      const instance = await loadAndInitialiseWasmInstance(WASM_PATH)
      const code = `
myVar = 5
sk3 = startSketchOn(XY)
  |> startProfile(at = [0, 0])
  |> line(endAbsolute = [1, 2])
  |> line(endAbsolute = [3, 4], tag = $yo)
  |> close()
`
      const subStr = 'line(endAbsolute = [3, 4], tag = $yo)'
      const lineToSubstringIndex = code.indexOf(subStr)
      const sourceRange = topLevelRange(
        lineToSubstringIndex,
        lineToSubstringIndex + subStr.length
      )

      const ast = assertParse(code, instance)
      const nodePath = getNodePathFromSourceRange(ast, sourceRange)
      const _node = getNodeFromPath<any>(ast, nodePath, instance)
      if (err(_node)) throw _node
      const { node } = _node

      expect(topLevelRange(node.start, node.end)).toEqual(sourceRange)
      expect(node.type).toBe('CallExpressionKw')
    })
    it('gets path right for function definition params', async () => {
      const instance = await loadAndInitialiseWasmInstance(WASM_PATH)
      const code = `fn cube(pos, scale) {
  sg = startSketchOn(XY)
    |> startProfile(at = pos)
    |> line(end = [0, scale])
    |> line(end = [scale, 0])
    |> line(end = [0, -scale])

  return sg
}

b1 = cube(pos = [0,0], scale = 10)`
      const subStr = 'pos, scale'
      const subStrIndex = code.indexOf(subStr)
      const sourceRange = topLevelRange(subStrIndex, subStrIndex + 'pos'.length)

      const ast = assertParse(code, instance)
      const nodePath = getNodePathFromSourceRange(ast, sourceRange)
      const _node = getNodeFromPath<Parameter>(ast, nodePath, instance)
      if (err(_node)) throw _node
      const node = _node.node

      expect(nodePath).toEqual([
        ['body', ''],
        [0, 'index'],
        ['declaration', 'VariableDeclaration'],
        ['init', ''],
        ['params', 'FunctionExpression'],
        [0, 'index'],
      ])
      expect(node.type).toBe('Parameter')
      expect(node.identifier.name).toBe('pos')
    })
    it('gets path right for deep within function definition body', async () => {
      const instance = await loadAndInitialiseWasmInstance(WASM_PATH)
      const code = `fn cube(pos, scale) {
  sg = startSketchOn(XY)
    |> startProfile(at = pos)
    |> line(end = [0, scale])
    |> line(end = [scale, 0])
    |> line(end = [0, -scale])

  return sg
}

b1 = cube(pos = [0,0], scale = 10)`
      const subStr = 'scale, 0'
      const subStrIndex = code.indexOf(subStr)
      const sourceRange = topLevelRange(
        subStrIndex,
        subStrIndex + 'scale'.length
      )

      const ast = assertParse(code, instance)
      const nodePath = getNodePathFromSourceRange(ast, sourceRange)
      const _node = getNodeFromPath<Name>(ast, nodePath, instance)
      if (err(_node)) throw _node
      const node = _node.node
      expect(nodePath).toEqual([
        ['body', ''],
        [0, 'index'],
        ['declaration', 'VariableDeclaration'],
        ['init', ''],
        ['body', 'FunctionExpression'],
        ['body', 'FunctionExpression'],
        [0, 'index'],
        ['declaration', 'VariableDeclaration'],
        ['init', ''],
        ['body', 'PipeExpression'],
        [3, 'index'],
        ['arguments', 'CallExpressionKw'],
        [0, ARG_INDEX_FIELD],
        ['arg', LABELED_ARG_FIELD],
        ['elements', 'ArrayExpression'],
        [0, 'index'],
      ])
      expect(node.type).toBe('Name')
      expect(node.name.name).toBe('scale')
    })

    // No traversal descends into a type declaration, on either side of the
    // language boundary. In Rust, `NodePath::Step` has no variant that could name
    // a position inside one, so `path.rs` assigns the statement its own path and
    // stops. In TypeScript, `moreNodePathFromSourceRange` has no branch for a
    // `TypeDeclaration`, so the path to the statement is what comes back. The two
    // therefore agree, and nothing asks for more: an enum declaration emits no
    // operation, so no feature-tree range ever falls inside one.
    //
    // This pins the agreement. If descent is ever added to one side only, this
    // fails instead of a selection quietly landing on the wrong node.
    it.each([
      ['a variant name', 'Red'],
      ['the declared type name', 'Color'],
      ['the enum body', '{ | Red | Green }'],
    ])(
      'resolves %s to the enum declaration statement',
      async (_case, subStr) => {
        const instance = await loadAndInitialiseWasmInstance(WASM_PATH)
        const code = `@settings(experimentalFeatures = allow)
type Color { | Red | Green }
shade = Color::Red
`
        const ast = assertParse(code, instance)

        const declaration = 'type Color { | Red | Green }'
        const declarationIndex = code.indexOf(declaration)
        const declarationPath = getNodePathFromSourceRange(
          ast,
          topLevelRange(declarationIndex, declarationIndex + declaration.length)
        )

        const subStrIndex = code.indexOf(subStr)
        const innerPath = getNodePathFromSourceRange(
          ast,
          topLevelRange(subStrIndex, subStrIndex + subStr.length)
        )

        // Deliberately compared against the declaration's own path rather than a
        // literal, so the test survives the statement moving in the file.
        expect(innerPath).toEqual(declarationPath)

        const _node = getNodeFromPath<any>(ast, innerPath, instance)
        if (err(_node)) throw _node
        expect(_node.node.type).toBe('TypeDeclaration')
      }
    )
  })
})
