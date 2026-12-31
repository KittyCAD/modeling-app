// This filesystem derives its functions from NodeJS.
// This is primarily used for unit tests.
import type { IZooDesignStudioFS } from '@src/lib/fs-zds/interface'
import { copy } from '@src/lib/fs-zds/copy'
import noopfs from '@src/lib/fs-zds/noopfs'
import { readFileBounded } from '@src/lib/fs-zds/readFileBounded'

import fs from 'node:fs/promises'
import path from 'node:path'

const attach = async () => {}
const detach = async () => {}

// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export type NodeFSOptions = {}

const getPath: IZooDesignStudioFS['getPath'] = async (type) => {
  return path.sep + type
}

let impl: IZooDesignStudioFS = noopfs.impl
if (typeof process !== 'undefined' && process.title !== 'browser') {
  impl = {
    resolve: path.resolve.bind(path),
    join: path.join.bind(path),
    relative: path.relative.bind(path),
    extname: path.extname.bind(path),
    sep: path.sep,
    basename: path.basename.bind(path),
    dirname: path.dirname.bind(path),
    getPath,
    access: fs.access,
    cp: copy,
    readFile: fs.readFile,
    readFileBounded,
    rename: fs.rename,
    writeFile: fs.writeFile,
    readdir: fs.readdir,
    stat: (path, options) =>
      options?.followSymlinks === false ? fs.lstat(path) : fs.stat(path),
    mkdir: fs.mkdir,
    rm: fs.rm,
    detach,
    attach,
  }
}

export default {
  impl,
}
