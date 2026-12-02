import {
  mkdirSync,
  readdirSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from 'fs'
import { CompleteStreamLoopEventListeners } from '../client'

export function cleanup_res_dir() {
  let filenames = readdirSync('res')
  for (let filename of filenames) {
    if (filename === 'response' || filename.startsWith('response-')) {
      let dir = `res/${filename}`
      let filenames = readdirSync(dir)
      for (let filename of filenames) {
        unlinkSync(`${dir}/${filename}`)
      }
      rmdirSync(dir)
    }
  }
}

export function make_stream_callbacks() {
  mkdirSync('res/response', { recursive: true })

  let last_mode = ''
  let callbacks: CompleteStreamLoopEventListeners = {
    onStreamStart({ new_responses }) {
      console.log('[stream]')
      mkdirSync(`res/response-${new_responses.length}`)
    },
    onChunk({ new_responses, chunk, chunk_index }) {
      // console.log(`[chunk ${chunk_index}]`)
      // console.log(JSON.stringify(chunk, null, 2))
      // console.log(`[/chunk ${chunk_index}]`)
      // writeFileSync(`chunks/chunk-${i}.json`, JSON.stringify(chunk, null, 2))
      writeFileSync(
        `res/response-${new_responses.length}/chunk-${chunk_index}.json`,
        JSON.stringify(chunk, null, 2) + '\n',
      )
    },
    onStreamEnd({ new_responses, response }) {
      console.log('[/stream]')
      writeFileSync(
        `res/response/response-${new_responses.length}.json`,
        JSON.stringify(response, null, 2) + '\n',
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
