import { describe, int, object, optional, string, url } from 'cast.ts'
import { alwaysAllow, createClient } from '../client'
import { env } from '../env'
import {
  closeSync,
  copyFileSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  statSync,
  writeFileSync,
} from 'fs'
import { cleanup_res_dir, make_stream_callbacks } from './helpers'
import { resolve } from 'path'

let root = resolve('res/workspace')

function setup() {
  cleanup_res_dir()
  mkdirSync(root, { recursive: true })
  copyFileSync('README.md', `${root}/README-en.md`)
  copyFileSync('README.md', `${root}/README-hk.md`)
}

function checkDir(path: string) {
  path = resolve(root, path)
  if (path !== root && !path.startsWith(root + '/')) {
    throw `Error: "${path}" is not a valid path, it should stay in the root directory`
  }

  let stat = statSync(path)
  if (stat.isFile()) {
    throw `Error: "${path}" is a file, not a directory`
  }
  if (!stat.isDirectory()) {
    throw `Error: "${path}" is not a directory`
  }

  return path
}

function checkFile(path: string) {
  path = resolve(root, path)
  if (!path.startsWith(root + '/')) {
    throw `Error: "${path}" is not a valid path, it should stay in the root directory`
  }

  let stat = statSync(path)
  if (stat.isDirectory()) {
    throw `Error: "${path}" is a directory, not a file`
  }
  if (!stat.isFile()) {
    throw `Error: "${path}" is not a file`
  }

  return { path, size: stat.size }
}

async function main() {
  setup()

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
      let path = checkDir(input.path)
      let files = readdirSync(path)
      return JSON.stringify({ files })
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

      let { path, size } = checkFile(input.path)
      let offset = input.offset || 0
      let length = input.length || 1000

      let buffer = Buffer.alloc(length)
      let fd = openSync(path, 'r')
      try {
        let amount = readSync(fd, buffer, 0, length, offset)
        let chunk = buffer.toString('utf-8', 0, amount)
        return JSON.stringify({
          amount,
          chunk,
          size,
        })
      } finally {
        closeSync(fd)
      }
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
      if (input.pattern === input.replacement) {
        return `Error: the pattern and replacement are the same.`
      }
      let { path } = checkFile(input.path)
      let content = readFileSync(path, 'utf-8')
      let parts = content.split(input.pattern)
      let matches = parts.length - 1
      if (matches === 0) {
        return `Error: the pattern has no matches.`
      }
      if (matches !== 1) {
        return `Error: the pattern has ${matches} matches, it should have exactly one match. If you replace multiple times, use replace_all instead.`
      }
      content = parts.join(input.replacement)
      writeFileSync(path, content, 'utf-8')
      return 'replaced.'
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
      if (input.pattern === input.replacement) {
        return `Error: the pattern and replacement are the same.`
      }
      let { path } = checkFile(input.path)
      let content = readFileSync(path, 'utf-8')
      let parts = content.split(input.pattern)
      let matches = parts.length - 1
      if (matches === 0) {
        return `Error: the pattern has no matches.`
      }
      content = parts.join(input.replacement)
      writeFileSync(path, content, 'utf-8')
      return `replaced ${matches} occurrences.`
    },
  })

  let result = await client.streamWithTools({
    messages: [
      {
        role: 'user',
        content: 'Translate the readme file into zh-hk',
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
      let en = readFileSync(`${root}/README-en.md`, 'utf-8')
      let hk = readFileSync(`${root}/README-hk.md`, 'utf-8')
      if (en === hk) {
        return `The readme file is not translated yet.`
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
}
main().catch(error => {
  console.error(error)
  process.exit(1)
})
