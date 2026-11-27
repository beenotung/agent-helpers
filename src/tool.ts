import { Parser, JsonSchema } from 'cast.ts'
import {
  ChatCompletionMessageToolCall,
  ChatCompletionTool,
  ChatCompletionFunctionTool,
  ChatCompletionToolMessageParam,
} from 'openai/resources/chat/completions'

type FunctionTool<T> = ChatCompletionFunctionTool & {
  callback: (args: T) => string | Promise<string>
  /** with `.parse(raw_input)->sanitized_input`, supplied when the function tool was registered */
  parser?: Parser<T>
}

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

  addFunction<T>(func: AddFunctionArgs<T>) {
    if (func.callback.length > 1) {
      throw new Error('Callback function cannot return multiple arguments')
    }
    if (this.functions.has(func.name)) {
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

  /** @description the parsed argument of the tool call */
  parseArgument(tool: ToolCall): unknown {
    let name: string
    let input_string: string
    if (tool.type === 'function') {
      name = tool.function.name
      input_string = tool.function.arguments
    } else if (tool.type === 'custom') {
      name = tool.custom.name
      input_string = tool.custom.input
    } else {
      return
    }
    let func = this.functions.get(name)
    if (!func || func.callback.length === 0) return {}
    let input = JSON.parse(input_string)
    return func.parser ? func.parser.parse(input) : input
  }

  /** @description will never throw error. Already wrapped in try-catch. */
  async callTool(tool: ToolCall): Promise<ToolCallResult> {
    let content: string
    try {
      content = await this.runToolCall(tool)
    } catch (error) {
      content = String(error)
      if (!content.includes('error') && !content.includes('Error')) {
        content = 'Error: ' + content
      }
    }
    return {
      role: 'tool',
      tool_call_id: tool.id,
      content: content,
    }
  }

  private async runToolCall(tool: ToolCall): Promise<string> {
    if (tool.type !== 'function') {
      throw new Error(`unknown tool type: ${tool.type}`)
    }
    let func = this.functions.get(tool.function.name)
    if (!func) {
      throw new Error(`callback function not registered: ${tool.function.name}`)
    }
    return await func.callback(tool.function.arguments)
  }
}
