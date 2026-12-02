import os from 'node:os'
import { getSessionReference, resolveSessionReferenceContext } from '../session-references'
import { extractSessionReferences } from '../../preload/session-reference'
import { permissionManager } from '../tools/security/permission-manager'
import { openLoginTerminal } from './login-terminal'
import path from 'node:path'
import { BUILTIN_EXTERNAL_AGENTS } from './catalog'
import { AcpExternalAgentClient } from './acp-client'
import { runRemoteAcpPrompt } from './remote-acp-client'
import type { WorkflowNodeConnection } from '../../preload/workflow-types'
import { CodexAppServerClient } from './codex-app-server-client'
import { LocalCliAgentClient } from './local-cli-client'
import { AntigravityAcpBridge, createAntigravityAcpConnection } from './bridges/antigravity-bridge'
import { ClaudeAcpBridge, createClaudeAcpConnection } from './bridges/claude-bridge'
import { CodexAcpBridge, createCodexAcpConnection, disposeCodexProcessPool } from './bridges/codex-bridge'
import { clearExecutableCache, classifyAgentError, resolveExecutable } from './process-utils'
import { ExternalAgentStore } from './store'
import { findAcpModelOption, listAcpModelChoices } from './acp-model-options'
import type {
  ExternalAgentDefinition,
  ExternalAgentListItem,
  ExternalAgentProbeResult,
  ExternalAgentProtocolEvent,
  ExternalAgentModel,
  ExternalAgentRunRequest,
  ExternalAgentRunResult,
  ExternalAgentUpsertInput
} from './types'

export class ExternalAgentManager {
  private readonly store = new ExternalAgentStore()
  private readonly client = new AcpExternalAgentClient()
  private readonly codexClient = new CodexAppServerClient()
  private readonly localCliClient = new LocalCliAgentClient()
  private readonly probes = new Map<string, ExternalAgentProbeResult>()
  private readonly loginWindows = new Set<string>()
  private internalModelsResolver?: (configuredModel?: string) => Promise<ExternalAgentModel[]>

  public setInternalModelsResolver(
    resolver: (configuredModel?: string) => Promise<ExternalAgentModel[]>
  ): void {
    this.internalModelsResolver = resolver
  }

  public async getModelStatus(agentId: string, cwd?: string, configuredModel?: string) {
    try {
      return { status: 'ready', models: await this.listModels(agentId, cwd, configuredModel) }
    } catch (error) {
      return { status: classifyAgentError(error), models: [], error: error instanceof Error ? error.message : String(error) }
    }
  }

  public async login(agentId: string): Promise<void> {
    const definition = BUILTIN_EXTERNAL_AGENTS.find(agent => agent.id === agentId)
    const loginArgs: Record<string, string[]> = { antigravity: [], 'claude-code': ['auth', 'login'], codex: ['login'] }
    if (!definition || !Object.hasOwn(loginArgs, agentId)) throw new Error('请在该 Agent 的终端中手动登录')
    if (process.platform !== 'win32') throw new Error('请在系统终端中运行对应 CLI 登录')
    if (this.loginWindows.has(agentId)) throw new Error('正在打开登录终端，请稍候')
    this.loginWindows.add(agentId)
    try {
      const executable = await resolveExecutable(definition.executable, definition.executableAliases)
      if (!executable) throw new Error(`未找到 ${definition.executable}`)
      await openLoginTerminal(executable, loginArgs[agentId], definition.env)
      this.probes.delete(agentId)
    } finally {
      this.loginWindows.delete(agentId)
    }
  }

  public async dispose(): Promise<void> {
    this.client.dispose()
    await disposeCodexProcessPool()
  }

  public async list(): Promise<ExternalAgentListItem[]> {
    const definitions = [...BUILTIN_EXTERNAL_AGENTS, ...await this.store.list()]
    return Promise.all(definitions.map(async definition => {
      const previous = this.probes.get(definition.id)
      if (previous) return { ...definition, probe: previous }
      if (definition.protocol === 'internal') {
        return {
          ...definition,
          probe: {
            agentId: definition.id,
            status: 'ready' as const,
            installed: true,
            latencyMs: 0,
            checkedAt: Date.now()
          }
        }
      }
      const installed = await this.clientFor(definition).isInstalled(definition)
      return {
        ...definition,
        probe: installed ? null : {
          agentId: definition.id,
          status: 'missing' as const,
          installed: false,
          latencyMs: 0,
          checkedAt: 0,
          error: `未在 PATH 中找到 ${definition.detectExecutable || definition.executable}`
        }
      }
    }))
  }

  public async probe(agentId: string, cwd?: string): Promise<ExternalAgentProbeResult> {
    const definition = await this.find(agentId)
    if (definition.protocol === 'internal') {
      return {
        agentId,
        status: 'ready',
        installed: true,
        latencyMs: 0,
        checkedAt: Date.now()
      }
    }
    const result = await this.clientFor(definition).probe(definition, this.normalizeCwd(cwd))
    this.probes.set(agentId, result)
    return result
  }

  public async upsert(input: ExternalAgentUpsertInput): Promise<ExternalAgentDefinition> {
    clearExecutableCache()
    if (input.id && BUILTIN_EXTERNAL_AGENTS.some(agent => agent.id === input.id)) {
      throw new Error('内置 Agent 不能通过自定义接口覆盖')
    }
    const saved = await this.store.upsert(input)
    this.probes.delete(saved.id)
    return saved
  }

  public async delete(agentId: string): Promise<boolean> {
    if (BUILTIN_EXTERNAL_AGENTS.some(agent => agent.id === agentId)) {
      throw new Error('内置 Agent 不能删除')
    }
    this.probes.delete(agentId)
    return this.store.delete(agentId)
  }

  public async runPrompt(
    request: ExternalAgentRunRequest,
    onUpdate?: (update: unknown) => void | Promise<void>,
    onProtocolEvent?: (event: ExternalAgentProtocolEvent) => void | Promise<void>,
    options?: { signal?: AbortSignal }
  ): Promise<ExternalAgentRunResult> {
    if (!request.prompt?.trim()) throw new Error('prompt 不能为空')
    const definition = await this.find(request.agentId)
    if (!definition.enabled) throw new Error(`Agent ${definition.name} 已被禁用`)
    if (definition.protocol === 'internal') {
      throw new Error('AgentPet 默认 Agent 由现有对话运行时执行')
    }
    if (request.reasoningEffort) {
      const models = await this.listModels(request.agentId, request.cwd)
      const model = models.find(item => item.id === request.model)
      if (!model?.reasoningEfforts?.some(effort => effort.value === request.reasoningEffort)) {
        throw new Error(`${definition.name} 的模型 ${request.model || '默认模型'} 未声明支持推理强度 ${request.reasoningEffort}`)
      }
    }
    request = await this.authorizeSessionReferences(request, definition, '本机配置的 Agent', options?.signal)
    const cwd = this.normalizeCwd(request.cwd)
    if (definition.protocol === 'claude-stream-json') {
      const connection = createClaudeAcpConnection(definition, cwd, request.model, onProtocolEvent)
      return this.client.runPrompt(
        definition,
        cwd,
        request.prompt.trim(),
        onUpdate as any,
        onProtocolEvent,
        {
          customStream: connection.clientStream,
          onDispose: connection.dispose,
          signal: options?.signal
        }
      )
    }
    if (definition.protocol === 'codex-app-server') {
      const connection = createCodexAcpConnection(definition, cwd, request.model, onProtocolEvent, request.reasoningEffort)
      return this.client.runPrompt(
        definition,
        cwd,
        request.prompt.trim(),
        onUpdate as any,
        onProtocolEvent,
        {
          customStream: connection.clientStream,
          onDispose: connection.dispose,
          signal: options?.signal
        }
      )
    }
    if (definition.protocol === 'antigravity-json') {
      const connection = createAntigravityAcpConnection(definition, cwd, request.model, onProtocolEvent)
      return this.client.runPrompt(
        definition,
        cwd,
        request.prompt.trim(),
        onUpdate as any,
        onProtocolEvent,
        {
          customStream: connection.clientStream,
          onDispose: connection.dispose,
          signal: options?.signal
        }
      )
    }
    return this.client.runPrompt(definition, cwd, request.prompt.trim(), onUpdate, onProtocolEvent, {
      ...options,
      model: request.model
    })
  }

  public async runRemotePrompt(
    request: ExternalAgentRunRequest,
    connection: WorkflowNodeConnection,
    runId: string,
    stepId: string,
    onUpdate?: (update: unknown) => void | Promise<void>,
    onProtocolEvent?: (event: ExternalAgentProtocolEvent) => void | Promise<void>,
    options?: { signal?: AbortSignal; onProgress?: (detail: string) => Promise<void> }
  ): Promise<ExternalAgentRunResult> {
    if (!request.prompt?.trim()) throw new Error('prompt 不能为空')
    const definition = await this.find(request.agentId)
    if (!definition.enabled) throw new Error(`Agent ${definition.name} 已被禁用`)
    if (request.reasoningEffort) throw new Error('SSH 执行暂未提供可选推理强度')
    request = await this.authorizeSessionReferences(request, definition, `SSH 主机 ${connection.host || '未配置'}`, options?.signal)
    return runRemoteAcpPrompt(this.client, definition, { ...request, prompt: request.prompt.trim() }, connection, runId, stepId, onUpdate, onProtocolEvent, options)
  }

  private async authorizeSessionReferences(
    request: ExternalAgentRunRequest,
    definition: ExternalAgentDefinition,
    destination: string,
    signal?: AbortSignal
  ): Promise<ExternalAgentRunRequest> {
    const references = extractSessionReferences(request.prompt)
    if (!references.length) return request
    if (signal?.aborted) throw new Error('UserAborted')
    const titles = await Promise.all(references.map(async ref => {
      const session = await getSessionReference(ref.url)
      if (!session) throw new Error(`引用的会话不存在或已删除：${ref.url}`)
      return `${session.name || '未命名会话'} (${ref.url})`
    }))
    const approval = await permissionManager.requestCommandPermission({
      command: `向外部 Agent「${definition.name}」(${definition.id}, ${definition.protocol}, ${request.model || '默认模型'}，${destination}) 发送引用会话的完整已保存历史：\n${titles.join('\n')}`,
      execCwd: request.cwd,
      warning: '包含所有已保存消息、工具记录和附件信息，可能包含敏感内容；只批准本次发送。',
      forcePrompt: true,
      allowTurnScope: false
    })
    if (!approval.approved) throw new Error('已取消向外部 Agent 发送引用会话')
    if (signal?.aborted) throw new Error('UserAborted')
    return { ...request, prompt: request.prompt + await resolveSessionReferenceContext(request.prompt) }
  }

  public async describe(agentId: string): Promise<Pick<ExternalAgentDefinition, 'id' | 'name' | 'protocol'>> {
    const definition = await this.find(agentId)
    return { id: definition.id, name: definition.name, protocol: definition.protocol }
  }

  public async getDefinition(agentId: string): Promise<ExternalAgentDefinition> {
    return this.find(agentId)
  }

  public async listModels(agentId: string, cwd?: string, configuredModel?: string): Promise<ExternalAgentModel[]> {
    const definition = await this.find(agentId)
    const normalizedCwd = this.normalizeCwd(cwd)
    if (definition.protocol === 'internal') {
      if (this.internalModelsResolver) {
        const internalModels = await this.internalModelsResolver(configuredModel)
        if (internalModels.length > 0) return internalModels
      }
      if (!configuredModel?.trim()) throw new Error('AgentPet 尚未配置可用模型，请先在设置中配置模型')
      return [{ id: configuredModel.trim(), name: configuredModel.trim(), source: 'configured' }]
    }
    if (definition.protocol === 'codex-app-server') {
      const bridge = new CodexAcpBridge(definition, normalizedCwd, configuredModel)
      return bridge.listModels()
    }
    if (definition.protocol === 'claude-stream-json') {
      const bridge = new ClaudeAcpBridge(definition, normalizedCwd, configuredModel)
      return bridge.listModels()
    }
    if (definition.protocol === 'antigravity-json') {
      const bridge = new AntigravityAcpBridge(definition, normalizedCwd, configuredModel)
      return bridge.listModels()
    }
    const probe = await this.probe(agentId, normalizedCwd)
    if (probe.status !== 'ready') {
      throw new Error(probe.error || `${definition.name} 模型检测失败（${probe.status}）`)
    }
    const models = listAcpModelChoices(findAcpModelOption(probe.configOptions))
    if (!models.length) throw new Error(`${definition.name} 未通过 ACP 公开可选择的模型 ID`)
    return models
  }

  private async find(agentId: string): Promise<ExternalAgentDefinition> {
    const definitions = [...BUILTIN_EXTERNAL_AGENTS, ...await this.store.list()]
    const definition = definitions.find(agent => agent.id === agentId)
    if (!definition) throw new Error(`找不到 Agent：${agentId}`)
    return definition
  }

  private normalizeCwd(cwd?: string): string {
    const candidate = cwd?.trim() || os.tmpdir()
    return path.resolve(candidate)
  }

  private clientFor(definition: ExternalAgentDefinition): {
    isInstalled: (value: ExternalAgentDefinition) => Promise<boolean>
    probe: (value: ExternalAgentDefinition, cwd: string) => Promise<ExternalAgentProbeResult>
  } {
    if (definition.protocol === 'claude-stream-json') {
      return {
        isInstalled: def => this.localCliClient.isInstalled(def),
        probe: async (def, cwd) => {
          const connection = createClaudeAcpConnection(def, cwd)
          return this.client.probe(def, cwd, {
            customStream: connection.clientStream,
            onDispose: connection.dispose
          })
        }
      }
    }
    if (definition.protocol === 'codex-app-server') {
      return {
        isInstalled: def => this.codexClient.isInstalled(def),
        probe: async (def, cwd) => {
          const connection = createCodexAcpConnection(def, cwd)
          return this.client.probe(def, cwd, {
            customStream: connection.clientStream,
            onDispose: connection.dispose
          })
        }
      }
    }
    if (definition.protocol === 'antigravity-json') {
      return {
        isInstalled: def => this.localCliClient.isInstalled(def),
        probe: async (def, cwd) => {
          const connection = createAntigravityAcpConnection(def, cwd)
          return this.client.probe(def, cwd, {
            customStream: connection.clientStream,
            onDispose: connection.dispose
          })
        }
      }
    }
    return this.client
  }
}

export const externalAgentManager = new ExternalAgentManager()
