import { describe, int, object, optional, string, url } from 'cast.ts'
import { alwaysAllow, createClient } from '../client'
import { env } from '../env'
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { cleanup_res_dir, make_stream_callbacks } from './helpers'
import { resolve } from 'path'
import { PersistentFileSystem } from '../plugins/vfs/fs'
import { createMemoryFile, MemoryFileSystem } from '../plugins/vfs/mem'

// let srcFile = 'README.md'
let srcFile = 'README-test.md'
let root = resolve('res/workspace')

function setup() {
  cleanup_res_dir()
  mkdirSync(root, { recursive: true })

  // let vfs = new PersistentFileSystem({ root })
  // copyFileSync(srcFile, `${root}/README-en.md`)
  // copyFileSync(srcFile, `${root}/README-hk.md`)
  // function getTestContent() {
  //   let en = readFileSync(`${root}/README-en.md`, 'utf-8')
  //   let hk = readFileSync(`${root}/README-hk.md`, 'utf-8')
  //   return { en, hk }
  // }

  let vfs = new MemoryFileSystem()
  let content = readFileSync(srcFile, 'utf-8')
  let vfile = createMemoryFile(content)
  vfs.root.files['README-en.md'] = vfile
  vfs.root.files['README-hk.md'] = vfile
  function getTestContent() {
    let en = vfs.root.files['README-en.md'].content
    let hk = vfs.root.files['README-hk.md'].content
    return { en, hk }
  }

  return { vfs, getTestContent }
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
        description: 'should be specific to have only one match',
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
      writeFileSync(
        root + input.path,
        vfs.root.files[input.path].content,
        'utf-8',
      )
      return 'replaced'
    },
  })

  client.addFunction({
    name: 'replace_all',
    description: 'replace all occurrences of pattern in file',
    parameters: object({
      path: string({ description: 'including dir and file', minLength: 1 }),
      pattern: string({
        description: 'should be specific to have only one match',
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
      writeFileSync(
        root + input.path,
        vfs.root.files[input.path].content,
        'utf-8',
      )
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
      let { en, hk } = getTestContent()
      if (en === hk) {
        return `The README-hk.md file is not updated yet.`
      }
      if (args.tool_calls.length === 0) {
        return true
      }
      return `
call stats:
- read_dir: ${calls.read_dir}
- read_file: ${calls.read_file}
- replace: ${calls.replace}
- replace_all: ${calls.replace_all}
`.trim()
    },
    callbacks: make_stream_callbacks(),
  })

  console.log('total_usage:', result.total_usage)
  console.log('steps:', result.steps)
  console.log('max_steps_exceeded:', result.max_steps_exceeded)

  writeFileSync(
    `${root}/README-hk.md`,
    vfs.root.files['README-hk.md'].content,
    'utf-8',
  )
}
main().catch(error => {
  console.error(error)
  process.exit(1)
})
