export type IFileSystem = {
  read_dir(args: { path: string }): Result<{ names: string[] }>

  stat_file(args: { path: string }): Result<IFileStat>

  read_file(args: {
    path: string
    offset: number
    length: number
  }): Result<FileChunk>

  edit_file(args: {
    path: string
    pattern: string
    replacement: string
    mode: 'replace' | 'replace_all'
  }): Result<EditResult>
}

export type Result<T> = T | Promise<T>

export type IFileStat = {
  /** create time, in milliseconds */
  ctime: number
  /** last read time, in milliseconds */
  atime: number | null
  /** last edit time, in milliseconds */
  mtime: number
  /** file content size, in bytes */
  size: number
}

export type FileChunk = {
  chunk_size: number
  chunk_content: string
  file_size: number
  remain_size: number
}

export type EditResult = {
  matches: number
  old_content: string
  new_content: string
}

export function edit_content(args: {
  content: string
  pattern: string
  replacement: string
  mode: 'replace' | 'replace_all'
}) {
  let old_content = args.content
  let parts = old_content.split(args.pattern)
  let matches = parts.length - 1
  if (matches === 0) {
    throw new Error('The pattern has no matches.')
  }
  if (args.mode === 'replace' && matches !== 1) {
    throw new Error(
      `The pattern has ${matches} matches, it should have exactly one match. Either expand the pattern to narrow down the matches, or use replace_all for multiple instances replacement.`,
    )
  }
  let new_content = parts.join(args.replacement)
  return { matches, old_content, new_content }
}
