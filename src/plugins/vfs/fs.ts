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
  file_atime_map: Map<string, number> = new Map()

  constructor(args: { root: string }) {
    this.root = args.root
  }

  checkDir(args: { path: string }) {
    let path = resolve(this.root, args.path)
    if (path !== this.root && !path.startsWith(this.root + '/')) {
      throw new Error(
        `Path "${args.path}" is not a valid path, it should stay in the root directory`,
      )
    }

    let stat = statSync(path)
    if (stat.isFile()) {
      throw new Error(`Path "${args.path}" is a file, not a directory`)
    }
    if (!stat.isDirectory()) {
      throw new Error(`Path "${args.path}" is not a directory`)
    }

    return path
  }

  checkFile(args: { path: string }) {
    let path = resolve(this.root, args.path)
    if (!path.startsWith(this.root + '/')) {
      throw new Error(
        `Path "${args.path}" is not a valid path, it should stay in the root directory`,
      )
    }

    let stat = statSync(path)
    if (stat.isDirectory()) {
      throw new Error(`Path "${args.path}" is a directory, not a file`)
    }
    if (!stat.isFile()) {
      throw new Error(`Path "${args.path}" is not a file`)
    }

    return { path, stat }
  }

  read_dir(args: { path: string }): { names: string[] } {
    let path = this.checkDir(args)
    let names = readdirSync(path)
    return { names }
  }

  stat_file(args: { path: string }): IFileStat {
    let { path, stat } = this.checkFile(args)
    return {
      ctime: stat.ctime.getTime(),
      atime: this.file_atime_map.get(path) || null,
      mtime: stat.mtime.getTime(),
      size: stat.size,
    }
  }

  read_file(args: {
    path: string
    offset?: number
    length?: number
  }): FileChunk {
    let { path, stat } = this.checkFile(args)
    let offset = args.offset || 0
    let length = args.length || 1000

    let buffer = Buffer.alloc(length)
    let fd = openSync(path, 'r')
    try {
      let chunk_size = readSync(fd, buffer, 0, length, offset)
      let chunk_content = buffer.toString('utf-8', 0, chunk_size)
      this.file_atime_map.set(path, Date.now())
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
    old_text: string
    new_text: string
    expected_matches: number
  }): EditResult {
    if (args.old_text === args.new_text) {
      throw new Error('The old_text and new_text are the same.')
    }
    let { path, stat } = this.checkFile(args)
    let atime = this.file_atime_map.get(path)
    if (!atime) {
      throw new Error(`The file "${args.path}" has not been read yet.`)
    }
    let mtime = stat.mtime.getTime()
    if (atime < mtime) {
      throw new Error(
        `The file "${args.path}" has been modified since last read.`,
      )
    }
    let result = edit_content({
      content: readFileSync(path, 'utf-8'),
      old_text: args.old_text,
      new_text: args.new_text,
      expected_matches: args.expected_matches,
    })
    writeFileSync(path, result.new_content, 'utf-8')
    return result
  }
}
