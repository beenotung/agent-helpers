import {
  existsSync,
  mkdirSync,
  readdirSync,
  rmdirSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'fs'
import { CompleteStreamLoopEventListeners } from '../client'
import { join } from 'path'

function del(path: string) {
  if (!existsSync(path)) {
    return
  }
  let stat = statSync(path)
  if (stat.isFile()) {
    unlinkSync(path)
    return
  }
  let names = readdirSync(path)
  for (let name of names) {
    del(join(path, name))
  }
  rmdirSync(path)
}

export function prepare_dir(dir: string, options: { clear?: boolean } = {}) {
  if (options.clear) {
    del(dir)
  }
  mkdirSync(dir, { recursive: true })
  return {
    write_file(name: string, content: string | object) {
      if (typeof content === 'object') {
        content = JSON.stringify(content, null, 2) + '\n'
      }
      let file = join(dir, name)
      writeFileSync(file, content, 'utf-8')
    },
    prepare_dir(name: string, options: { clear?: boolean } = {}) {
      return prepare_dir(join(dir, name), options)
    },
  }
}
type Dir = ReturnType<typeof prepare_dir>

export let res_dir = prepare_dir('res')

export function make_stream_callbacks() {
  let responses_dir = res_dir.prepare_dir('responses', { clear: true })
  let chunks_dir = res_dir.prepare_dir('chunks', { clear: true })
  let messages_dir = res_dir.prepare_dir('messages', { clear: true })

  let chunk_dirs: Dir[] = []

  let last_mode = ''
  let callbacks: CompleteStreamLoopEventListeners = {
    onStreamStart({ new_responses }) {
      console.log('[stream]')
      chunk_dirs[new_responses.length] = chunks_dir.prepare_dir(
        `response-${new_responses.length}`,
      )
    },
    onChunk({ new_responses, chunk, chunk_index }) {
      // console.log(`[chunk ${chunk_index}]`)
      // console.log(JSON.stringify(chunk, null, 2))
      // console.log(`[/chunk ${chunk_index}]`)
      chunk_dirs[new_responses.length].write_file(
        `chunk-${chunk_index}.json`,
        chunk,
      )
    },
    onStreamEnd({ new_responses, response }) {
      console.log('[/stream]')
      responses_dir.write_file(
        `response-${new_responses.length}.json`,
        response,
      )
    },
    onMessage(args) {
      messages_dir.write_file(
        `message-${args.new_messages.length}-${args.type}.json`,
        args.type === 'completion'
          ? args.completion_message
          : args.type === 'tool'
            ? args.tool_message
            : args.continue_message,
      )
    },

    // Streaming Role
    onRole({ role }) {
      console.log(`[role]${role}[/role]`)
    },

    // Streaming Reasoning Content
    onReasoningContentStart() {
      console.log('[reasoning]')
    },
    onReasoningContentDelta({ reasoning_content_delta }) {
      process.stdout.write(reasoning_content_delta)
    },
    onReasoningContentEnd() {
      console.log('\n[/reasoning]')
    },

    // Streaming Content
    onContentStart() {
      console.log('[content]')
    },
    onContentDelta({ content_delta }) {
      process.stdout.write(content_delta)
    },
    onContentEnd() {
      console.log('\n[/content]')
    },

    // Streaming Refusal
    onRefusalStart() {
      console.log('[refusal]')
    },
    onRefusalDelta({ refusal_delta }) {
      process.stdout.write(refusal_delta)
    },
    onRefusalEnd() {
      console.log('\n[/refusal]')
    },

    // Streaming Tool Calls
    onToolCallStart() {
      console.log('[tool_calls]')
    },
    onToolCallDelta({ tool_call_delta }) {
      if (tool_call_delta.function?.name) {
        last_mode = 'function_name'
        process.stdout.write(tool_call_delta.function.name)
      }
      if (tool_call_delta.function?.arguments) {
        if (last_mode === 'function_name') {
          process.stdout.write(' ')
        }
        last_mode = 'function_arguments'
        process.stdout.write(tool_call_delta.function.arguments)
      }
    },
    onToolCallEnd({ tool_call }) {
      console.log('\n[/tool_calls]')
      if (tool_call.type === 'function') {
        try {
          let args = JSON.parse(tool_call.function.arguments)
          tool_call = { ...tool_call }
          tool_call.function = { ...tool_call.function }
          tool_call.function.arguments = args
        } catch (error) {
          // args is not json
        }
      }
      console.log('tool_call:', tool_call)
    },
    onToolCallResult({ tool_message, output }) {
      let content = output
      try {
        content = JSON.parse(content)
      } catch (error) {
        // output is not json
      }
      console.log('tool_call_result:', {
        ...tool_message,
        content,
      })
    },

    onPartStart({ part }) {
      // console.log(`[${part}]`) // using each parts's onStart already
    },
    onPartEnd({ part }) {
      // console.log(`[/${part}]`) // using each parts's onEnd already
    },
    onFinish({ finish_reason }) {
      console.log(`[finish_reason]${finish_reason}[/finish_reason]`)
    },
  }
  return callbacks
}
