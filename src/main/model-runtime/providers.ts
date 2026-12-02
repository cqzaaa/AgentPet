import { net } from 'electron'
import { ChatMessage, ChatOptions, ModelProvider, ModelRawRequest, ModelRawResponse } from './types'
import { mergeStreamingToolCall } from './tool-call-stream'

const TRANSIENT_HTTP_ATTEMPTS = 3
const THINK_OPEN_TAGS = ['<think>', '<thinking>']
const THINK_CLOSE_TAGS = ['</think>', '</thinking>']

export class ModelStreamInterruptedError extends Error {
  public readonly code: string
  public readonly partialContent: string
  public readonly partialReasoning: string
  public readonly partialToolCalls: any[]

  public constructor(params: {
    message: string
    code?: string
    partialContent?: string
    partialReasoning?: string
    partialToolCalls?: any[]
  }) {
    super(params.message)
    this.name = 'ModelStreamInterruptedError'
    this.code = params.code || 'stream_error'
    this.partialContent = params.partialContent || ''
    this.partialReasoning = params.partialReasoning || ''
    this.partialToolCalls = params.partialToolCalls || []
  }
}

export function getSsePayloadError(data: any): { message: string; code: string } | null {
  const error = data?.error
  if (!error) return null
  const message = typeof error === 'string'
    ? error
    : String(error.message || error.type || '模型流连接中断')
  const code = typeof error === 'object' && error
    ? String(error.code || error.type || 'stream_error')
    : 'stream_error'
  return { message, code }
}

function partialTagSuffixLength(value: string, tags: string[]): number {
  const lower = value.toLocaleLowerCase()
  const maximum = Math.min(value.length, Math.max(...tags.map(tag => tag.length)) - 1)
  for (let length = maximum; length > 0; length--) {
    const suffix = lower.slice(-length)
    if (tags.some(tag => tag.startsWith(suffix))) return length
  }
  return 0
}

class TaggedThinkingStream {
  private buffer = ''
  private thinking = false

  public push(chunk: string): { content: string; reasoning: string } {
    this.buffer += chunk
    let content = ''
    let reasoning = ''

    while (this.buffer) {
      const lower = this.buffer.toLocaleLowerCase()
      const tags = this.thinking ? THINK_CLOSE_TAGS : THINK_OPEN_TAGS
      const matches = tags
        .map(tag => ({ tag, index: lower.indexOf(tag) }))
        .filter(match => match.index >= 0)
        .sort((left, right) => left.index - right.index)
      const match = matches[0]
      if (match) {
        const before = this.buffer.slice(0, match.index)
        if (this.thinking) reasoning += before
        else content += before
        this.buffer = this.buffer.slice(match.index + match.tag.length)
        this.thinking = !this.thinking
        continue
      }

      const retained = partialTagSuffixLength(this.buffer, tags)
      const complete = this.buffer.slice(0, this.buffer.length - retained)
      if (this.thinking) reasoning += complete
      else content += complete
      this.buffer = this.buffer.slice(this.buffer.length - retained)
      break
    }

    return { content, reasoning }
  }

  public finish(): { content: string; reasoning: string } {
    const result = this.thinking
      ? { content: '', reasoning: this.buffer }
      : { content: this.buffer, reasoning: '' }
    this.buffer = ''
    return result
  }
}

function extractTaggedThinking(value: string): { content: string; reasoning: string } {
  const reasoning: string[] = []
  let content = value.replace(/<(think|thinking)>([\s\S]*?)<\/\1>/gi, (_match, _tag, detail) => {
    reasoning.push(String(detail).trim())
    return ''
  })
  content = content.replace(/<(?:think|thinking)>([\s\S]*)$/i, (_match, detail) => {
    reasoning.push(String(detail).trim())
    return ''
  })
  return { content: content.trim(), reasoning: reasoning.filter(Boolean).join('\n\n') }
}

export function isTransientHttpStatus(status: number): boolean {
  return status === 429 || status === 500 || status === 502 || status === 503 || status === 504
}

export function getTransientRetryDelayMs(attempt: number, retryAfter: string | null): number {
  if (retryAfter) {
    const seconds = Number(retryAfter)
    if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds * 1000, 10_000)

    const retryAt = Date.parse(retryAfter)
    if (Number.isFinite(retryAt)) return Math.min(Math.max(0, retryAt - Date.now()), 10_000)
  }

  return Math.min(750 * 2 ** attempt, 4_000)
}

function waitForRetry(delayMs: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(signal.reason || new Error('UserAborted'))

  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, delayMs)
    const onAbort = (): void => {
      clearTimeout(timer)
      reject(signal?.reason || new Error('UserAborted'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

export class OpenAICompatibleProvider implements ModelProvider {
  protected defaultBaseUrl: string = ''
  protected defaultModel: string = ''

  constructor(
    protected apiKey: string,
    protected baseUrl: string
  ) {}

  private async fetchWithTransientRetry(
    url: string,
    init: Parameters<typeof net.fetch>[1]
  ): Promise<Response> {
    for (let attempt = 0; ; attempt++) {
      const response = await net.fetch(url, init)
      if (!isTransientHttpStatus(response.status) || attempt >= TRANSIENT_HTTP_ATTEMPTS - 1) {
        return response
      }

      const delayMs = getTransientRetryDelayMs(attempt, response.headers.get('retry-after'))
      console.warn(
        `[ModelProvider] HTTP ${response.status}; retrying request ` +
        `(${attempt + 2}/${TRANSIENT_HTTP_ATTEMPTS}) in ${delayMs}ms`
      )
      try {
        await response.body?.cancel()
      } catch {
        // The error response may already be closed by the runtime.
      }
      await waitForRetry(delayMs, init?.signal || undefined)
    }
  }

  public async chat(messages: ChatMessage[], options: ChatOptions): Promise<ChatMessage> {
    const cleanApiKey = (this.apiKey || '').trim()
    const cleanBaseUrl = (this.baseUrl || this.defaultBaseUrl || '').trim().replace(/\/+$/, '')

    let url = `${cleanBaseUrl}/chat/completions`
    const headers: Record<string, string> = {
      'Content-Type': 'application/json'
    }

    if (cleanApiKey) {
      headers['Authorization'] = `Bearer ${cleanApiKey}`
    }

    const requestBody: any = {
      model: options.model || this.defaultModel,
      messages: messages.map(m => ({
        role: m.role,
        content: m.content,
        ...(m.name ? { name: m.name } : {}),
        ...(m.tool_call_id ? { tool_call_id: m.tool_call_id } : {}),
        ...(m.tool_calls ? { tool_calls: m.tool_calls } : {})
      })),
      temperature: options.temperature ?? 0.7
    }

    if (options.maxTokens) {
      requestBody.max_tokens = options.maxTokens
    }

    if (options.tools && options.tools.length > 0) {
      requestBody.tools = options.tools
      requestBody.tool_choice = options.tool_choice || 'auto'
    }

    const rawRequest: ModelRawRequest = { method: 'POST', url, headers, body: requestBody }
    const requestStartedAt = performance.now()

    const response = await this.fetchWithTransientRetry(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(requestBody),
      signal: options.signal
    })
    const headersMs = Math.round(performance.now() - requestStartedAt)

    if (!response.ok) {
      const errorText = await response.text()
      let displayError = errorText

      if (displayError.trim().toLowerCase().startsWith('<!doctype html') || displayError.toLowerCase().includes('<html')) {
        displayError = '服务端返回了 HTML 页面而非有效的 API 响应（通常是因为 Base URL 配置错误，例如填入了网页地址而非 API 接口地址）。请检查设置中的大模型 Base URL。'
      } else {
        try {
          const errObj = JSON.parse(errorText)
          if (errObj.error && errObj.error.message) {
            displayError = errObj.error.message
          }
        } catch (e) {
          // 忽略解析错误
        }
        if (displayError.length > 500) {
          displayError = displayError.substring(0, 500) + '... (省略过多内容)'
        }
      }

      if (response.status >= 500) {
        throw new Error(`[大模型服务端故障] 服务器遇到内部错误 (HTTP ${response.status})。可能是中转节点宕机或模型过载，请稍后重试。详情: ${displayError}`)
      } else if (response.status === 401 || response.status === 403) {
        throw new Error(`[鉴权失败] API Key 可能无效、未授权或已欠费 (HTTP ${response.status})。详情: ${displayError}`)
      } else if (response.status === 429) {
        throw new Error(`[请求限流] 您的请求过于频繁或额度已耗尽 (HTTP 429)。详情: ${displayError}`)
      }

      throw new Error(`HTTP ${response.status}: ${displayError}`)
    }

    const data: any = await response.json()
    const bodyMs = Math.round(performance.now() - requestStartedAt - headersMs)
    const choice = data.choices?.[0]
    const message = choice?.message

    if (!message) {
      throw new Error('未获取到有效的模型答复结构')
    }

    let reasoning_content = message.reasoning_content || ''
    let content = message.content || ''

    if (content) {
      const tagged = extractTaggedThinking(content)
      content = tagged.content
      if (!reasoning_content) reasoning_content = tagged.reasoning
    }

    const resultMessage: ChatMessage = {
      role: 'assistant',
      content,
      tool_calls: message.tool_calls,
      reasoning_content,
      raw_request: rawRequest,
      raw_response: {
        transport: 'json',
        status: response.status,
        contentType: response.headers.get('content-type') || undefined,
        body: data,
        timing: { headersMs, bodyMs, totalMs: Math.round(performance.now() - requestStartedAt) }
      }
    }

    if (data.usage) {
      resultMessage.usage = {
        prompt_tokens: data.usage.prompt_tokens || 0,
        completion_tokens: data.usage.completion_tokens || 0
      }
    }

    return resultMessage
  }

  // OpenAI-compatible providers commonly expose SSE through the same endpoint.
  // Keep the non-streaming method above as the compatibility fallback for providers
  // that do not honour `stream: true`.
  public async *chatStream(
    messages: ChatMessage[],
    options: ChatOptions
  ): AsyncGenerator<
    | { type: 'delta'; content: string; rawPayload?: unknown }
    | { type: 'reasoning_delta'; content: string; rawPayload?: unknown }
    | { type: 'tool_call_delta'; name?: string; argumentsDelta?: string; rawPayload?: unknown }
    | { type: 'raw_request'; request: ModelRawRequest }
    | { type: 'raw_response'; response: ModelRawResponse }
    | { type: 'message'; message: ChatMessage },
    void,
    unknown
  > {
    const cleanApiKey = (this.apiKey || '').trim()
    const cleanBaseUrl = (this.baseUrl || this.defaultBaseUrl || '').trim().replace(/\/+$/, '')
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    if (cleanApiKey) headers.Authorization = `Bearer ${cleanApiKey}`

    const requestBody: any = {
      model: options.model || this.defaultModel,
      messages: messages.map(m => ({
        role: m.role,
        content: m.content,
        ...(m.name ? { name: m.name } : {}),
        ...(m.tool_call_id ? { tool_call_id: m.tool_call_id } : {}),
        ...(m.tool_calls ? { tool_calls: m.tool_calls } : {})
      })),
      temperature: options.temperature ?? 0.7,
      stream: true,
      stream_options: { include_usage: true }
    }
    if (options.maxTokens) requestBody.max_tokens = options.maxTokens
    if (options.tools?.length) {
      requestBody.tools = options.tools
      requestBody.tool_choice = options.tool_choice || 'auto'
    }

    const url = `${cleanBaseUrl}/chat/completions`
    yield { type: 'raw_request', request: { method: 'POST', url, headers, body: requestBody } }
    const requestStartedAt = performance.now()
    const response = await this.fetchWithTransientRetry(url, {
      method: 'POST', headers, body: JSON.stringify(requestBody), signal: options.signal
    })
    const streamHeadersMs = Math.round(performance.now() - requestStartedAt)
    if (!response.ok) {
      const text = await response.text()
      // Older OpenAI-compatible gateways sometimes reject only the stream flag.
      // Preserve chat availability by falling back to the established JSON path.
      if (response.status === 400 && /stream|unknown parameter|unsupported/i.test(text)) {
        const message = await this.chat(messages, options)
        if (message.raw_request) yield { type: 'raw_request', request: message.raw_request }
        if (message.raw_response) yield { type: 'raw_response', response: {
          ...message.raw_response,
          timing: { ...message.raw_response.timing, streamHeadersMs, fallbackStatus: response.status, totalMs: Math.round(performance.now() - requestStartedAt) }
        } }
        yield { type: 'message', message }
        return
      }
      throw new Error(`HTTP ${response.status}: ${text.slice(0, 500)}`)
    }

    // Some compatible providers silently return ordinary JSON for stream requests.
    if (!response.headers.get('content-type')?.includes('text/event-stream') || !response.body) {
      const data: any = await response.json()
      const bodyMs = Math.round(performance.now() - requestStartedAt - streamHeadersMs)
      const message = data.choices?.[0]?.message
      if (!message) throw new Error('未获取到有效的模型回答结果')
      const tagged = extractTaggedThinking(message.content || '')
      const reasoningContent = message.reasoning_content || tagged.reasoning
      yield { type: 'raw_response', response: {
        transport: 'json',
        status: response.status,
        contentType: response.headers.get('content-type') || undefined,
        timing: { headersMs: streamHeadersMs, bodyMs, totalMs: Math.round(performance.now() - requestStartedAt) },
        body: data
      } }
      if (reasoningContent) yield { type: 'reasoning_delta', content: reasoningContent }
      yield { type: 'message', message: {
        role: 'assistant', content: tagged.content, tool_calls: message.tool_calls,
        reasoning_content: reasoningContent, usage: data.usage
      } }
      return
    }

    const decoder = new TextDecoder()
    let buffer = ''
    let content = ''
    let reasoning = ''
    let usage: ChatMessage['usage']
    const toolCalls: any[] = []
    const rawEvents: unknown[] = []
    let sawDone = false
    let firstChunkMs: number | undefined
    let sawFinishReason = false
    let streamFailure: { message: string; code: string } | null = null

    const taggedThinking = new TaggedThinkingStream()
    const consume = (payload: string): {
      content: string
      reasoning: string
      toolCall?: { name?: string; argumentsDelta?: string }
      rawPayload: unknown
    } | null => {
      if (!payload) return null
      if (payload === '[DONE]') {
        sawDone = true
        return null
      }
      let data: any
      try {
        data = JSON.parse(payload)
        rawEvents.push(data)
      } catch {
        rawEvents.push(payload)
        return null
      }
      const payloadError = getSsePayloadError(data)
      if (payloadError) {
        streamFailure = payloadError
        return null
      }
      if (data.usage) usage = { prompt_tokens: data.usage.prompt_tokens || 0, completion_tokens: data.usage.completion_tokens || 0 }
      const choice = data.choices?.[0]
      if (choice?.finish_reason) sawFinishReason = true
      const delta = choice?.delta
      if (!delta) return null
      let contentDelta = ''
      let reasoningDelta = ''
      if (typeof delta.content === 'string') {
        const tagged = taggedThinking.push(delta.content)
        contentDelta = tagged.content
        reasoningDelta = tagged.reasoning
        content += contentDelta
        reasoning += reasoningDelta
      }
      if (typeof delta.reasoning_content === 'string') {
        reasoning += delta.reasoning_content
        reasoningDelta += delta.reasoning_content
      }
      let sawToolCallDelta = false
      let toolCallName: string | undefined
      let toolCallArgumentsDelta = ''
      for (const partial of delta.tool_calls || []) {
        mergeStreamingToolCall(toolCalls, partial)
        sawToolCallDelta = true
        const targetIndex = typeof partial?.index === 'number' && partial.index >= 0
          ? partial.index
          : Math.max(0, toolCalls.length - 1)
        const resolvedName = toolCalls[targetIndex]?.function?.name || partial?.function?.name
        if (typeof resolvedName === 'string' && resolvedName) toolCallName = resolvedName
        if (typeof partial?.function?.arguments === 'string' && partial.function.arguments) {
          toolCallArgumentsDelta += partial.function.arguments
        }
      }
      return {
        content: contentDelta,
        reasoning: reasoningDelta,
        ...(sawToolCallDelta
          ? { toolCall: { name: toolCallName, argumentsDelta: toolCallArgumentsDelta || undefined } }
          : {}),
        rawPayload: data
      }
    }

    try {
      streamBody: for await (const chunk of response.body as any) {
        firstChunkMs ??= Math.round(performance.now() - requestStartedAt)
        buffer += decoder.decode(chunk, { stream: true })
        const events = buffer.split(/\r?\n\r?\n/)
        buffer = events.pop() || ''
        for (const event of events) {
          const payload = event.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5).trim()).join('')
          const delta = consume(payload)
          if (delta?.reasoning) yield { type: 'reasoning_delta', content: delta.reasoning, rawPayload: delta.rawPayload }
          if (delta?.content) yield { type: 'delta', content: delta.content, rawPayload: delta.rawPayload }
          if (delta?.toolCall) {
            yield {
              type: 'tool_call_delta',
              name: delta.toolCall.name,
              argumentsDelta: delta.toolCall.argumentsDelta,
              rawPayload: delta.rawPayload
            }
          }
          if (streamFailure) break streamBody
        }
      }
    } catch (error) {
      streamFailure = {
        message: error instanceof Error ? error.message : String(error),
        code: 'stream_transport_error'
      }
    }
    if (streamFailure) {
      try { await response.body.cancel() } catch { /* The gateway may already have closed the stream. */ }
    } else {
      buffer += decoder.decode()
      const trailing = buffer.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5).trim()).join('')
      const delta = consume(trailing)
      if (delta?.reasoning) yield { type: 'reasoning_delta', content: delta.reasoning, rawPayload: delta.rawPayload }
      if (delta?.content) yield { type: 'delta', content: delta.content, rawPayload: delta.rawPayload }
      if (delta?.toolCall) {
        yield {
          type: 'tool_call_delta',
          name: delta.toolCall.name,
          argumentsDelta: delta.toolCall.argumentsDelta,
          rawPayload: delta.rawPayload
        }
      }
    }
    const taggedTail = taggedThinking.finish()
    if (taggedTail.reasoning) {
      reasoning += taggedTail.reasoning
      yield { type: 'reasoning_delta', content: taggedTail.reasoning }
    }
    if (taggedTail.content) {
      content += taggedTail.content
      yield { type: 'delta', content: taggedTail.content }
    }
    yield { type: 'raw_response', response: {
      transport: 'sse',
      status: response.status,
      contentType: response.headers.get('content-type') || undefined,
      timing: { headersMs: streamHeadersMs, firstChunkMs, totalMs: Math.round(performance.now() - requestStartedAt) },
      events: rawEvents
    } }
    if (streamFailure) {
      throw new ModelStreamInterruptedError({
        message: streamFailure.message,
        code: streamFailure.code,
        partialContent: content,
        partialReasoning: reasoning,
        partialToolCalls: toolCalls
      })
    }
    if (!sawDone && !sawFinishReason) {
      throw new ModelStreamInterruptedError({
        message: '模型流在完成标记之前断开',
        code: 'incomplete_stream',
        partialContent: content,
        partialReasoning: reasoning,
        partialToolCalls: toolCalls
      })
    }
    yield { type: 'message', message: { role: 'assistant', content, reasoning_content: reasoning, tool_calls: toolCalls.length ? toolCalls : undefined, usage } }
  }
}

export class OpenAIProvider extends OpenAICompatibleProvider {
  protected defaultBaseUrl = 'https://api.openai.com/v1'
  protected defaultModel = 'gpt-4o-mini'
}

export class GeminiProvider extends OpenAICompatibleProvider {
  protected defaultBaseUrl = 'https://generativelanguage.googleapis.com/v1beta/openai'
  protected defaultModel = 'gemini-1.5-flash'
}

export class DeepSeekProvider extends OpenAICompatibleProvider {
  protected defaultBaseUrl = 'https://api.deepseek.com/v1'
  protected defaultModel = 'deepseek-chat'
}

export class OllamaProvider extends OpenAICompatibleProvider {
  protected defaultBaseUrl = 'http://localhost:11434/v1'
  protected defaultModel = 'llama3'
}

export class CustomProvider extends OpenAICompatibleProvider {
  // 遵循完全自定义的 baseUrl 与 model 行为
}
