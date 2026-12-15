import { OpenAI } from 'openai'
import {
  ChatCompletion,
  ChatCompletionChunk,
  ChatCompletionCreateParamsBase,
  ChatCompletionMessageParam,
  ChatCompletionToolMessageParam,
  ChatCompletionMessage,
  ChatCompletionUserMessageParam,
} from 'openai/resources/chat/completions'
import { AddFunctionArgs, ToolCall, ToolCallResult, ToolRegistry } from './tool'
import { Stream } from 'openai/streaming'
import { ConcurrentRunner, Runner, SequentialRunner } from './runner'
import { CompletionUsage } from 'openai/resources.js'
import { ChatCompletionAssistantMessageParam } from 'openai/resources'

export type CreateClientArgs = {
  base_url: string
  api_key: string
  default_model: string
  tools?: ToolRegistry
  max_steps: number
  default_continue_message?: string
  /** default true */
  inject_continue_attempt_count?: boolean
} & ({ runner: Runner } | { concurrency: number | false })

export function createClient(args: CreateClientArgs) {
  let runner: Runner
  if ('runner' in args) {
    runner = args.runner
  } else if (!args.concurrency || args.concurrency === 1) {
    runner = new SequentialRunner()
  } else {
    runner = new ConcurrentRunner(args.concurrency)
  }
  return new Client({
    client: new OpenAI({
      baseURL: args.base_url,
      apiKey: args.api_key,
    }),
    default_model: args.default_model,
    tools: args.tools,
    runner,
    max_steps: args.max_steps,
    default_continue_message: args.default_continue_message,
    inject_continue_attempt_count: args.inject_continue_attempt_count,
  })
}

export type CompleteArgs = Omit<
  ChatCompletionCreateParamsBase,
  'stream' | 'model'
> & { model?: string }

export type CompleteWithToolsArgs = CompleteArgs &
  ToolCallGuard &
  LoopCondition & {
    /**
     * Supply custom tool registry to override the tools from the client.
     * Otherwise, all tools added to the client will be available.
     * */
    tool_registry?: ToolRegistry
    callbacks?: CompletionLoopEventListeners
  }

export type StreamWithToolsArgs = Omit<CompleteWithToolsArgs, 'callbacks'> & {
  callbacks?: CompleteStreamLoopEventListeners
}

/**
 * Two hooks for deciding whether a tool call may run.
 *
 * - `guardArgumentParsing()` runs first, before the arguments are parsed. It gets
 *   the raw `tool_call` (including `tool_call.function.arguments`, still a JSON
 *   string), so a call can be screened without paying for parsing.
 * - `guardToolCall()` runs after the arguments are parsed and validated, and gets
 *   the parsed value as `input` alongside the same `tool_call` object.
 *
 * Each hook returns `true` to allow the call, or a {@link RejectReason} to reject
 * it. A rejection becomes the tool result content, so the model sees the reason
 * and can try another tool or stop. A thrown error is treated the same way: it
 * is caught and passed to the model as `Error: …` tool content, and the loop
 * continues — neither hook can abort the run.
 *
 * Note: `tool_call.function.arguments` is a raw JSON string, `input` is the
 * parsed input object (validated if a cast.ts parser was registered).
 */
export type ToolCallGuard = {
  guardArgumentParsing: (
    args: ReceivedCompletionLoopContext & {
      tool_call: ToolCall
    },
  ) => Result<true | RejectReason>
  guardToolCall: (
    args: ReceivedCompletionLoopContext & {
      tool_call: ToolCall
      /** parsed arguments; `undefined` if the callback function takes no input argument */
      input: unknown
    },
  ) => Result<true | RejectReason>
}

export type RejectReason = string

export type LoopCondition = {
  /** If not provided, the client's max_steps will be used */
  max_steps?: number
  /**
   * Custom callback to determine whether to terminate or continue the loop:
   * - return true to terminate the loop
   * - return false to continue the loop without additional messages, e.g. when already having tool call result
   * - return a string to continue the loop with the string as additional message to llm, e.g. when an expected tool call has not been invoked yet
   */
  shouldTerminate: (
    args: ReceivedCompletionLoopContext & {
      tool_calls: ToolCallRecord[]
      continue_attempts: number
    },
  ) => Result<boolean | ContinueReason>
}

export type ToolCallRecord = {
  /** response from llm to invoke the tool call */
  tool_call: ToolCall
  /** message to llm for the tool call result */
  tool_message: ToolCallResult
  /** name of the invoked function */
  name: string | undefined
  /** parsed arguments; `undefined` if the callback function takes no input argument */
  input: unknown
  /** string output of the tool call */
  output: string
}

export type OnMessageContext =
  ReceivedCompletionLoopContext<CompletionMessage> &
    (
      | { type: 'completion' }
      | ({ type: 'tool' } & ToolCallRecord)
      | {
          type: 'continue'
          /** the injected message from shouldTerminate */
          continue_message: string
        }
    )

export type ContinueReason = string

export type Result<T> = T | Promise<T>

export type CompletionLoopEventListeners = {
  /** received from llm */
  onResponse?: (
    args: ReceivedCompletionLoopContext<ChatCompletionMessage | undefined>,
  ) => EventListenerResult
  /** including both message from llm, and message to llm */
  onMessage?: (args: OnMessageContext) => EventListenerResult
  /** send to llm in next step */
  onToolCallResult?: (
    args: ReceivedCompletionLoopContext<ChatCompletionMessage> & ToolCallRecord,
  ) => EventListenerResult
}

/**
 * Remark: delta event is fired before the *_acc value being updated.
 *
 * List of events (in chronological order):
 *
 * - Stream Start
 *   - Chunk (in Stream)
 *     - Delta (in Chunk's first choice)
 *     - Role
 *     - Part Start
 *       - Part Delta
 *       - Reasoning Content Start
 *         - Reasoning Content Delta
 *       - Reasoning Content End
 *       - Content Start
 *         - Content Delta
 *       - Content End
 *       - Refusal Start
 *         - Refusal Delta
 *       - Refusal End
 *       - Tool Call Start
 *         - Tool Call Delta
 *         - Tool Call Name Start
 *           - Tool Call Name Delta
 *         - Tool Call Name End
 *         - Tool Call Arguments Start
 *           - Tool Call Arguments Delta
 *         - Tool Call Arguments End
 *       - Tool Call End
 *     - Part End
 *   - Finish (in Chunk)
 * - Stream End
 */
export type CompleteStreamLoopEventListeners = CompletionLoopEventListeners & {
  // Stream Callbacks
  onStreamStart?: (args: StreamCompletionLoopContext) => EventListenerResult
  onChunk?: (args: CompletionStreamChunkContext) => EventListenerResult
  onStreamEnd?: (
    args: StreamCompletionLoopContext & { response: StreamResponse },
  ) => EventListenerResult

  // Chunk's first Choice Callbacks
  onChunkDelta?: (
    args: CompletionStreamChunkContext & {
      delta: ChatCompletionChunk['choices'][number]['delta']
    },
  ) => EventListenerResult
  onPartStart?: (
    args: CompletionStreamChunkContext & { part: CompletionStreamPart },
  ) => EventListenerResult
  /** when the part of response is changed, e.g. reasoning, content, tool calls, etc. */
  onPartEnd?: (
    args: CompletionStreamChunkContext & { part: CompletionStreamPart },
  ) => EventListenerResult
  /** for each chunk's first choice's finish reason */
  onFinish?: (
    args: CompletionStreamChunkContext & {
      finish_reason: ChatCompletion['choices'][number]['finish_reason']
    },
  ) => EventListenerResult

  // Role Callbacks
  onRole?: (
    args: CompletionStreamChunkContext & {
      role: Required<Delta>['role']
    },
  ) => EventListenerResult

  // Reasoning Content Callbacks
  onReasoningContentStart?: (
    args: CompletionStreamChunkContext,
  ) => EventListenerResult
  onReasoningContentDelta?: (
    args: CompletionStreamChunkContext & {
      reasoning_content_acc: string
      reasoning_content_delta: string
    },
  ) => EventListenerResult
  onReasoningContentEnd?: (
    args: CompletionStreamChunkContext & {
      reasoning_content: string
    },
  ) => EventListenerResult

  // Content Callbacks
  onContentStart?: (args: CompletionStreamChunkContext) => EventListenerResult
  onContentDelta?: (
    args: CompletionStreamChunkContext & {
      content_acc: string
      content_delta: string
    },
  ) => EventListenerResult
  onContentEnd?: (
    args: CompletionStreamChunkContext & {
      content: string
    },
  ) => EventListenerResult

  // Refusal Callbacks
  onRefusalStart?: (args: CompletionStreamChunkContext) => EventListenerResult
  onRefusalDelta?: (
    args: CompletionStreamChunkContext & {
      refusal_acc: string
      refusal_delta: string
    },
  ) => EventListenerResult
  onRefusalEnd?: (
    args: CompletionStreamChunkContext & {
      refusal: string
    },
  ) => EventListenerResult

  // Tool Calls Callbacks
  onToolCallsStart?: (args: CompletionStreamChunkContext) => EventListenerResult
  onToolCallsDelta?: (
    args: CompletionStreamChunkContext & {
      tool_calls_acc: (ToolCall & { type: 'function' })[]
      tool_calls_delta: ChatCompletionChunk['choices'][number]['delta']['tool_calls']
    },
  ) => EventListenerResult
  onToolCallsEnd?: (
    args: CompletionStreamChunkContext & {
      tool_calls: (ToolCall & { type: 'function' })[]
    },
  ) => EventListenerResult

  // Each Tool Call Callbacks
  onToolCallStart?: (
    args: CompletionStreamChunkContext & {
      tool_call: ToolCall
    },
  ) => EventListenerResult
  onToolCallDelta?: (
    args: CompletionStreamChunkContext & {
      tool_call_acc: ToolCall
      tool_call_delta: ChatCompletionChunk.Choice.Delta.ToolCall
    },
  ) => EventListenerResult
  onToolCallEnd?: (
    args: CompletionStreamChunkContext & {
      tool_call: ToolCall
    },
  ) => EventListenerResult

  // Tool Call Name Callbacks
  onToolCallNameStart?: (
    args: CompletionStreamChunkContext & {
      tool_call: ToolCall
    },
  ) => EventListenerResult
  onToolCallNameDelta?: (
    args: CompletionStreamChunkContext & {
      tool_call: ToolCall
      function_name_acc: string
      function_name_delta: string
    },
  ) => EventListenerResult
  onToolCallNameEnd?: (
    args: CompletionStreamChunkContext & {
      tool_call: ToolCall
      function_name: string
    },
  ) => EventListenerResult

  // Tool Call Arguments Callbacks
  onToolCallArgumentsStart?: (
    args: CompletionStreamChunkContext & {
      tool_call: ToolCall
    },
  ) => EventListenerResult
  onToolCallArgumentsDelta?: (
    args: CompletionStreamChunkContext & {
      tool_call: ToolCall
      function_arguments_acc: string
      function_arguments_delta: string
    },
  ) => EventListenerResult
  onToolCallArgumentsEnd?: (
    args: CompletionStreamChunkContext & {
      tool_call: ToolCall
      function_arguments: string
    },
  ) => EventListenerResult

  // Ending Callbacks
}

export type EventListenerResult = void | Promise<void>

// export type CompletionLoopContext <MessageType = ChatCompletionMessage> = {}

export type CreateCompletionLoopContext = {
  create_args: CompleteArgs
  /** accumulated responses in the loop */
  new_responses: CompletionResponse[]
  /** accumulated new messages in the loop (from model response and tool call result) */
  new_messages: ChatMessage[]
}

export type ReceivedCompletionLoopContext<MessageType = CompletionMessage> =
  CreateCompletionLoopContext & {
    /** currently received response */
    response: CompletionResponse
    /** currently received message (from model response) */
    completion_message: MessageType
    total_usage: Usage
  }

/** same as CreateCompletionLoopContext */
export type StreamCompletionLoopContext = CreateCompletionLoopContext

export type CompletionStreamChunkContext = StreamCompletionLoopContext & {
  /** accumulated response */
  response: StreamResponse
  /** currently received chunk from response stream */
  chunk_index: number
  chunk: StreamChunk
}

export type CompletionStreamPart =
  | 'reasoning'
  | 'content'
  | 'tool_calls'
  | 'refusal'

type CompletionStreamToolCallPart = 'name' | 'arguments' | 'idle'

export type ChatMessage =
  /** received from the model */
  | CompletionMessage
  /** send to the model */
  | ToolCallResult
  | ChatCompletionUserMessageParam

export function alwaysAllow(): true {
  return true
}

export function alwaysReject(): string {
  return 'always reject'
}

export function noop(): void {
  // no operation, as a placeholder for callback function
}

export function untilNoToolCalls(args: { tool_calls: unknown[] }) {
  return args.tool_calls.length ? false : true
}

/**
 * The known field names a provider may use for the reasoning trace. There is no
 * standard, so both are checked; see `docs/reasoning-recall.md` for which
 * providers use which.
 */
export type ReasoningField = 'reasoning_content' | 'reasoning'

/**
 * Read the reasoning trace from a response message, whichever field name the
 * provider used. See {@link ReasoningField}.
 */
export function getReasoning(message: {
  [key in ReasoningField]?: string | null
}): string | null {
  return message.reasoning_content || message.reasoning || null
}

/**
 * Which field name the reasoning arrived under. A model reads back only the key
 * it wrote itself, so this is what to echo when replaying the message.
 */
export function getReasoningField(message: {
  [key in ReasoningField]?: string | null
}): ReasoningField | null {
  if (message.reasoning_content) return 'reasoning_content'
  if (message.reasoning) return 'reasoning'
  return null
}

export type CompleteWithToolsResult = {
  responses: CompletionResponse[]
  messages: ChatMessage[]
  last_response: CompletionResponse
  /** last response message from llm, not including tool call result or additional user message */
  last_message: CompletionMessage
  finish_reason: ChatCompletion['choices'][number]['finish_reason']
  logprobs: ChatCompletionChunk.Choice.Logprobs | null
  steps: number
  max_steps_exceeded: boolean
  total_usage: Usage
}

export class Client {
  client: OpenAI
  default_model: string
  tools: ToolRegistry
  runner: Runner
  max_steps: number
  default_continue_message: string
  inject_continue_attempt_count: boolean

  constructor(args: {
    client: OpenAI
    default_model: string
    tools?: ToolRegistry
    runner: Runner
    max_steps: number
    default_continue_message?: string
    /** default true */
    inject_continue_attempt_count?: boolean
  }) {
    this.client = args.client
    this.default_model = args.default_model
    this.tools = args.tools ?? new ToolRegistry()
    this.runner = args.runner
    this.max_steps = args.max_steps
    this.default_continue_message =
      args.default_continue_message ||
      'Continue until the terminate condition is met.'
    this.inject_continue_attempt_count =
      args.inject_continue_attempt_count ?? true
  }

  clone(): Client {
    let client = new Client({
      client: this.client,
      default_model: this.default_model,
      tools: this.tools.clone(),
      runner: this.runner.clone(),
      max_steps: this.max_steps,
      default_continue_message: this.default_continue_message,
      inject_continue_attempt_count: this.inject_continue_attempt_count,
    })
    return client
  }

  addFunction<T>(args: AddFunctionArgs<T>) {
    this.tools.addFunction(args)
  }

  private createCompletionArgs(
    args: CompleteArgs,
  ): ChatCompletionCreateParamsBase {
    return {
      ...args,
      model: args.model || this.default_model,
      tools: args.tools ?? this.tools.tools,
      tool_choice: args.tool_choice || 'auto',
      parallel_tool_calls: args.parallel_tool_calls ?? true,
    } satisfies ChatCompletionCreateParamsBase
  }

  /** @description wait until entire response is generated */
  async complete(args: CompleteArgs): Promise<CompletionResponse> {
    // The provider's response is returned as-is: the reasoning arrives under
    // whichever field name that provider uses, and is left untouched so replaying
    // the message echoes the same key back. Read it with `getReasoning(message)`.
    const response = await this.client.chat.completions.create(
      this.createCompletionArgs(args),
    )
    return response as CompletionResponse
  }

  /** @description create a stream of response chunks as it is generated */
  async stream(args: CompleteArgs): Promise<Stream<StreamChunk>> {
    let params: ChatCompletionCreateParamsBase = this.createCompletionArgs(args)
    params.stream = true
    const stream = await this.client.chat.completions.create(params)
    return stream as Stream<StreamChunk>
  }

  async collectStream(args: {
    context: CreateCompletionLoopContext
    callbacks?: CompleteStreamLoopEventListeners
    stream: Stream<StreamChunk>
  }): Promise<StreamResponse> {
    let { callbacks, stream } = args
    let creation_context = args.context

    // expand all event listeners, so it is easy to spot out missing invokes
    let {
      // Stream Callbacks
      onStreamStart,
      onChunk,
      onChunkDelta,
      onFinish,
      onStreamEnd,

      // Part Callbacks
      onPartStart,
      onPartEnd,

      // Role Callbacks
      onRole,

      // Reasoning Content Callbacks
      onReasoningContentStart,
      onReasoningContentDelta,
      onReasoningContentEnd,

      // Content Callbacks
      onContentStart,
      onContentDelta,
      onContentEnd,

      // Refusal Callbacks
      onRefusalStart,
      onRefusalDelta,
      onRefusalEnd,

      // Tool Calls Callbacks
      onToolCallsStart,
      onToolCallsDelta,
      onToolCallsEnd,
      // Each Tool Call Callbacks
      onToolCallStart,
      onToolCallDelta,
      onToolCallEnd,
      // Tool Call Name Callbacks
      onToolCallNameStart,
      onToolCallNameDelta,
      onToolCallNameEnd,
      // Tool Call Arguments Callbacks
      onToolCallArgumentsStart,
      onToolCallArgumentsDelta,
      onToolCallArgumentsEnd,
    } = callbacks ?? {}

    let response = new StreamResponse()

    let last_context: CompletionStreamChunkContext | undefined
    let last_part: CompletionStreamPart | undefined
    let last_tool_call: (ToolCall & { type: 'function' }) | undefined
    let last_tool_call_mode: CompletionStreamToolCallPart = 'idle'

    async function startPart(
      context: CompletionStreamChunkContext,
      part: CompletionStreamPart,
    ) {
      if (last_part) {
        await endPart(context, last_part)
      }
      if (onPartStart) {
        await onPartStart({ ...context, part })
      }
      last_context = context
      last_part = part
    }

    /**
     * End a part: first its typed callback (e.g. onContentEnd), then the generic
     * onPartEnd, matching the event order in the type docs.
     */
    async function endPart(
      context: CompletionStreamChunkContext,
      part: CompletionStreamPart,
    ) {
      if (part === 'reasoning' && onReasoningContentEnd) {
        await onReasoningContentEnd({
          ...context,
          reasoning_content: response.reasoning_content,
        })
      }
      if (part === 'content' && onContentEnd) {
        await onContentEnd({
          ...context,
          content: response.content,
        })
      }
      if (part === 'refusal' && onRefusalEnd) {
        await onRefusalEnd({
          ...context,
          refusal: response.refusal,
        })
      }
      if (part === 'tool_calls' && last_tool_call) {
        await endToolCall(context, last_tool_call)
        if (onToolCallsEnd) {
          await onToolCallsEnd({
            ...context,
            tool_calls: response.tool_calls,
          })
        }
        last_tool_call = undefined
      }
      if (onPartEnd) {
        await onPartEnd({ ...context, part })
      }
    }

    /** End the current part, if any. Clears it so it is not reported twice. */
    async function flushPart(context: CompletionStreamChunkContext) {
      if (last_part) {
        await endPart(context, last_part)
        last_part = undefined
      }
    }

    async function endToolCall(
      context: CompletionStreamChunkContext,
      last_tool_call: ToolCall & { type: 'function' },
    ) {
      if (last_tool_call_mode === 'name' && onToolCallNameEnd) {
        await onToolCallNameEnd({
          ...context,
          tool_call: last_tool_call,
          function_name: last_tool_call.function.name,
        })
      }
      if (last_tool_call_mode === 'arguments' && onToolCallArgumentsEnd) {
        await onToolCallArgumentsEnd({
          ...context,
          tool_call: last_tool_call,
          function_arguments: last_tool_call.function.arguments,
        })
      }
      last_tool_call_mode = 'idle'
      if (onToolCallEnd) {
        await onToolCallEnd({
          ...context,
          tool_call: last_tool_call,
        })
      }
    }

    if (onStreamStart) {
      await onStreamStart(creation_context)
    }

    let index = -1
    for await (const chunk of stream) {
      index++
      let context: CompletionStreamChunkContext = {
        ...creation_context,
        response,
        chunk_index: index,
        chunk,
      }
      if (onChunk) {
        await onChunk(context)
      }

      // copy fields from response chunk
      if (chunk.id) {
        response.id = chunk.id
      }
      if (chunk.created) {
        response.created = chunk.created
      }
      if (chunk.model) {
        response.model = chunk.model
      }
      if (chunk.moderation) {
        response.moderation = chunk.moderation
      }
      if (chunk.service_tier) {
        response.service_tier = chunk.service_tier
      }
      if (chunk.system_fingerprint) {
        response.system_fingerprint = chunk.system_fingerprint
      }
      if (chunk.usage) {
        response.usage = chunk.usage
      }
      if (chunk.cost !== undefined) {
        response.cost = chunk.cost
      }
      if (chunk.normalizedUsage) {
        response.normalizedUsage = chunk.normalizedUsage
      }

      let choice = chunk.choices[0]
      if (!choice) {
        continue
      }

      let { delta, finish_reason } = choice

      if (finish_reason) {
        response.finish_reason = finish_reason
      }
      if (choice.logprobs) {
        response.logprobs = choice.logprobs
      }

      if (delta && onChunkDelta) {
        await onChunkDelta({
          ...context,
          delta,
        })
      }

      if (delta.role && delta.role !== response.role) {
        if (onRole) {
          await onRole({ ...context, role: delta.role })
        }
        response.role = delta.role
      }

      let reasoning_delta = getReasoning(delta)
      if (reasoning_delta) {
        response.reasoning_field ??= getReasoningField(delta)
        if (last_part !== 'reasoning') {
          await startPart(context, 'reasoning')
          if (onReasoningContentStart) {
            await onReasoningContentStart(context)
          }
        }
        if (onReasoningContentDelta) {
          await onReasoningContentDelta({
            ...context,
            reasoning_content_acc: response.reasoning_content,
            reasoning_content_delta: reasoning_delta,
          })
        }
        response.reasoning_content += reasoning_delta
      }

      if (delta.content) {
        if (last_part !== 'content') {
          await startPart(context, 'content')
          if (onContentStart) {
            await onContentStart(context)
          }
        }
        if (onContentDelta) {
          await onContentDelta({
            ...context,
            content_acc: response.content,
            content_delta: delta.content,
          })
        }
        response.content += delta.content
      }

      if (delta.refusal) {
        if (last_part !== 'refusal') {
          await startPart(context, 'refusal')
          if (onRefusalStart) {
            await onRefusalStart(context)
          }
        }
        if (onRefusalDelta) {
          await onRefusalDelta({
            ...context,
            refusal_acc: response.refusal,
            refusal_delta: delta.refusal,
          })
        }
        response.refusal += delta.refusal
      }

      if (delta.tool_calls) {
        if (last_part !== 'tool_calls') {
          await startPart(context, 'tool_calls')
          if (onToolCallsStart) {
            await onToolCallsStart(context)
          }
        }
        if (onToolCallsDelta) {
          await onToolCallsDelta({
            ...context,
            tool_calls_acc: response.tool_calls,
            tool_calls_delta: delta.tool_calls,
          })
        }
        for (let tool_call_delta of delta.tool_calls) {
          // FIXME check if it is possible to stream multiple tool calls in parallel (if it is not always in serial, we will need to track the delta and end of each tool call with overlapping storyline)
          if (
            last_tool_call &&
            last_tool_call.index !== tool_call_delta.index
          ) {
            await endToolCall(context, last_tool_call)
            last_tool_call = undefined
          }

          let function_delta = tool_call_delta.function
          if (!function_delta) {
            continue
          }

          let tool_call_acc = (response.tool_calls[tool_call_delta.index] ||= {
            index: tool_call_delta.index,
            id: '',
            type: 'function',
            function: {
              name: '',
              arguments: '',
            },
          })
          let function_acc = tool_call_acc.function

          if (tool_call_delta.id) {
            tool_call_acc.id = tool_call_delta.id
          }

          if (tool_call_delta.type) {
            tool_call_acc.type = tool_call_delta.type
          }

          if (last_tool_call !== tool_call_acc) {
            if (onToolCallStart) {
              await onToolCallStart({ ...context, tool_call: tool_call_acc })
            }
          }

          if (function_delta.name) {
            if (
              last_tool_call &&
              last_tool_call_mode === 'arguments' &&
              onToolCallArgumentsEnd
            ) {
              await onToolCallArgumentsEnd({
                ...context,
                tool_call: last_tool_call,
                function_arguments: last_tool_call.function.arguments,
              })
            }
            last_tool_call_mode = 'name'
            if (!function_acc.name && onToolCallNameStart) {
              await onToolCallNameStart({
                ...context,
                tool_call: tool_call_acc,
              })
            }
            if (onToolCallNameDelta) {
              await onToolCallNameDelta({
                ...context,
                tool_call: tool_call_acc,
                function_name_acc: function_acc.name,
                function_name_delta: function_delta.name,
              })
            }
            function_acc.name += function_delta.name
          }

          if (function_delta.arguments) {
            if (
              last_tool_call &&
              last_tool_call_mode === 'name' &&
              onToolCallNameEnd
            ) {
              await onToolCallNameEnd({
                ...context,
                tool_call: last_tool_call,
                function_name: last_tool_call.function.name,
              })
            }
            last_tool_call_mode = 'arguments'
            if (!function_acc.arguments && onToolCallArgumentsStart) {
              await onToolCallArgumentsStart({
                ...context,
                tool_call: tool_call_acc,
              })
            }
            if (onToolCallArgumentsDelta) {
              await onToolCallArgumentsDelta({
                ...context,
                tool_call: tool_call_acc,
                function_arguments_acc: function_acc.arguments,
                function_arguments_delta: function_delta.arguments,
              })
            }
            function_acc.arguments += function_delta.arguments
          }

          if (onToolCallDelta) {
            await onToolCallDelta({
              ...context,
              tool_call_acc,
              tool_call_delta,
            })
          }

          last_tool_call = tool_call_acc
        }
      }

      if (finish_reason) {
        await flushPart(context)
        if (onFinish) {
          await onFinish({
            ...context,
            finish_reason,
          })
        }
      }
    }

    // close any part left open when the stream ended without a finish_reason
    if (last_part && last_context) {
      await endPart(last_context, last_part)
      last_part = undefined
    }

    if (onStreamEnd) {
      await onStreamEnd({ ...creation_context, response })
    }

    return response
  }

  /**
   * @description run one tool call and push its result to `context.newMessages`.
   * Every failure becomes the tool result content (a rejection from either
   * guard, a parse failure, an unregistered function or a thrown callback), and
   * the loop continues. See {@link ToolCallGuard} for the order.
   */
  private async callTool(
    args: ReceivedCompletionLoopContext & {
      tool_registry: ToolRegistry
      tool_call: ToolCall
    } & ToolCallGuard,
  ): Promise<ToolCallRecord> {
    let {
      tool_registry,
      guardArgumentParsing,
      guardToolCall,
      tool_call,
      ...rest
    } = args
    let name: string | undefined
    let input: unknown
    let output: string
    try {
      let guardResult = await guardArgumentParsing(args)
      if (guardResult !== true) {
        throw guardResult
      }
      let resolved = tool_registry.resolveFunction(tool_call)
      let { func, input_string } = resolved
      name = resolved.name
      input = tool_registry.parseArgument(func, input_string)
      guardResult = await guardToolCall({
        ...rest,
        tool_call,
        input,
      })
      if (guardResult !== true) {
        throw guardResult
      }
      output = await func.callback(input)
    } catch (error) {
      output = String(error)
      if (!output.includes('Error:')) {
        output = 'Error: ' + output
      }
    }
    let tool_message: ChatCompletionToolMessageParam = {
      role: 'tool',
      tool_call_id: args.tool_call.id,
      content: output,
    }
    return {
      tool_call,
      tool_message,
      name,
      input,
      output,
    }
  }

  /**
   * @description helper function to loop until all tool calls are completed.
   *
   * Remark: only handling the first choice of the response message at the moment.
   */
  private async loopWithTools(
    create_args: CompleteWithToolsArgs & {
      complete(args: {
        context: CreateCompletionLoopContext
        complete_args: CompleteArgs
      }): Promise<CompletionResponse>
    },
  ): Promise<CompleteWithToolsResult> {
    let {
      guardArgumentParsing,
      guardToolCall,
      shouldTerminate,
      callbacks,
      complete,
    } = create_args

    let max_steps = create_args.max_steps ?? this.max_steps
    if (!(max_steps >= 1)) {
      throw new Error('max_steps must be at least 1')
    }

    let tool_registry = create_args.tool_registry ?? this.tools

    // expand all event listeners, so it is easy to spot out missing invokes
    let { onResponse, onMessage, onToolCallResult } = callbacks ?? {}

    let new_responses: CompletionResponse[] = []
    let new_messages: Array<ChatMessage> = []

    let create_context: CreateCompletionLoopContext = {
      create_args,
      new_responses,
      new_messages,
    }

    let total_usage = {
      completion_tokens: 0,
      prompt_tokens: 0,
      total_tokens: 0,
      completion_tokens_details: {
        accepted_prediction_tokens: 0,
        audio_tokens: 0,
        reasoning_tokens: 0,
        rejected_prediction_tokens: 0,
      },
      prompt_tokens_details: {
        audio_tokens: 0,
        cache_write_tokens: 0,
        cached_tokens: 0,
      },
    } satisfies CompletionUsage

    let steps = 0
    let max_steps_exceeded = false
    let continue_attempts = 0
    for (;;) {
      if (steps >= max_steps) {
        max_steps_exceeded = true
        break
      }
      steps++
      let new_response = await complete({
        context: create_context,
        complete_args: {
          ...create_args,
          messages: [...create_args.messages, ...new_messages],
        },
      })
      new_responses.push(new_response)

      if (new_response.usage) {
        let usage = new_response.usage
        total_usage.completion_tokens += usage.completion_tokens || 0
        total_usage.prompt_tokens += usage.prompt_tokens || 0
        total_usage.total_tokens += usage.total_tokens || 0
        if (new_response.usage.completion_tokens_details) {
          let total = total_usage.completion_tokens_details
          let usage = new_response.usage.completion_tokens_details
          total.accepted_prediction_tokens +=
            usage.accepted_prediction_tokens || 0
          total.audio_tokens += usage.audio_tokens || 0
          total.reasoning_tokens += usage.reasoning_tokens || 0
          total.rejected_prediction_tokens +=
            usage.rejected_prediction_tokens || 0
        }
        if (new_response.usage.prompt_tokens_details) {
          let total = total_usage.prompt_tokens_details
          let usage = new_response.usage.prompt_tokens_details
          total.audio_tokens += usage.audio_tokens || 0
          total.cache_write_tokens += usage.cache_write_tokens || 0
          total.cached_tokens += usage.cached_tokens || 0
        }
      }

      let choice = new_response.choices[0]
      if (!choice) {
        throw new Error('no choice in the response')
      }

      let new_message = choice.message
      new_messages.push(new_message)

      let context: ReceivedCompletionLoopContext = {
        create_args,
        new_responses,
        new_messages,
        response: new_response,
        completion_message: new_message,
        total_usage,
      }

      if (onResponse) {
        await onResponse(context)
      }
      if (onMessage) {
        await onMessage({ ...context, type: 'completion' })
      }

      switch (choice.finish_reason) {
        case 'length':
          if (steps > 1) {
            // TODO auto trigger compaction, then retry the step
          }
          // else likely the max_token is too low, e.g. the reasoning already used up all the tokens quota
          throw new ResponseTooLongError(
            create_args.max_completion_tokens ??
              create_args.max_tokens ??
              undefined,
            new_response.usage,
          )
        case 'content_filter':
          throw new Error('response blocked/filtered by provider')
        case 'stop':
        case 'tool_calls':
        case 'function_call':
          break
        default: {
          let reason = choice.finish_reason satisfies never
          throw new Error(`unknown finish reason: ${reason}`)
        }
      }

      let tool_calls = new_message.tool_calls || []
      let tool_call_record_promises: Array<Promise<ToolCallRecord>> = []
      for (let index = 0; index < tool_calls.length; index++) {
        let tool_call = Object.assign(tool_calls[index], {
          index,
        })
        tool_call_record_promises.push(
          this.runner.run(async () => {
            let tool_call_record = await this.callTool({
              ...context,
              tool_registry,
              tool_call,
              guardArgumentParsing,
              guardToolCall,
            })
            new_messages.push(tool_call_record.tool_message)
            if (onMessage) {
              await onMessage({
                ...context,
                type: 'tool',
                ...tool_call_record,
              })
            }
            if (onToolCallResult) {
              await onToolCallResult({
                ...context,
                ...tool_call_record,
              })
            }
            return tool_call_record
          }),
        )
      }
      let tool_call_records = await Promise.all(tool_call_record_promises)

      if (tool_calls.length > 0) {
        continue_attempts = 0
      }

      let terminateResult = await shouldTerminate({
        ...context,
        tool_calls: tool_call_records,
        continue_attempts: continue_attempts + 1,
      })
      if (terminateResult === true) {
        break
      }
      // give fallback continue message if not doing tool call, so the loop can be continued
      if (!terminateResult && tool_calls.length === 0) {
        terminateResult = this.default_continue_message
      }
      if (terminateResult) {
        continue_attempts++
        if (this.inject_continue_attempt_count) {
          terminateResult += ` (attempt ${continue_attempts})`
        }
        let message: ChatCompletionUserMessageParam = {
          role: 'user',
          content: terminateResult,
        }
        new_messages.push(message)
        if (onMessage) {
          await onMessage({
            ...context,
            type: 'continue',
            continue_message: terminateResult,
          })
        }
      }
    }

    let last_response = new_responses[new_responses.length - 1]
    let last_choice = last_response.choices[0]

    return {
      responses: new_responses,
      messages: new_messages,
      last_response,
      finish_reason: last_choice?.finish_reason,
      logprobs: last_choice?.logprobs,
      last_message: last_choice.message,
      steps,
      max_steps_exceeded,
      total_usage,
    } satisfies CompleteWithToolsResult
  }

  /**
   * @description helper function to loop until all tool calls are completed.
   *
   * Remark: only handling the first choice of the response message at the moment.
   */
  async completeWithTools(
    create_args: CompleteWithToolsArgs,
  ): Promise<CompleteWithToolsResult> {
    return await this.loopWithTools({
      ...create_args,
      complete: args => this.complete(args.complete_args),
    })
  }

  /**
   * @description streaming version of looping with tool calling, using collectStream internally.
   */
  async streamWithTools(
    create_args: StreamWithToolsArgs,
  ): Promise<CompleteWithToolsResult> {
    let { callbacks } = create_args
    return await this.loopWithTools({
      stream_options: { include_usage: true },
      ...create_args,
      complete: async args => {
        let stream = await this.stream(args.complete_args)
        let result = await this.collectStream({
          context: args.context,
          callbacks,
          stream,
        })
        return result.toCompletionResponse()
      },
    })
  }
}

export class ResponseTooLongError extends Error {
  constructor(
    public max_tokens: number | undefined,
    public usage: ChatCompletion['usage'] | undefined,
  ) {
    let message = 'response too long'
    if (max_tokens) {
      message += ` (max ${max_tokens} tokens)`
    }
    if (usage?.completion_tokens) {
      message += ` (used ${usage.completion_tokens} tokens)`
    }
    super(message)
  }
}

export class StreamResponse {
  // from response chunk
  id: string | undefined = undefined
  created: number | undefined = undefined
  model: string | undefined = undefined
  moderation: ChatCompletionChunk.Moderation | undefined = undefined
  service_tier: ChatCompletion['service_tier'] | undefined = undefined
  system_fingerprint: ChatCompletion['system_fingerprint'] | undefined =
    undefined
  usage: ChatCompletion['usage'] | undefined = undefined
  cost: number | string | undefined = undefined
  normalizedUsage: StreamChunk['normalizedUsage'] = undefined

  // from delta in first choice
  role: ChatCompletionMessageParam['role'] | undefined = undefined
  // normalized from either `reasoning_content` or `reasoning`, see getReasoning
  reasoning_content: string = ''
  // which provider key the reasoning arrived under, echoed back on replay
  reasoning_field: ReasoningField | null = null
  // TODO consider content as Array<Text|Refusal> for partially masked content
  content: string = ''
  refusal: string = ''
  tool_calls: (ToolCall & { type: 'function' })[] = []
  // TODO support annotations, audio, etc.
  finish_reason: ChatCompletionChunk['choices'][number]['finish_reason'] = null
  logprobs: ChatCompletionChunk.Choice.Logprobs | null = null

  toCompletionResponse(): CompletionResponse {
    // check fields in response chunk
    if (!this.id) {
      throw new Error('no yet received response chunk (no id)')
    }
    if (!this.created) {
      throw new Error('no yet received response chunk (no created)')
    }
    if (!this.model) {
      throw new Error('no yet received response chunk (no model)')
    }

    return {
      id: this.id,
      choices: [this.toChoice()],
      created: this.created,
      model: this.model,
      object: 'chat.completion',
      moderation: this.moderation,
      service_tier: this.service_tier,
      system_fingerprint: this.system_fingerprint,
      usage: this.usage,
    } satisfies CompletionResponse
  }

  toChoice(): CompletionChoice {
    if (!this.finish_reason) {
      throw new Error('not yet received message finish reason')
    }
    return {
      finish_reason: this.finish_reason,
      index: 0,
      logprobs: this.logprobs,
      message: this.toMessage(),
    } satisfies CompletionChoice
  }

  toMessage(): CompletionMessage {
    if (!this.role) {
      throw new Error('no yet received message (no role)')
    }
    if (this.role !== 'assistant') {
      throw new Error('only assistant role is supported')
    }
    let reasoning = this.reasoning_content.trim() || null
    // echo the provider's own key so the model reads it back on replay; do not
    // rewrite it to a single canonical name (a model reads only the key it wrote)
    let message: CompletionMessage = {
      role: this.role,
      content: this.content.trim() || null,
      refusal: this.refusal.trim() || null,
      annotations: undefined, // not supported yet
      audio: undefined, // not supported yet
      function_call: undefined, // replaced by tool_calls
      tool_calls: this.tool_calls.length > 0 ? this.tool_calls : undefined,
    }
    if (reasoning) {
      message[this.reasoning_field ?? 'reasoning_content'] = reasoning
    } else {
      message.reasoning_content = null
    }
    return message satisfies CompletionMessage
  }
}

export type CompletionResponse = ChatCompletion & {
  choices: Array<
    ChatCompletion['choices'][number] & {
      message: ChatCompletionMessageParam & {
        // some provider name it as `reasoning_content`, some as `reasoning`
        reasoning_content?: string | null
        reasoning?: string | null
      }
    }
  >
}

export type CompletionChoice = CompletionResponse['choices'][number]

export type CompletionMessage = CompletionChoice['message']

export type StreamChunk = ChatCompletionChunk & {
  choices: Array<
    ChatCompletionChunk['choices'][number] & {
      delta: ChatCompletionChunk['choices'][number]['delta'] & {
        // some provider name it as `reasoning_content`, some as `reasoning`
        reasoning_content?: string | null
        reasoning?: string | null
      }
    }
  >
  cost?: number | string
  normalizedUsage?: {
    inputTokens: number
    outputTokens: number
    reasoningTokens: number
    cacheReadTokens: number
    cacheWrite5mTokens: number
    cacheWrite1hTokens: number
  }
}

export type Delta = StreamChunk['choices'][number]['delta']

export type Usage = {
  completion_tokens: number
  prompt_tokens: number
  total_tokens: number
  completion_tokens_details: {
    accepted_prediction_tokens: number
    audio_tokens: number
    reasoning_tokens: number
    rejected_prediction_tokens: number
  }
  prompt_tokens_details: {
    audio_tokens: number
    cache_write_tokens: number
    cached_tokens: number
  }
}
