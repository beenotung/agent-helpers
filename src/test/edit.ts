import { describe, int, object, optional, string, url } from 'cast.ts'
import { alwaysAllow, createClient } from '../client'
import { env } from '../env'
import { existsSync, readFileSync } from 'fs'
import { make_stream_callbacks, res_dir } from './helpers'
import { PersistentFileSystem } from '../plugins/vfs/fs'
import { createMemoryFile, MemoryFileSystem } from '../plugins/vfs/mem'

// let srcFile = 'README.md'
let srcFile = 'README-test.md'
let workspace_dir = res_dir.prepare_dir('workspace', { clear: true })

function prepareSrcFile(): string {
  if (existsSync(srcFile)) {
    return readFileSync(srcFile, 'utf-8')
  }
  let content = readFileSync('README.md', 'utf-8')
  let index = content.indexOf('## Usage Example')
  if (index === -1) {
    throw new Error('Usage Example not found in README.md')
  }
  index = content.indexOf('##', index + 1)
  if (index === -1) {
    return content
  }
  let before = content.slice(0, index).trim()
  let middle = '... omitted parts ...'
  index = content.indexOf('## Reasoning field names', index)
  if (index === -1) {
    index = content.indexOf('## License')
  }
  if (index === -1) {
    return before + '\n\n' + middle
  }
  let after = content.slice(index)
  return [before, middle, after].join('\n\n')
}

function setup() {
  let content = prepareSrcFile().trim()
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
    edit_file: 0,
  }

  client.addFunction({
    name: 'read_dir',
    description: 'get list of files and directories in a directory',
    parameters: object({
      path: string({ description: 'including dir and filename', minLength: 1 }),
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
      path: string({ description: 'including dir and filename', minLength: 1 }),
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
    name: 'edit_file',
    description: 'replace old_text with new_text',
    parameters: object({
      path: string({ description: 'including dir and filename', minLength: 1 }),
      old_text: string({
        description: 'spaces and newlines are also matched exactly',
        nonEmpty: true,
      }),
      new_text: string(),
      expected_matches: optional(int({ description: 'default 1', min: 1 })),
    }),
    callback: input => {
      calls.edit_file++
      let result = vfs.edit_file({
        path: input.path,
        old_text: input.old_text,
        new_text: input.new_text,
        expected_matches: input.expected_matches || 1,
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
        args.tool_call.function.name === 'edit_file' &&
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
- edit_file: ${calls.edit_file}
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
