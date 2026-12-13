import {
  edit_content,
  EditResult,
  FileChunk,
  IFileStat,
  IFileSystem,
} from './base'

/** for simplicity, the files is flatten, without nested directories */
export class MemoryFileSystem implements IFileSystem {
  root: MemoryDirectory

  constructor(args?: { root?: MemoryDirectory }) {
    this.root = args?.root || { files: {} }
  }

  resolve_file(path: string): MemoryFile {
    let name = path
    if (name[0] === '/') {
      name = name.slice(1)
    }
    let file = this.root.files[name]
    if (!file) {
      throw new Error(`File "${path}" not found`)
    }
    return file
  }

  read_dir(args: { path: string }): { names: string[] } {
    switch (args.path) {
      case '/':
      case '.':
      case './':
      case '':
        break
      default:
        throw new Error(
          `This file system is flat, does not support nested directories`,
        )
    }
    let names = Object.keys(this.root.files)
    return { names }
  }

  stat_file(args: { path: string }): IFileStat {
    let file = this.resolve_file(args.path)
    return {
      ctime: file.ctime,
      atime: file.atime,
      mtime: file.mtime,
      size: file.size,
    }
  }

  read_file(args: {
    path: string
    offset?: number
    length?: number
  }): FileChunk {
    let file = this.resolve_file(args.path)
    let offset = args.offset || 0
    let length = args.length || 1000

    let chunk_content = file.content.slice(offset, offset + length)
    file.atime = Date.now()
    return {
      chunk_size: chunk_content.length,
      chunk_content,
      file_size: file.size,
      remain_size: file.size - offset - chunk_content.length,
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
    let file = this.resolve_file(args.path)
    if (!file.atime) {
      throw new Error('The file has not been read yet.')
    }
    if (file.atime < file.mtime) {
      throw new Error('The file has been modified since last read.')
    }
    let result = edit_content({
      content: file.content,
      old_text: args.old_text,
      new_text: args.new_text,
      expected_matches: args.expected_matches,
    })
    file.mtime = Date.now()
    file.content = result.new_content
    file.size = result.new_content.length
    return result
  }
}

export type MemoryDirectory = {
  files: Record<string, MemoryFile>
}

export type MemoryFile = IFileStat & {
  content: string
}

export function createMemoryFile(content: string): MemoryFile {
  let now = Date.now()
  return {
    ctime: now,
    atime: null,
    mtime: now,
    size: content.length,
    content,
  }
}
