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
  Usage,
} from '../client'
import { ToolCall } from '../tool'
import { env } from '../env'
import {
  mkdirSync,
  readdirSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from 'fs'
import { int, object, string, timestamp } from 'cast.ts'

let _client = createClient({
  base_url: env.PROVIDER_URL,
  api_key: env.API_KEY,
  default_model: env.MODEL_NAME,
  concurrency: 2,
  max_steps: 100,
})

let mocks = {
  date: 'Fri Nov 27 2026',
  time: '21:13:59',
  timestamp: '2026-11-27T13:13:59.000Z',
  timezone_hours: 8,
  timezone_name: 'Asia/Hong_Kong',
}

function isValidToolCallReason(reasoning: string) {
  return (
    reasoning.includes(' for ') ||
    reasoning.includes(' to ') ||
    reasoning.startsWith('to ') ||
    reasoning.startsWith('To ')
  )
}

_client.addFunction({
  name: 'get_date',
  description: 'Get the current date, without the time part',
  parameters: object({
    reasoning: string({
      description: 'The reasoning for getting the date',
      nonEmpty: true,
      minLength: 20,
    }),
  }),
  callback: async args => {
    if (!isValidToolCallReason(args.reasoning)) {
      return `Error: explain why you are calling this tool for`
    }
    // return new Date().toDateString()
    return mocks.date
  },
})

_client.addFunction({
  name: 'get_time',
  description: 'Get the current time, without the date part',
  parameters: object({
    reasoning: string({
      description: 'The reasoning for getting the time',
      nonEmpty: true,
      minLength: 20,
    }),
  }),
  callback: async args => {
    if (!isValidToolCallReason(args.reasoning)) {
      return `Error: explain why you are calling this tool for`
    }
    // return new Date().toTimeString().split(' ')[0]
    return mocks.time
  },
})

/**
 * Model tested:
 * | Model Name | Speed | Remarks |
 * | ---------- | ----- | ------- |
 * | deepseek-v4.1-flash:1017 | fast | good at timezone test, but need cloud provider |
 * | qwen3.5-9b-deepseek-v4-flash-i1 | medium | good at timezone test, able to run locally |
 * | google/gemma-4-e4b | slow | repeat on wrong timezone |
 * | google/gemma-4-e2b | | not knowing to infer the timezone |
 * | nvidia/nemotron-3-nano-4b | fast | not able to infer the timezone |
 * | ibm/granite-4-h-tiny | fastest in local models | failed to provide valid reasoning for tool calls, repeat same mistake|
 * | treadon/minicpm-v-4.6-abliterated-and-disinhibited | | not able to provide valid reasoning for tool calls, repeat same mistake |
 * | ggml-org/minicpm-v-4.6 | | not able to provide valid reasoning for tool calls, repeat same mistake |
 * | openbmb/minicpm-v-4.6-thinking | | not able to provide valid reasoning for tool calls |
 */
function setupForTest() {
  let prompt = 'hi'
  prompt = 'What is the syntax of tool calls?'
  prompt =
    'what is the current date and time? Response in format of "YYYY-MM-DD HH:MM:SS" without extra text'
  prompt =
    'What is the current date and time? Submit the answer in format of "YYYY-MM-DD HH:MM:SS" without extra text. Finally find out the system timezone.'
  for (let i = 0; i < 3; i++) {
    prompt += 'Omit reasoning field in first attempt at calling the tool.'
  }

  let client = _client.clone()

  let test_cases = {
    timestamp: 'not submitted',
    timezone_hours: 'not submitted',
    timezone_name: 'not submitted',
  }

  client.addFunction({
    name: 'submit_timestamp',
    description: 'Submit the timestamp',
    parameters: object({
      answer: timestamp(),
    }),
    callback: async args => {
      let timestamp = new Date(args.answer).toISOString()
      test_cases.timestamp =
        timestamp === mocks.timestamp
          ? `correct (${args.answer})`
          : `incorrect, last submitted answer: ${timestamp}`
      return `Timestamp submitted as ${timestamp}`
    },
  })

  client.addFunction({
    name: 'submit_timezone_hours',
    description: 'Submit the timezone hours of the system',
    parameters: object({
      answer: int({}),
    }),
    callback: async args => {
      // let timezone = -new Date().getTimezoneOffset() / 60
      let timezone = mocks.timezone_hours
      test_cases.timezone_hours =
        args.answer === timezone
          ? `correct (${args.answer})`
          : `incorrect, last submitted answer: ${args.answer}`
      return test_cases.timezone_hours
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
      let timezone = mocks.timezone_name
      test_cases.timezone_name =
        args.answer === timezone
          ? `correct (${args.answer})`
          : `incorrect, last submitted answer: ${args.answer}`
      if (!test_cases.timezone_hours.startsWith('correct')) {
        return 'please submit the correct timezone hours first'
      }
      if (args.answer.split('').some(char => '0' <= char && char <= '9')) {
        return 'expect name of timezone, not hours'
      }
      if (args.answer.split('/').length !== 2) {
        return 'expect the format of "Continent/City"'
      }
      if (args.answer.split('/')[0] !== mocks.timezone_name.split('/')[0]) {
        return 'not this continent'
      }
      if (args.answer.split('/')[1] !== mocks.timezone_name.split('/')[1]) {
        return 'not this city'
      }
      return test_cases.timezone_name
    },
  })

  function shouldTerminate(args: {
    tool_calls: unknown[]
    total_usage: Usage
  }) {
    console.log('[total_usage]')
    console.log(args.total_usage)
    console.log('[/total_usage]')

    if (args.tool_calls.length > 0) {
      return false
    }
    let all_passed = Object.entries(test_cases).every(([key, value]) =>
      value.startsWith('correct'),
    )
    if (all_passed) {
      return true
    }
    let message = Object.entries(test_cases)
      .map(([key, value]) => `${key}: ${value}`)
      .join('\n')

    console.log('[shouldTerminate]')
    console.log(message)
    console.log('[/shouldTerminate]')

    return message
  }

  return { prompt, client, test_cases, shouldTerminate }
}

async function testComplete() {
  let { prompt, client, test_cases, shouldTerminate } = setupForTest()

  function log(label: string, message: any) {
    console.log(`[${label}]`)
    console.log(message)
    console.log(`[/${label}]`)
    console.log('--------------------------------')
  }

  log('prompt', prompt)

  let messages: ChatCompletionMessageParam[] = [
    { role: 'user', content: prompt },
  ]

  let result = await client.completeWithTools({
    messages,
    guardArgumentParsing: alwaysAllow,
    guardToolCall: alwaysAllow,
    shouldTerminate,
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

async function testStream() {
  let { prompt, client, test_cases, shouldTerminate } = setupForTest()

  console.log('[prompt]')
  console.log(prompt)
  console.log('[/prompt]')

  let messages: ChatCompletionMessageParam[] = [
    { role: 'user', content: prompt },
  ]

  mkdirSync('res/response', { recursive: true })

  let last_mode = ''
  let result = await client.streamWithTools({
    // max_completion_tokens: 20,
    // reasoning_effort: 'none',
    messages,
    guardArgumentParsing: alwaysAllow,
    guardToolCall: alwaysAllow,
    shouldTerminate,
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
  console.log('result', {
    steps: result.steps,
    max_steps_exceeded: result.max_steps_exceeded,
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
