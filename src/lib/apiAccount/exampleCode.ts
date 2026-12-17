import { endpoint, type Endpoint } from '@src/lib/apiAccount/recipeRequest'

export type Language = 'Python' | 'TypeScript'

export function exampleCode(
  language: Language,
  id: Endpoint,
  density: number,
  host: string
) {
  const read = id === 'account'
  const convert = id === 'convert'
  const url = JSON.stringify(host + endpoint(id, density))
  if (language === 'Python')
    return [
      ...(read ? [] : ['import sys, time', 'from pathlib import Path']),
      ...(convert ? ['from base64 import b64decode'] : []),
      'import json, os',
      'from urllib.request import Request, urlopen',
      '',
      'headers = {"Authorization": "Bearer " + os.environ["ZOO_API_TOKEN"]}',
      ...(read
        ? []
        : [
            'headers["Content-Type"] = "application/octet-stream"',
            'source = Path(sys.argv[1] if len(sys.argv) > 1 else "mount.step")',
          ]),
      'request = Request(' +
        url +
        ', headers=headers' +
        (read ? '' : ', data=source.read_bytes()') +
        ')',
      'with urlopen(request, timeout=60) as response:',
      '    result = json.load(response)',
      ...(read
        ? []
        : [
            'while result["status"] in ("queued", "uploaded", "in_progress"):',
            '    time.sleep(2)',
            '    url = ' +
              JSON.stringify(host + '/async/operations/') +
              ' + result["id"]',
            '    with urlopen(Request(url, headers=headers), timeout=60) as response:',
            '        result = json.load(response)',
            'if result["status"] == "failed":',
            '    raise RuntimeError(result.get("error"))',
          ]),
      ...(convert
        ? [
            'data = next(v for k, v in result["outputs"].items() if k.lower().endswith(".stl"))',
            'with source.with_suffix(".stl").open("xb") as output:',
            '    output.write(b64decode(data))',
            'print(source.with_suffix(".stl"))',
          ]
        : [
            read
              ? 'print(result["id"])'
              : 'print(result["' + id + '"], result["output_unit"])',
          ]),
    ].join('\n')
  return [
    ...(read
      ? []
      : [
          convert
            ? 'import { readFile, writeFile } from "node:fs/promises"'
            : 'import { readFile } from "node:fs/promises"',
          'import { setTimeout as wait } from "node:timers/promises"',
          'const source = process.argv[2] ?? "mount.step"',
        ]),
    'const token = process.env.ZOO_API_TOKEN',
    'if (!token) throw new Error("Set ZOO_API_TOKEN first")',
    'const headers = { Authorization: "Bearer " + token }',
    'const response = await fetch(' + url + ', {',
    ...(read
      ? ['  headers,']
      : [
          '  method: "POST",',
          '  headers: { ...headers, "Content-Type": "application/octet-stream" },',
          '  body: await readFile(source),',
        ]),
    '})',
    'if (!response.ok) throw new Error(await response.text())',
    (read ? 'const' : 'let') + ' result = await response.json()',
    ...(read
      ? []
      : [
          'while (["queued", "uploaded", "in_progress"].includes(result.status)) {',
          '  await wait(2000)',
          '  const next = await fetch(' +
            JSON.stringify(host + '/async/operations/') +
            ' + result.id, { headers })',
          '  if (!next.ok) throw new Error(await next.text())',
          '  result = await next.json()',
          '}',
          'if (result.status === "failed") throw new Error(result.error)',
        ]),
    ...(convert
      ? [
          'const name = Object.keys(result.outputs).find(k => k.toLowerCase().endsWith(".stl"))',
          'if (!name) throw new Error("No STL output")',
          'const output = source.replace(/\\.st(e)?p$/i, "") + ".stl"',
          'await writeFile(output, Buffer.from(result.outputs[name], "base64"), { flag: "wx" })',
          'console.log(output)',
        ]
      : [
          read
            ? 'console.log(result.id)'
            : 'console.log(result.' + id + ', result.output_unit)',
        ]),
  ].join('\n')
}
