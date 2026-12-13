import { describe, int, object, optional, string, url } from 'cast.ts'
import { alwaysAllow, createClient } from '../client'
import { env } from '../env'
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { make_stream_callbacks, res_dir } from './helpers'
import { resolve } from 'path'
import { PersistentFileSystem } from '../plugins/vfs/fs'
import { createMemoryFile, MemoryFileSystem } from '../plugins/vfs/mem'

// let srcFile = 'README.md'
let srcFile = 'README-test.md'
let workspace_dir = res_dir.prepare_dir('workspace', { clear: true })

function setup() {
  let content = readFileSync(srcFile, 'utf-8')
  workspace_dir.write_file('README-en.md', content)
  workspace_dir.write_file('README-hk.md', content)

  // let vfs = new PersistentFileSystem({ root })
  // function getTestContent() {
  //   let en = readFileSync(`${root}/README-en.md`, 'utf-8')
  //   let hk = readFileSync(`${root}/README-hk.md`, 'utf-8')
  //   return { en, hk }
  // }

  let vfs = new MemoryFileSystem()
  vfs.root.files['README-en.md'] = createMemoryFile(content)
  vfs.root.files['README-hk.md'] = createMemoryFile(content)
  function getTestContent() {
    let en = vfs.root.files['README-en.md'].content
    let hk = vfs.root.files['README-hk.md'].content
    return { en, hk }
  }

  return { vfs, getTestContent }
}

function mirror(message: string) {
  message = message.trim()
  console.log('v'.repeat(32))
  console.log(message)
  console.log('^'.repeat(32))
  return message
}

async function main() {
  let { vfs, getTestContent } = setup()

  let client = createClient({
    base_url: env.PROVIDER_URL,
    api_key: env.API_KEY,
    default_model: env.MODEL_NAME,
    concurrency: 8,
    max_steps: 100,
  })

  let calls = {
    read_dir: 0,
    read_file: 0,
    replace: 0,
    replace_all: 0,
  }

  client.addFunction({
    name: 'read_dir',
    description: 'get list of files and directories in a directory',
    parameters: object({
      path: string({ description: 'including dir and file', minLength: 1 }),
    }),
    callback: input => {
      calls.read_dir++
      let result = vfs.read_dir({ path: input.path })
      return JSON.stringify(result)
    },
  })

  client.addFunction({
    name: 'read_file',
    description: 'read a file by chunk',
    parameters: object({
      path: string({ description: 'including dir and file', minLength: 1 }),
      offset: optional(int({ description: 'default 0', min: 0 })),
      length: optional(int({ description: 'default 1000', min: 1, max: 1000 })),
    }),
    callback: input => {
      calls.read_file++
      let result = vfs.read_file(input)
      return JSON.stringify(result)
    },
  })

  client.addFunction({
    name: 'replace',
    description: 'replace file content by pattern',
    parameters: object({
      path: string({ description: 'including dir and file', minLength: 1 }),
      pattern: string({
        description:
          'the exact string to match — literal characters, not a regex or glob. It must appear verbatim in the file, spaces and newlines included. Add enough surrounding context to make it unique.',
        nonEmpty: true,
      }),
      replacement: string(),
    }),
    callback: input => {
      calls.replace++
      vfs.edit_file({
        ...input,
        mode: 'replace',
      })
      // dump in-memory vfile to disk for inspect
      workspace_dir.write_file(input.path, vfs.root.files[input.path].content)
      return 'replaced'
    },
  })

  client.addFunction({
    name: 'replace_all',
    description: 'replace all occurrences of pattern in file',
    parameters: object({
      path: string({ description: 'including dir and file', minLength: 1 }),
      pattern: string({
        description:
          'the exact string to match — literal characters, not a regex or glob. It must appear verbatim in the file, spaces and newlines included. Every occurrence is replaced, so pick a distinctive snippet; use `replace` when only one occurrence should change.',
        nonEmpty: true,
      }),
      replacement: string(),
    }),
    callback: input => {
      calls.replace_all++
      let result = vfs.edit_file({
        ...input,
        mode: 'replace_all',
      })
      // dump in-memory vfile to disk for inspect
      workspace_dir.write_file(input.path, vfs.root.files[input.path].content)
      return `replaced ${result.matches} occurrences.`
    },
  })

  let result = await client.streamWithTools({
    messages: [
      {
        role: 'user',
        content: 'Translate the README-en.md file into README-hk.md file.',
      },
    ],
    guardArgumentParsing: alwaysAllow,
    guardToolCall: args => {
      return args.tool_call.type === 'function' &&
        args.tool_call.function.name.includes('replace') &&
        args.tool_call.function.arguments.includes('README-en.md')
        ? `The english version is for reference, not for edit.`
        : true
    },
    shouldTerminate: args => {
      if (args.tool_calls.length > 0) {
        return false
      }
      let { en, hk } = getTestContent()
      if (en !== hk) {
        return false
      }
      return mirror(
        `
The README-hk.md file is not updated yet.

call stats:
- read_dir: ${calls.read_dir}
- read_file: ${calls.read_file}
- replace: ${calls.replace}
- replace_all: ${calls.replace_all}
`,
      )
    },
    callbacks: make_stream_callbacks(),
  })

  console.log('total_usage:', result.total_usage)
  console.log('steps:', result.steps)
  console.log('max_steps_exceeded:', result.max_steps_exceeded)
}
main().catch(error => {
  console.error(error)
  process.exit(1)
})
