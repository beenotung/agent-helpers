import { ChatCompletionMessageParam } from 'openai/resources/chat/completions/index'
import {
  alwaysAllow,
  ChatMessage,
  Client,
  CompletionResponse,
  createClient,
  getReasoning,
  StreamChunk,
  untilNoToolCalls,
} from './client'
import { ToolCall } from './tool'
import { env } from './env'
import {
  mkdirSync,
  readdirSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from 'fs'
import { int, object, string, timestamp } from 'cast.ts'

let client = createClient({
  base_url: env.PROVIDER_URL,
  api_key: env.API_KEY,
  default_model: env.MODEL_NAME,
  concurrency: 2,
})

client.addFunction({
  name: 'get_date',
  description: 'Get the current date, without the time part',
  parameters: object({
    reasoning: string({ description: 'The reasoning for getting the date' }),
  }),
  callback: async args => {
    // return new Date().toDateString()
    return 'Fri Nov 27 2026'
  },
})

client.addFunction({
  name: 'get_time',
  description: 'Get the current time, without the date part',
  parameters: object({
    reasoning: string({ description: 'The reasoning for getting the time' }),
  }),
  callback: async args => {
    // return new Date().toTimeString().split(' ')[0]
    return '21:13:59'
  },
})

client.addFunction({
  name: 'submit_timestamp',
  description: 'Submit the timestamp',
  parameters: object({
    answer: timestamp(),
  }),
  callback: async args => {
    // let timestamp = new Date(args.answer).toISOString()
    let timestamp = '2026-11-27T13:13:59.000Z'
    return `Timestamp submitted successfully as ${timestamp}`
  },
})

client.addFunction({
  name: 'submit_timezone_hours',
  description: 'Submit the timezone hours of the system',
  parameters: object({
    answer: int({}),
  }),
  callback: async args => {
    let timezone = -new Date().getTimezoneOffset() / 60
    // let timezone = 8
    if (args.answer === timezone) {
      return `Correct`
    } else {
      return `Incorrect`
    }
  },
})

client.addFunction({
  name: 'submit_timezone_name',
  description: 'Submit the timezone name of the system',
  parameters: object({
    answer: string({}),
  }),
  callback: async args => {
    // let timezone = Intl.DateTimeFormat().resolvedOptions().timeZone
    let timezone = 'Asia/Hong_Kong'
    if (args.answer === timezone) {
      return `Correct`
    } else {
      return `Incorrect`
    }
  },
})

async function testComplete() {
  let content = 'hi'
  content = 'what is the current date and time?'
  content =
    'what is the current date and time? Response in format of "YYYY-MM-DD HH:MM:SS" without extra text'

  function log(label: string, message: any) {
    console.log(`[${label}]`)
    console.log(message)
    console.log(`[/${label}]`)
    console.log('--------------------------------')
  }

  log('prompt', content)

  let messages: ChatCompletionMessageParam[] = [{ role: 'user', content }]

  let result = await client.completeWithTools({
    messages,
    guardArgumentParsing: alwaysAllow,
    guardToolCall: alwaysAllow,
    shouldTerminate: untilNoToolCalls,
    callbacks: {
      onResponse({ response: newResponse }) {
        let response = newResponse

        if (response.choices[0].message.role) {
          log('role', response.choices[0].message.role)
        }
        let reasoning = getReasoning(response.choices[0].message)
        if (reasoning) {
          log('reasoning', reasoning)
        }
        if (response.choices[0].message.content) {
          log('content', response.choices[0].message.content)
        }
        if (response.choices[0].message.tool_calls) {
          let index = -1
          for (const toolCall of response.choices[0].message.tool_calls) {
            index++
            log(`tool_call:${index}`, toolCall)
          }
        }
        if (response.choices[0].message.annotations) {
          for (const annotation of response.choices[0].message.annotations) {
            log('annotation', annotation)
          }
        }
        if (response.choices[0].message.audio) {
          log('audio', response.choices[0].message.audio)
        }
        if (response.choices[0].message.refusal) {
          log('refusal', response.choices[0].message.refusal)
        }
      },
      onToolCallResult({ tool_message }) {
        log('tool_call_result', tool_message)
      },
    },
  })

  log('result', result.last_message)
}

const noop = () => {}

async function testStream() {
  let content = 'hi'
  content = 'What is the syntax of tool calls?'
  content =
    'what is the current date and time? Response in format of "YYYY-MM-DD HH:MM:SS" without extra text'
  content =
    'What is the current date and time? Submit the answer in format of "YYYY-MM-DD HH:MM:SS" without extra text. Finally find out the system timezone.'
  content += 'Do no include reasoning field when calling the tool if possible.'

  let messages: ChatCompletionMessageParam[] = [{ role: 'user', content }]

  mkdirSync('res/response', { recursive: true })

  let last_mode = ''
  let result = await client.streamWithTools({
    // max_completion_tokens: 20,
    messages,
    guardArgumentParsing: alwaysAllow,
    guardToolCall: alwaysAllow,
    shouldTerminate: untilNoToolCalls,
    callbacks: {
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
        console.log('tool_call:', tool_call)
      },
      onToolCallResult({ tool_message }) {
        console.log('tool_call_result:', tool_message)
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
    },
  })
}

function cleanup() {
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

async function main() {
  cleanup()
  // await testComplete()
  await testStream()
}

main().catch(error => {
  console.error(error)
  process.exit(1)
})
