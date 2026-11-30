# agent-helpers

Helpers for building tool-calling agents on top of the OpenAI chat completions API.

[![npm Package Version](https://img.shields.io/npm/v/agent-helpers)](https://www.npmjs.com/package/agent-helpers)

## Features

- Tool-call loop: `completeWithTools()` and `streamWithTools()` automatically run tools until the model stops requesting them
- Fine-grained streaming callbacks: reasoning, content, refusal and tool-call parts, including per-tool-call name/argument deltas
- Reasoning field compatibility: captures multiple variants of the field name (`reasoning_content`, `reasoning`)
- Two guard hooks: `guardArgumentParsing` screens each tool call before its arguments are parsed, and `guardToolCall` judges the parsed (and validated) input afterwards
- TypeScript typings included out of the box

## Installation

You can install this package using npm/pnpm/yarn/slnpm:

```bash
npm install agent-helpers
```

## Usage Example

```typescript
import { createClient, alwaysAllow } from 'agent-helpers'

let client = createClient({
  base_url: 'https://ollama.com/v1',
  api_key: process.env.API_KEY!,
  default_model: 'deepseek-v4.1-flash',
  concurrency: false,
})

client.addFunction({
  name: 'get_date',
  description: 'Get the current date, without the time part',
  callback: () => new Date().toDateString(),
})

let result = await client.completeWithTools({
  messages: [{ role: 'user', content: 'What is the date today?' }],
  guardArgumentParsing: alwaysAllow,
  guardToolCall: alwaysAllow,
})
```

## Tool Call Concurrency

`createClient` requires an explicit choice: one response can ask for several tool calls, and running them at once changes what your callbacks must tolerate.

- `concurrency: false` or `concurrency: 1` runs them one at a time (`SequentialRunner`).
- `concurrency: n` runs up to `n` at once (`ConcurrentRunner`).
- `runner: …` supplies any `Runner` implementation instead, which takes precedence over `concurrency`.

The bound belongs to the client, so it holds across turns rather than being reset for each response.

## Tool Parameters

`addFunction` takes three registration shapes, trading control against safety. All three register the same tool below, so what changes is the `parameters` block and whether you have to write the callback's type yourself. A callback returns a string, or a promise of one — `async` is only needed when the work actually awaits something — and that string becomes the tool result the model reads.

### No parameters

Omit `parameters` — the quick-start example above is this shape. The callback takes no argument, and `input` is `undefined`.

### Define parameters with a cast.ts parser

The tool's JSON schema is derived from a [cast.ts](https://github.com/beenotung/cast.ts) parser. Every call's arguments are parsed and validated before `guardToolCall` and the callback see them, and a rejected parse becomes the tool result, so the model is told what was wrong and can correct itself. The callback's `input` type is inferred from that same parser, so you never annotate it, and the schema and the type cannot drift apart — fields are required by default, unless wrapped in `optional()`. `input` on `guardToolCall` is this validated value rather than the raw `JSON.parse` output.

```typescript
import { object, int, string, optional } from 'cast.ts'

client.addFunction({
  name: 'search_flights',
  description: 'Search flights between two airports',
  parameters: object({
    origin: string({ description: 'IATA airport code, e.g. HKG' }),
    destination: string({ description: 'IATA airport code, e.g. NRT' }),
    passengers: int({ min: 1 }),
    note: optional(string()),
  }),
  callback: async input => {
    // input is { origin: string; destination: string; passengers: number; note?: string }
    let rows: { code: string }[] = await db.query(
      'select code from flights where origin = $1 and destination = $2 and seats >= $3',
      [input.origin, input.destination, input.passengers],
    )
    return rows.length === 0
      ? 'no flights found'
      : `${rows.length} flights found: ${rows.map(row => row.code).join(', ')}`
  },
})
```

### Define parameters with a JSON schema

If you already have a JSON schema, or do not want the cast.ts dependency, pass a plain JSON-Schema object instead. It is sent to the model as the tool definition, and the arguments are `JSON.parse`d before the callback runs — but they are **not** validated against that schema, so a wrong type reaches your code unchanged. Nothing links the callback's type to the schema above it, so the two can drift apart without a warning.

```typescript
type SearchFlightsArgs = {
  origin: string
  destination: string
  passengers: number
  note?: string
}

client.addFunction({
  name: 'search_flights',
  description: 'Search flights between two airports',
  parameters: {
    type: 'object',
    properties: {
      origin: { type: 'string', description: 'IATA airport code, e.g. HKG' },
      destination: { type: 'string', description: 'IATA airport code, e.g. NRT' },
      passengers: { type: 'integer', minimum: 1 },
      note: { type: 'string' },
    },
    required: ['origin', 'destination', 'passengers'],
  },
  callback: async (input: SearchFlightsArgs) => {
    let rows: { code: string }[] = await db.query(
      'select code from flights where origin = $1 and destination = $2 and seats >= $3',
      [input.origin, input.destination, input.passengers],
    )
    return rows.length === 0
      ? 'no flights found'
      : `${rows.length} flights found: ${rows.map(row => row.code).join(', ')}`
  },
})
```

In every shape the callback takes at most one argument — the parsed object, or nothing at all. Declaring a second parameter is a mistake, and `addFunction` throws.

## Typescript Signature

```typescript
export type CreateClientArgs = {
  base_url: string
  api_key: string
  default_model: string
  tools?: ToolRegistry
} & ({ runner: Runner } | { concurrency: number | false })

export function createClient(args: CreateClientArgs): Client

export type CompleteArgs = Omit<
  ChatCompletionCreateParamsBase,
  'stream' | 'model'
> & { model?: string }

export type CompleteWithToolsArgs = CompleteArgs &
  ToolCallGuard & {
    callbacks?: CompletionLoopEventListeners
  }

export type StreamWithToolsArgs = CompleteArgs &
  ToolCallGuard & { callbacks?: CompleteStreamLoopEventListeners }

export type ToolCallGuard = {
  /** screen the tool call before its arguments are parsed */
  guardArgumentParsing: (
    args: ReceivedCompletionLoopContext & { tool_call: ToolCall },
  ) => Result<true | RejectReason>
  /** judge the tool call after its arguments are parsed and validated */
  guardToolCall: (
    args: ReceivedCompletionLoopContext & {
      tool_call: ToolCall
      input: unknown
    },
  ) => Result<true | RejectReason>
}

export class Client {
  client: OpenAI
  default_model: string
  tools: ToolRegistry

  addFunction<T>(args: AddFunctionArgs<T>): void

  /** wait until entire response is generated */
  complete(args: CompleteArgs): Promise<CompletionResponse>

  /** create a stream of response chunks as it is generated */
  stream(args: CompleteArgs): Promise<Stream<StreamChunk>>

  /** loop until all tool calls are completed (non-streaming) */
  completeWithTools(
    args: CompleteWithToolsArgs,
  ): Promise<CompleteWithToolsResult>

  /** loop until all tool calls are completed (streaming) */
  streamWithTools(args: StreamWithToolsArgs): Promise<CompleteWithToolsResult>
}
```

Helper functions:

```typescript
export function getReasoning(message: {
  /** some providers name it `reasoning_content`, some `reasoning` */
  reasoning_content?: string | null
  reasoning?: string | null
}): string | null

export function alwaysAllow(): true

export function alwaysReject(): string

export function noop(): void
```

## Reasoning field names (advanced)

Thinking models return a reasoning trace (also called chain-of-thought) alongside the answer. **There is no standard field name for it**, so this package does not assume one.

See [`docs/reasoning-recall.md`](./docs/reasoning-recall.md) for the per-model table, the method to test a provider, and the reliability statistics.

| provider              | field name used     |
| --------------------- | ------------------- |
| LM Studio (llama.cpp) | `reasoning_content` |
| opencode zen          | `reasoning_content` |
| DeepSeek              | `reasoning_content` |
| Ollama Cloud          | `reasoning`         |
| Poe (aggregator)      | both, identical     |

`reasoning_text` is OpenAI **Responses-API-only** and never appears over chat completions.

- **Reading** is adaptive: `getReasoning()` returns whichever of the known field names is present (`reasoning_content` / `reasoning`), so your callbacks fire without configuration.
- **Replaying** is best-effort: whether a model reads a replayed reasoning field back is per-model and unreliable, and it reads only the field name it wrote itself. Do not depend on it.
- **Authoring** a reasoning field by hand: if you are building an assistant message yourself and do not know which field name the target provider reads, see the doc above.

## License

This project is licensed with [BSD-2-Clause](./LICENSE)

This is free, libre, and open-source software. It comes down to four essential freedoms [[ref]](https://seirdy.one/2021/01/27/whatsapp-and-the-domestication-of-users.html#fnref:2):

- The freedom to run the program as you wish, for any purpose
- The freedom to study how the program works, and change it so it does your computing as you wish
- The freedom to redistribute copies so you can help others
- The freedom to distribute copies of your modified versions to others
