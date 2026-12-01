import { Parser, JsonSchema } from 'cast.ts'
import {
  ChatCompletionMessageToolCall,
  ChatCompletionTool,
  ChatCompletionFunctionTool,
  ChatCompletionToolMessageParam,
} from 'openai/resources/chat/completions'

type FunctionTool<T> = ChatCompletionFunctionTool & {
  callback: (args: T) => string | Promise<string>
  /**
   * the cast.ts parser of the arguments,
   * supplied when the function tool was registered with a `Parser<T>`
   */
  parser?: Parser<T>
}

/**
 * A function tool to register.
 * Its callback receives the parsed input object as its single argument, or nothing at all for the no-argument variant.
 */
export type AddFunctionArgs<T> = {
  name: string
  description: string
} & (
  | {
      parameters: Parser<T> | Required<Parser<T>>['jsonSchema']
      callback: (args: T) => string | Promise<string>
    }
  | {
      callback: () => string | Promise<string>
    }
)

export type ToolCall = ChatCompletionMessageToolCall & {
  index: number
}

export type ToolCallResult = ChatCompletionToolMessageParam

export class ToolRegistry {
  tools: ChatCompletionTool[] = []
  functions: Map<string, FunctionTool<any>> = new Map()

  clone() {
    let registry = new ToolRegistry()
    registry.tools = this.tools.slice()
    registry.functions = new Map(this.functions)
    return registry
  }

  addFunction<T>(
    func: AddFunctionArgs<T>,
    options?: { omit_overwriting_warning?: boolean },
  ) {
    if (func.callback.length > 1) {
      throw new Error(
        'callback function can receive at most one object as argument',
      )
    }
    if (this.functions.has(func.name) && !options?.omit_overwriting_warning) {
      console.warn(`overriding function: ${func.name}`)
    }
    let parser: Parser<T> | undefined =
      'parameters' in func
        ? 'parse' in func.parameters
          ? func.parameters
          : undefined
        : undefined
    let parameters: JsonSchema | undefined =
      'parameters' in func
        ? 'jsonSchema' in func.parameters
          ? func.parameters.jsonSchema
          : func.parameters
        : undefined
    let tool: FunctionTool<T> = {
      type: 'function',
      function: {
        name: func.name,
        description: func.description,
        parameters,
      },
      callback: func.callback,
      parser,
    }
    this.tools.push(tool)
    this.functions.set(func.name, tool)
  }

  /**
   * Handles both the `function` and `custom` tool call types:
   * - the former reads `function.name` / `function.arguments`
   * - the latter `custom.name` / `custom.input`
   *
   * @throws when the tool call type is unknown, or when no function is registered under that name
   */
  resolveFunction(tool: ToolCall) {
    let name: string
    let input_string: string
    if (tool.type === 'function') {
      name = tool.function.name
      input_string = tool.function.arguments
    } else if (tool.type === 'custom') {
      name = tool.custom.name
      input_string = tool.custom.input
    } else {
      let { type } = tool satisfies never
      throw new Error(`unknown tool call type: ${type}`)
    }
    let func = this.functions.get(name)
    if (!func) {
      throw new Error(`tool call function not registered: ${name}`)
    }
    return { name, input_string, func }
  }

  /**
   * Returns `undefined` for a zero-argument callback, skipping any registered
   * parser. An empty argument string is treated as `undefined` before parsing.
   *
   * @throws when a non-empty string is not valid JSON, or when the parser
   * rejects the value.
   */
  parseArgument(func: FunctionTool<unknown>, input_string: string): unknown {
    let { callback, parser } = func
    if (callback.length === 0) return
    let input = input_string ? JSON.parse(input_string) : input_string
    if (parser) {
      input = parser.parse(input)
    }
    return input
  }
}
