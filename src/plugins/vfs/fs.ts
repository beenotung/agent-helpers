import {
  closeSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  statSync,
  writeFileSync,
} from 'fs'
import { resolve } from 'path'
import {
  edit_content,
  EditResult,
  FileChunk,
  IFileStat,
  IFileSystem,
} from './base'

export class PersistentFileSystem implements IFileSystem {
  root: string

  constructor(args: { root: string }) {
    this.root = args.root
  }

  checkDir(_path: string) {
    let path = resolve(this.root, _path)
    if (path !== this.root && !path.startsWith(this.root + '/')) {
      throw new Error(
        `Path "${_path}" is not a valid path, it should stay in the root directory`,
      )
    }

    let stat = statSync(path)
    if (stat.isFile()) {
      throw new Error(`Path "${_path}" is a file, not a directory`)
    }
    if (!stat.isDirectory()) {
      throw new Error(`Path "${_path}" is not a directory`)
    }

    return path
  }

  checkFile(_path: string) {
    let path = resolve(this.root, _path)
    if (!path.startsWith(this.root + '/')) {
      throw new Error(
        `Path "${_path}" is not a valid path, it should stay in the root directory`,
      )
    }

    let stat = statSync(path)
    if (stat.isDirectory()) {
      throw new Error(`Path "${_path}" is a directory, not a file`)
    }
    if (!stat.isFile()) {
      throw new Error(`Path "${_path}" is not a file`)
    }

    return { path, stat }
  }

  read_dir(args: { path: string }): { names: string[] } {
    let path = this.checkDir(args.path)
    let names = readdirSync(path)
    return { names }
  }

  stat_file(args: { path: string }): IFileStat {
    let { stat } = this.checkFile(args.path)
    return {
      ctime: stat.ctime.getTime(),
      atime: stat.atime.getTime(),
      mtime: stat.mtime.getTime(),
      size: stat.size,
    }
  }

  read_file(args: {
    path: string
    offset?: number
    length?: number
  }): FileChunk {
    let { path, stat } = this.checkFile(args.path)
    let offset = args.offset || 0
    let length = args.length || 1000

    let buffer = Buffer.alloc(length)
    let fd = openSync(path, 'r')
    try {
      let chunk_size = readSync(fd, buffer, 0, length, offset)
      let chunk_content = buffer.toString('utf-8', 0, chunk_size)
      return {
        chunk_size,
        chunk_content,
        file_size: stat.size,
        remain_size: stat.size - offset - chunk_size,
      }
    } finally {
      closeSync(fd)
    }
  }

  edit_file(args: {
    path: string
    pattern: string
    replacement: string
    mode: 'replace' | 'replace_all'
  }): EditResult {
    if (args.pattern === args.replacement) {
      throw new Error('The pattern and replacement are the same.')
    }
    let { path } = this.checkFile(args.path)
    let result = edit_content({
      content: readFileSync(path, 'utf-8'),
      pattern: args.pattern,
      replacement: args.replacement,
      mode: args.mode,
    })
    writeFileSync(path, result.new_content, 'utf-8')
    return result
  }
}
