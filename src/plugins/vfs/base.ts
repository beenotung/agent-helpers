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
    old_text: string
    new_text: string
    expected_matches: number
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
  old_text: string
  new_text: string
  expected_matches: number
}) {
  let old_content = args.content
  let parts = old_content.split(args.old_text)
  let matches = parts.length - 1
  if (matches !== args.expected_matches) {
    let message = `The pattern has ${formatMatches(matches)}, but expected exactly ${formatMatches(
      args.expected_matches,
    )}.`
    if (matches === 0) {
      message += ` The pattern is matched literally, not treated as a regex or glob pattern.`
    } else if (args.expected_matches === 1 && matches > 1) {
      message += ` Add surrounding content to match uniquely, or use replace_all if multiple matches are expected.`
    } else if (matches > args.expected_matches) {
      message += ` Add surrounding content to narrow down the matches, or correct the number of expected matches.`
    } else if (matches < args.expected_matches) {
      message += ` Correct the pattern and/or the number of expected matches.`
    }
    throw new Error(message)
  }
  let new_content = parts.join(args.new_text)
  return { matches, old_content, new_content }
}

function formatMatches(matches: number) {
  if (matches === 0) {
    return 'no matches'
  }
  if (matches === 1) {
    return 'one match'
  }
  return `${matches} matches`
}
