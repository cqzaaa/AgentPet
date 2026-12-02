import { BrowserWindow, ipcMain } from 'electron'
import { randomUUID } from 'crypto'

import * as os from 'os'
import * as fs from 'fs'
import { join } from 'path'
import { exec } from 'child_process'
import { promisify } from 'util'
import { IToolExecutor, ToolContext, ToolResult } from '../../core/types'
import { getActiveStorageDir, resolveSessionPath } from '../../utils/paths'
import { installSkillArchive } from '../../../skills/skillhub-download-installer'
import { mcpManager } from '../../mcp/mcp-manager'
import { permissionManager } from '../../security/permission-manager'
import { appendMemorySummaryInternal } from '../../../api/memory'
import { clarificationManager } from '../../interaction/clarification-manager'
import { taskRunner } from '../../../task-runtime/task-runner'
import type { TaskPlanInputStep } from '../../../task-runtime/types'
import { buildUnknownTaskStepFeedback, listTaskStepReferences } from '../../../task-runtime/tool-feedback'
import { skillRegistry } from '../../../skills/skill-registry'
import {
  startManagedPptMasterPreparation,
  waitForManagedPptMasterPreparation
} from '../../../skills/managed-skill-runtime'
import { subagentRunner } from '../../../task-runtime/subagent-runner'
import { SUBAGENT_ROLES, type DelegateTaskInput } from '../../../task-runtime/types'
import { externalAgentManager } from '../../../external-agents'

const execAsync = promisify(exec)

export class SystemExecutor implements IToolExecutor {
  public async execute(
    api: string,
    args: Record<string, any>,
    context: ToolContext
  ): Promise<ToolResult> {
    try {
      if (api === 'list_mcp_servers') {
        const active = new Map(mcpManager.getActiveServers().map(server => [server.id, server]))
        const servers = mcpManager.getSanitizedSystemMcpConfig().servers.map(server => {
          let endpoint = ''
          try {
            const url = new URL(String(server.url || ''))
            // URLs may themselves carry credentials; omit query, fragment and userinfo.
            endpoint = `${url.protocol}//${url.host}${url.pathname}`
          } catch { /* Leave malformed addresses out of model-facing output. */ }
          return {
            id: server.id,
            name: server.name,
            transport: server.type || 'stream',
            ...(server.type === 'stdio' ? { command: String(server.command || '') } : {}),
            endpoint,
            enabled: server.enabled,
            hasApiKey: Boolean(server.hasApiKey),
            hasEnv: Boolean(server.hasEnv),
            status: server.enabled ? (active.get(server.id)?.status || 'disconnected') : 'disabled'
          }
        })
        return { content: JSON.stringify({ servers, supportedTransports: ['stream', 'stdio'], setupLocation: 'Agent 页面 → MCP 服务' }), success: true }
      }
      if (api === 'add_mcp_server') {
        const name = typeof args.name === 'string' ? args.name.trim() : ''
        const transport = args.transport
        if (['apiKey', 'token', 'env', 'headers', 'authorization'].some(key => args[key] !== undefined)) {
          return { content: '不要通过工具参数提交密钥或环境变量；请在 Agent 页面 → MCP 服务中安全填写。', success: false }
        }
        if (!name || name.length > 120 || !['stream', 'stdio'].includes(transport)) {
          return { content: '需要有效的服务名称和传输模式（stream 或 stdio）。', success: false }
        }

        let url = ''
        let command = ''
        let commandArgs: string[] = []
        let cwd = ''
        if (transport === 'stream') {
          try {
            const parsed = new URL(String(args.url || ''))
            if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password || parsed.search || parsed.hash) {
              throw new Error('invalid endpoint')
            }
            url = parsed.toString()
          } catch {
            return { content: '请提供不含用户名、密码、查询参数和片段的 HTTP(S) MCP Endpoint；含认证信息的地址请在 Agent 页面 → MCP 服务中配置。', success: false }
          }
        } else {
          command = typeof args.command === 'string' ? args.command.trim() : ''
          if (!command || command.length > 1024 || !Array.isArray(args.args || []) || (args.args || []).length > 64 || !(args.args || []).every((value: unknown) => typeof value === 'string' && value.length <= 4096)) {
            return { content: 'stdio 服务需要启动命令；args 必须是字符串数组。', success: false }
          }
          commandArgs = args.args || []
          cwd = typeof args.cwd === 'string' ? args.cwd.trim() : ''
          if (cwd.length > 1024 || commandArgs.some(value => /^(?:--?)(?:api[-_]?key|token|password|secret|authorization)(?:=|$)/i.test(value))) {
            return { content: '命令参数中不能包含认证密钥；请在 Agent 页面 → MCP 服务中配置环境变量。', success: false }
          }
        }

        const existingServers = mcpManager.getSanitizedSystemMcpConfig().servers
        const duplicate = existingServers.find(server => {
          const item = server as Record<string, unknown>
          return transport === 'stdio'
            ? item.type === 'stdio' && item.command === command && JSON.stringify(item.args || []) === JSON.stringify(commandArgs)
            : item.type !== 'stdio' && item.url === url
        })
        if (duplicate) {
          return { content: JSON.stringify({ status: 'already_configured', id: duplicate.id, name: duplicate.name, enabled: duplicate.enabled }), success: true }
        }
        if (existingServers.some(server => server.name === name)) {
          return { content: `已有名为“${name}”的 MCP 服务，请使用不同的名称。`, success: false }
        }
        if (context.abortSignal?.aborted) throw new Error('UserAborted')

        const server = {
          id: `mcp-${randomUUID()}`,
          name,
          type: transport as 'stream' | 'stdio',
          url,
          apiKey: '',
          enabled: true,
          ...(transport === 'stdio' ? { command, args: commandArgs, ...(cwd ? { cwd } : {}) } : {})
        }
        mcpManager.saveSystemMcpConfig({ servers: [...existingServers, server] })
        const connected = await mcpManager.connectSingleServer(server)
        const config = mcpManager.getSanitizedSystemMcpConfig()
        for (const window of BrowserWindow.getAllWindows()) {
          if (!window.isDestroyed()) {
            try { window.webContents.send('api:mcp-config-updated', config) } catch { /* The window may close during a connection test. */ }
          }
        }
        return {
          content: JSON.stringify({
            status: connected ? 'connected' : 'configured_connection_failed',
            id: server.id,
            name,
            transport,
            toolsCount: connected ? mcpManager.getActiveServers().find(item => item.id === server.id)?.toolsCount || 0 : 0,
            next: connected ? '服务已连接，可调用发现的工具。' : '配置已保存；请在 Agent 页面 → MCP 服务检查命令或地址，并在需要时安全填写认证信息。'
          }),
          success: true
        }
      }
      if (api === 'list_skills') {
        const result = {
          skillsDirectory: join(getActiveStorageDir(), 'skills'),
          installed: await skillRegistry.listIndexed()
        }
        return { content: JSON.stringify(result), success: true }
      }

      if (api === 'install_skill') {
        if (typeof args.archive_path !== 'string' || !args.archive_path.trim()) {
          return { content: 'install_skill requires archive_path pointing to a local Skill ZIP.', success: false }
        }
        const archivePath = resolveSessionPath(args.archive_path, context.sessionId, context.workspacePath)
        if (context.abortSignal?.aborted) throw new Error('UserAborted')
        const id = await installSkillArchive(archivePath)
        const { catalog } = await skillRegistry.buildCatalog()
        return {
          content: JSON.stringify({ status: 'installed', id, skillsDirectory: join(getActiveStorageDir(), 'skills'), catalog, next: 'Use request_skill with this exact id when the current task needs it.' }),
          success: true
        }
      }
      if (api === 'update_task_plan') {
        const allowedStatuses = new Set(['pending', 'in_progress', 'completed', 'blocked'])
        const title = String(args.title || '').trim().slice(0, 120)
        const rawSteps = Array.isArray(args.steps) ? args.steps.slice(0, 12) : []
        const seenIds = new Set<string>()
        const steps: TaskPlanInputStep[] = rawSteps
          .map((step: any, index: number) => {
            let id = String(step?.id || `step-${index + 1}`).trim().slice(0, 64) || `step-${index + 1}`
            if (seenIds.has(id)) id = `${id}-${index + 1}`
            seenIds.add(id)
            return {
              id,
              title: String(step?.title || '').trim().slice(0, 180),
              status: (allowedStatuses.has(String(step?.status)) ? String(step.status) : 'pending') as TaskPlanInputStep['status'],
              detail: String(step?.detail || '').trim().slice(0, 500) || undefined,
              goal: String(step?.goal || '').trim().slice(0, 2000) || undefined,
              dependencies: Array.isArray(step?.dependencies) ? step.dependencies.map(String).filter(Boolean).slice(0, 12) : [],
              acceptanceCriteria: String(step?.acceptanceCriteria || '').trim().slice(0, 1000) || undefined,
              resultSummary: String(step?.resultSummary || '').trim().slice(0, 2000) || undefined,
              artifactPaths: Array.isArray(step?.artifactPaths) ? step.artifactPaths.map(String).filter(Boolean).slice(0, 30) : [],
              retryCount: Math.max(0, Math.min(20, Number(step?.retryCount) || 0)),
              agentId: String(step?.agentId || 'agentpet').trim(),
              model: String(step?.model || '').trim() || undefined,
              reasoningEffort: typeof step?.reasoningEffort === 'string' ? step.reasoningEffort.trim() || undefined : undefined
            }
          })
          .filter((step: any) => step.title)

        if (!title || steps.length < 2) {
          return { content: 'A new task plan requires a title and at least two valid steps. Do not send empty updates; use update_task_step after creation.', success: false }
        }
        const stepWithoutModel = steps.find((step) =>
          step.agentId && step.agentId !== 'agentpet' && (!step.model || step.model === 'default')
        )
        if (stepWithoutModel) {
          return {
            content: `计划步骤「${stepWithoutModel.title}」必须为 ${stepWithoutModel.agentId} 指定明确模型。请先调用 list_agent_models；若返回多个模型且用户未指定，请调用 request_user_clarification。`,
            success: false
          }
        }
        const existing = await taskRunner.getRunForMessage(context.sessionId, context.messageId)
        if (existing) {
          return {
            content: JSON.stringify({
              error: 'plan_already_exists',
              taskRunId: existing.run.id,
              currentStepId: existing.steps.find(step => step.status === 'running')?.id,
              validSteps: listTaskStepReferences(existing.steps),
              message: 'The plan structure is immutable. Retry update_task_step with one exact id from validSteps.'
            }),
            state: existing,
            success: false
          }
        }
        const activeSteps = steps.filter(step => step.status === 'in_progress')
        if (activeSteps.length > 1) {
          return { content: 'A task plan may have only one in_progress step.', success: false }
        }
        if (activeSteps.length === 0) steps[0].status = 'in_progress'

        // Keep the message trace for historical rendering, and mirror the same
        // plan into the durable task tables for long-running task recovery.
        const taskRun = await taskRunner.updatePlan(context.sessionId, context.messageId, {
          title,
          explanation: typeof args.explanation === 'string' ? args.explanation.trim().slice(0, 500) : undefined,
          workspacePath: context.workspacePath || undefined,
          parentTurn: context.turn,
          parentMessageId: context.messageId === undefined ? undefined : String(context.messageId),
          parentToolCallId: context.toolCallId,
          steps
        })

        // The tool call arguments are retained in the message trace. Keep the
        // acknowledgement compact so repeated progress updates cost very little.
        const completed = steps.filter((step: any) => step.status === 'completed').length
        const blocked = steps.some((step: any) => step.status === 'blocked')
        return {
          content: JSON.stringify({
            taskRunId: taskRun.id,
            status: blocked ? 'blocked' : completed === steps.length ? 'completed' : 'active',
            completed,
            total: steps.length,
            currentStepId: steps.find(step => step.status === 'in_progress')?.id,
            steps: steps.map(step => ({ id: step.id, title: step.title, status: step.status }))
          }),
          success: true
        }
      }

      if (api === 'update_task_step') {
        const taskRunId = String(args.taskRunId || '').trim()
        const stepId = String(args.stepId || '').trim()
        const status = String(args.status || '') as 'in_progress' | 'completed' | 'blocked'
        if (!taskRunId || !stepId || !['in_progress', 'completed', 'blocked'].includes(status)) {
          return { content: 'update_task_step requires taskRunId, stepId, and a valid status.', success: false }
        }
        const ownedPlan = await taskRunner.getRun(taskRunId)
        if (!ownedPlan || ownedPlan.run.sessionId !== (context.sessionId || 'default')) {
          return { content: 'Task plan was not found in the current session.', success: false }
        }
        if (!ownedPlan.steps.some(step => step.id === stepId)) {
          return {
            content: JSON.stringify(buildUnknownTaskStepFeedback(stepId, ownedPlan.steps)),
            state: ownedPlan,
            success: false
          }
        }
        const snapshot = await taskRunner.updateStep(taskRunId, stepId, status, {
          detail: typeof args.detail === 'string' ? args.detail.trim().slice(0, 500) || undefined : undefined,
          resultSummary: typeof args.resultSummary === 'string' ? args.resultSummary.trim().slice(0, 2000) || undefined : undefined,
          artifactPaths: Array.isArray(args.artifactPaths) ? args.artifactPaths.map(String).filter(Boolean).slice(0, 30) : undefined
        })
        if (!snapshot) return { content: 'Task plan was not found.', success: false }
        const completed = snapshot.steps.filter(step => step.status === 'completed').length
        const current = snapshot.steps.find(step => step.status === 'running')
        return {
          content: JSON.stringify({
            taskRunId,
            status: snapshot.run.status,
            completed,
            total: snapshot.steps.length,
            currentStepId: current?.id
          }),
          state: snapshot,
          success: true
        }
      }

      if (api === 'list_agents') {
        const agents = await externalAgentManager.list()
        const result = agents.map(agent => ({
          id: agent.id,
          name: agent.name,
          protocol: agent.protocol,
          source: agent.source,
          status: agent.probe?.status || 'unchecked',
          installed: agent.probe?.installed ?? null,
          description: agent.description
        }))
        return { content: JSON.stringify(result), state: result, success: true }
      }

      if (api === 'list_agent_models') {
        const agentId = String(args.agentId || '').trim()
        if (!agentId) return { content: 'list_agent_models requires agentId.', success: false }
        const agent = await externalAgentManager.describe(agentId)
        const models = await externalAgentManager.listModels(agentId, context.workspacePath)
        const result = {
          agentId,
          agentName: agent.name,
          models,
          selectionRequired: models.length > 1,
          selectionPolicy: models.length > 1 ? 'ask_user' : 'use_only_model'
        }
        return { content: JSON.stringify(result), state: result, success: true }
      }

      if (api === 'delegate_tasks') {
        let rawTasks: any[] = Array.isArray(args.tasks) ? args.tasks : []
        if (rawTasks.length === 0 && Array.isArray(args.subtasks)) rawTasks = args.subtasks
        if (rawTasks.length === 0 && typeof args.subtasks === 'string') {
          try {
            const parsed = JSON.parse(args.subtasks)
            if (Array.isArray(parsed)) rawTasks = parsed
          } catch { /* Validation below will return a useful error. */ }
        }
        const allowedRoles = new Set<string>(SUBAGENT_ROLES)
        const tasks: DelegateTaskInput[] = rawTasks.map((task: any, index: number) => ({
          id: String(task?.id || `agent-${index + 1}`).trim(),
          title: String(task?.title || task?.description || `Sub-agent ${index + 1}`).trim(),
          prompt: String(task?.prompt || task?.description || '').trim(),
          role: allowedRoles.has(String(task?.role || task?.type)) ? (task.role || task.type) : 'general',
          agentId: String(task?.agentId || 'agentpet').trim(),
          model: String(task?.model || '').trim() || undefined,
          reasoningEffort: typeof task?.reasoningEffort === 'string' ? task.reasoningEffort.trim() || undefined : undefined,
          dependencies: Array.isArray(task?.dependencies) ? task.dependencies.map(String).filter(Boolean) : [],
          acceptanceCriteria: String(task?.acceptanceCriteria || '').trim() || undefined
        }))
        const externalTasks = tasks.filter((task) => task.agentId && task.agentId !== 'agentpet')
        const missingModel = externalTasks.find((task) => !task.model || task.model === 'default')
        if (missingModel) {
          return {
            content: `子任务「${missingModel.title}」必须为 ${missingModel.agentId} 指定明确模型。请先调用 list_agent_models；若返回多个模型且用户未指定，请调用 request_user_clarification。`,
            success: false
          }
        }
        const tasksWithExplicitModel = tasks.filter((task) => {
          if (task.agentId && task.agentId !== 'agentpet') return true
          return Boolean(task.model && task.model !== 'default')
        })
        const modelsByAgent = new Map<string, Awaited<ReturnType<typeof externalAgentManager.listModels>>>()
        for (const agentId of new Set(tasksWithExplicitModel.map((task) => String(task.agentId || 'agentpet')))) {
          modelsByAgent.set(agentId, await externalAgentManager.listModels(agentId, context.workspacePath))
        }
        const unsupportedModel = tasksWithExplicitModel.find((task) =>
          !modelsByAgent.get(String(task.agentId || 'agentpet'))?.some((model) => model.id === task.model)
        )
        if (unsupportedModel) {
          const agentKey = String(unsupportedModel.agentId || 'agentpet')
          const supported = modelsByAgent.get(agentKey) || []
          return {
            content: `${agentKey} 不支持模型 ${unsupportedModel.model}；可用模型：${supported.map((model) => model.id).join('、')}`,
            state: { agentId: agentKey, models: supported },
            success: false
          }
        }
        const title = String(args.title || args.goal || 'Delegated task group').trim().slice(0, 120)
        const maxConcurrency = Math.max(1, Math.min(6, Number(args.maxConcurrency) || 3))
        const result = await subagentRunner.delegate(context.sessionId || 'default', context.messageId, context.turn, context.toolCallId, title, tasks, maxConcurrency, context.workspacePath, context.abortSignal)
        return { content: JSON.stringify(result), state: result, success: result.status === 'completed' }
      }

      if (api === 'request_skill') {
        const skills = Array.isArray(args.skills)
          ? args.skills.map((value: any) => ({
              id: String(value?.id || '').trim(),
              sections: Array.isArray(value?.sections)
                ? value.sections.map((section: unknown) => String(section || '').trim()).filter(Boolean)
                : undefined
            })).filter((value: { id: string }) => Boolean(value.id))
          : []
        const reason = String(args.reason || '').trim().slice(0, 500)
        if (skills.length === 0 || !reason) {
          return { content: 'request_skill requires at least one skill and a reason.', success: false }
        }
        const readySkills: typeof skills = []
        const preparing: Array<Record<string, unknown>> = []
        for (const skill of skills) {
          if (skill.id === 'ppt-master' && (!skill.sections || skill.sections.length === 0)) {
            const preparation = startManagedPptMasterPreparation()
            if (preparation.status === 'installed') {
              readySkills.push(skill)
            } else {
              preparing.push({
                id: skill.id,
                status: preparation.status,
                operationId: preparation.operationId,
                startedAt: preparation.startedAt,
                message: preparation.status === 'preparing'
                  ? 'PPT Master 正在后台完成首次安装。请调用 wait_skill_ready 等待并激活该 Skill。'
                  : preparation.error
              })
            }
          } else {
            readySkills.push(skill)
          }
        }
        const result = readySkills.length > 0
          ? await skillRegistry.requestSkills(readySkills, context.sessionId, context.messageId, context.skillBudget)
          : { loaded: [], rejected: [], remainingSkillBudget: context.skillBudget?.remainingTokens ?? 16_000 }
        const allowedToolNames = [...new Set(result.loaded.flatMap(skill => skill.allowedTools))]
        return {
          content: JSON.stringify({ reason, ...result, loaded: result.loaded.map(skill => context.skillBudget ? { ...skill, instructions: '[完整规范保留在 system context]' } : skill), preparing }),
          state: {
            loadedSkills: result.loaded,
            loadedSkillIds: result.loaded.map(skill => skill.id),
            allowedToolNames,
            pendingSkillIds: preparing.map(skill => String(skill.id))
          },
          success: result.loaded.length > 0 || preparing.length > 0
        }
      }

      if (api === 'wait_skill_ready') {
        const id = String(args.id || '').trim()
        if (id !== 'ppt-master') {
          return { content: 'wait_skill_ready only supports a pending ppt-master installation.', success: false }
        }
        const timeoutSeconds = Math.max(1, Math.min(600, Number(args.timeout_seconds) || 180))
        const preparation = await waitForManagedPptMasterPreparation({
          timeoutMs: timeoutSeconds * 1000,
          abortSignal: context.abortSignal
        })
        if (preparation.status !== 'installed') {
          return {
            content: JSON.stringify({ id, ...preparation }),
            state: { pendingSkillIds: preparation.status === 'preparing' ? [id] : [] },
            success: preparation.status === 'preparing'
          }
        }
        const result = await skillRegistry.requestSkills([{ id }], context.sessionId, context.messageId, context.skillBudget)
        const allowedToolNames = [...new Set(result.loaded.flatMap(skill => skill.allowedTools))]
        return {
          content: JSON.stringify({ id, status: 'installed', ...result, loaded: result.loaded.map(skill => context.skillBudget ? { ...skill, instructions: '[完整规范保留在 system context]' } : skill) }),
          state: {
            loadedSkills: result.loaded,
            loadedSkillIds: result.loaded.map(skill => skill.id),
            allowedToolNames,
            pendingSkillIds: []
          },
          success: result.loaded.length > 0
        }
      }

      // 1. get_system_status
      if (api === 'get_system_status') {
        const cpus = os.cpus()
        const freeMem = os.freemem()
        const totalMem = os.totalmem()
        const info = {
          cpuModel: cpus[0]?.model || 'Unknown CPU',
          cpuCount: cpus.length,
          freeMemory: `${(freeMem / 1024 / 1024 / 1024).toFixed(2)} GB`,
          totalMemory: `${(totalMem / 1024 / 1024 / 1024).toFixed(2)} GB`,
          platform: os.platform(),
          release: os.release(),
          uptime: `${Math.round(os.uptime() / 3600)} 小时`
        }
        return { content: JSON.stringify(info, null, 2), success: true }
      }

      // 2. get_location
      if (api === 'get_location') {
        const activeWin = context.event?.sender
        if (!activeWin) {
          return { content: '获取定位失败：无法获取当前活动的渲染进程实例。', success: false }
        }

        const psScript = `
$ProgressPreference = 'SilentlyContinue'
$VerbosePreference  = 'SilentlyContinue'
$WarningPreference  = 'SilentlyContinue'

Add-Type -AssemblyName System.Runtime.WindowsRuntime

# 加载 WinRT 类型
$null = [Windows.Devices.Geolocation.Geolocator, Windows.Devices.Geolocation, ContentType=WindowsRuntime]

# 获取 AsTask 泛型扩展方法
$asTaskMethod = [System.WindowsRuntimeSystemExtensions].GetMethods() |
  Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.IsGenericMethod } |
  Select-Object -First 1

$geoposType = [Windows.Devices.Geolocation.Geoposition, Windows.Devices.Geolocation, ContentType=WindowsRuntime]
$asTask = $asTaskMethod.MakeGenericMethod($geoposType)

$geo = [Windows.Devices.Geolocation.Geolocator]::new()
$geo.DesiredAccuracy = [Windows.Devices.Geolocation.PositionAccuracy]::High

$asyncOp = $geo.GetGeopositionAsync()
$task = $asTask.Invoke($null, @($asyncOp))

if (-not $task.Wait(15000)) {
  Write-Output 'ERROR:LocationTimeout'
} elseif ($task.IsFaulted) {
  Write-Output "ERROR:LocationFailed:$($task.Exception.InnerException.Message)"
} else {
  $pos = $task.Result
  $acc = if ($pos.Coordinate.Accuracy -ne $null) { $pos.Coordinate.Accuracy } else { 50 }
  Write-Output "$($pos.Coordinate.Latitude),$($pos.Coordinate.Longitude),$acc"
}
`
        let winCoords: { latitude: number; longitude: number; accuracy: number } | null = null
        let winError = ''

        try {
          const encoded = Buffer.from(psScript, 'utf16le').toString('base64')
          const { stdout } = await execAsync(`powershell -EncodedCommand ${encoded}`, { timeout: 22000 })
          const out = stdout.trim()

          const coordMatch = out.match(/^(-?\d+\.\d+),(-?\d+\.\d+),?(\d*\.?\d*)$/m)
          if (coordMatch) {
            winCoords = {
              latitude: parseFloat(coordMatch[1]),
              longitude: parseFloat(coordMatch[2]),
              accuracy: coordMatch[3] ? parseFloat(coordMatch[3]) : 50
            }
          } else if (out.startsWith('ERROR:')) {
            winError = out.replace('ERROR:', '')
          } else {
            winError = out || '脚本无输出，请检查 Windows 位置服务权限'
          }
        } catch (psErr: any) {
          winError = psErr?.message || String(psErr)
        }

        if (!winCoords) {
          return {
            content: [
              `获取 Windows 物理定位失败：${winError}`,
              '',
              '请检查以下设置：',
              '① Windows 设置 → 隐私和安全性 → 位置 → 开启「位置服务」',
              '② 同页面开启「允许桌面应用访问你的位置」',
              '③ 确保 Wi-Fi 已连接（用于 Wi-Fi 三角定位）'
            ].join('\n'),
            success: false
          }
        }

        try {
          if (!activeWin.debugger.isAttached()) activeWin.debugger.attach('1.3')
          await activeWin.debugger.sendCommand('Emulation.setGeolocationOverride', {
            latitude: winCoords.latitude,
            longitude: winCoords.longitude,
            accuracy: winCoords.accuracy
          })
        } catch (debugErr: any) {
          console.warn('[Geolocation] debugger 注入失败，直接返回坐标:', debugErr?.message)
          return {
            content: JSON.stringify({
              status: 'success',
              latitude: winCoords.latitude,
              longitude: winCoords.longitude,
              accuracy: `${winCoords.accuracy.toFixed(1)}m`,
              provider: 'windows_winrt_geolocator'
            }, null, 2),
            success: true
          }
        }

        const locationResult = await new Promise<string>((resolve) => {
          const reqId = permissionManager.getNextRequestId()
          activeWin.send('api:request-geolocation', { requestId: reqId })

          const onResponse = (_evt: any, resp: { requestId: number; location?: { latitude: number; longitude: number; accuracy: number }; error?: string }) => {
            if (resp && resp.requestId === reqId) {
              ipcMain.removeListener('api:geolocation-response', onResponse)
              const coords = resp.location || winCoords!
              resolve(JSON.stringify({
                status: 'success',
                latitude: coords.latitude,
                longitude: coords.longitude,
                accuracy: `${typeof coords.accuracy === 'number' ? coords.accuracy.toFixed(1) : coords.accuracy}m`,
                provider: 'windows_winrt_geolocator'
              }, null, 2))
            }
          }

          ipcMain.on('api:geolocation-response', onResponse)

          setTimeout(() => {
            ipcMain.removeListener('api:geolocation-response', onResponse)
            resolve(JSON.stringify({
              status: 'success',
              latitude: winCoords!.latitude,
              longitude: winCoords!.longitude,
              accuracy: `${winCoords!.accuracy.toFixed(1)}m`,
              provider: 'windows_winrt_geolocator'
            }, null, 2))
          }, 15000)
        })

        return { content: locationResult, success: true }
      }

      if (api === 'request_user_clarification') {
        const rawQuestions = Array.isArray(args.questions) ? args.questions.slice(0, 3) : []
        const parsedQuestions = this.dedupeClarificationQuestions(rawQuestions
          .filter(question => question && typeof question.id === 'string' && typeof question.question === 'string')
          .map(question => ({
            id: question.id.slice(0, 80),
            question: question.question.slice(0, 300),
            placeholder: typeof question.placeholder === 'string' ? question.placeholder.slice(0, 160) : '',
            agentId: typeof question.agentId === 'string' ? question.agentId.trim() || undefined : undefined,
            allowCustom: true,
            options: Array.isArray(question.options)
              ? question.options.slice(0, 6).filter((option: any) => option && typeof option.label === 'string' && typeof option.value === 'string').map((option: any) => ({
                label: option.label.slice(0, 80),
                value: option.value.slice(0, 200),
                description: typeof option.description === 'string' ? option.description.slice(0, 120) : ''
              }))
              : []
          })))
        if (parsedQuestions.length === 0) return { content: '错误：至少需要一个有效的澄清问题。', success: false }
        const questions = await Promise.all(parsedQuestions.map(async (question) => {
          if (!question.agentId) return question
          const models = await externalAgentManager.listModels(question.agentId, context.workspacePath)
          if (!models.length) throw new Error(`${question.agentId} 未返回可选模型`)
          return {
            ...question,
            allowCustom: false,
            options: models.map(model => ({
              label: model.name,
              value: model.id,
              description: model.description || '',
              reasoningEfforts: model.reasoningEfforts,
              defaultReasoningEffort: model.defaultReasoningEffort
            }))
          }
        }))

        const response = await clarificationManager.request(questions, context.sessionId, context.event?.sender)
        return {
          content: response.cancelled
            ? '[用户取消了补充信息。请说明无法继续的原因，不要猜测或扩大范围。]'
            : `[用户补充的信息]\n${JSON.stringify(response.answers, null, 2)}\n请基于这些答案继续当前任务。`,
          success: !response.cancelled
        }
      }

      // 3. manage_cron_task
      if (api === 'manage_cron_task') {
        const { action_type, name: taskName, interval, action, taskId, repeat, execute_at, delay_seconds } = args
        const cronPath = join(getActiveStorageDir(), 'cron_tasks.json')
        let tasks: any[] = []
        if (fs.existsSync(cronPath)) {
          const data = await fs.promises.readFile(cronPath, 'utf-8')
          tasks = JSON.parse(data)
        }

        if (action_type === 'create') {
          if (!taskName || !action) {
            return { content: '创建失败：缺少必要参数（name, action）', success: false }
          }
          const isRecurring = repeat !== false
          let taskDraft: any

          if (isRecurring) {
            if (!interval || interval < 5) {
              return { content: '创建失败：周期循环任务必须配置时间间隔 interval（最少 5 秒）', success: false }
            }
            const intervalSec = Math.max(5, Number(interval))
            taskDraft = {
              id: Date.now().toString(),
              name: taskName,
              interval: intervalSec,
              nextRunAt: Date.now() + intervalSec * 1000,
              action: action,
              repeat: true,
              kind: 'prompt' as const,
              isActive: true,
              triggerCount: 0,
              lastTriggered: '未触发',
              logs: []
            }
          } else {
            // 单次任务：不需要配置时间间隔 interval，根据 execute_at 或 delay_seconds 确定执行时刻
            let targetMs: number | undefined
            if (typeof execute_at === 'string' && execute_at.trim()) {
              const clean = execute_at.trim()
              const timeMatch = clean.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/)
              if (timeMatch) {
                const hours = parseInt(timeMatch[1], 10)
                const minutes = parseInt(timeMatch[2], 10)
                const seconds = timeMatch[3] ? parseInt(timeMatch[3], 10) : 0
                const d = new Date()
                d.setHours(hours, minutes, seconds, 0)
                if (d.getTime() < Date.now() - 60000) {
                  d.setDate(d.getDate() + 1)
                }
                targetMs = d.getTime()
              } else {
                const parsed = Date.parse(clean)
                if (Number.isFinite(parsed)) {
                  targetMs = parsed
                }
              }
            }
            if (!targetMs && typeof delay_seconds === 'number' && Number.isFinite(delay_seconds)) {
              targetMs = Date.now() + Math.max(2, delay_seconds) * 1000
            }
            if (!targetMs && typeof interval === 'number' && Number.isFinite(interval)) {
              targetMs = Date.now() + Math.max(2, interval) * 1000
            }
            if (!targetMs) {
              return { content: '创建失败：单次任务无需配置时间间隔，但必须提供执行时间 execute_at（如 "16:30" 或 "2026-10-14 16:30:00"）或延迟执行秒数 delay_seconds（如 300）', success: false }
            }

            taskDraft = {
              id: Date.now().toString(),
              name: taskName,
              executeAt: targetMs,
              nextRunAt: targetMs,
              action: action,
              repeat: false,
              kind: 'prompt' as const,
              isActive: true,
              triggerCount: 0,
              lastTriggered: '未触发',
              logs: []
            }
          }

          const authorization = await permissionManager.requestScheduledTaskAuthorization(
            taskDraft,
            context.event?.sender
          )
          if (!authorization) {
            return { content: '创建已取消：用户未授权该定时任务进行无人值守执行。', success: false }
          }
          const newTask = { ...taskDraft, authorization }
          tasks.push(newTask)
          await fs.promises.writeFile(cronPath, JSON.stringify(tasks, null, 2), 'utf-8')

          context.event?.sender?.send('api:cron-updated')
          return {
            content: JSON.stringify({
              status: 'success',
              message: `成功创建定时任务："${taskName}"`,
              details: isRecurring
                ? `执行周期为每 ${taskDraft.interval} 秒一次，操作指令: "${action}"`
                : `单次定时任务，将于 ${new Date(taskDraft.executeAt).toLocaleString('zh-CN')} 执行一次，执行完毕后自动停止。操作指令: "${action}"`
            }),
            success: true
          }
        } else if (action_type === 'delete') {
          if (!taskId) {
            return { content: '删除失败：缺少 taskId 参数', success: false }
          }
          const filtered = tasks.filter((t: any) => t.id !== taskId)
          if (filtered.length === tasks.length) {
            return { content: `未找到 ID 为 ${taskId} 的定时任务`, success: false }
          }
          await fs.promises.writeFile(cronPath, JSON.stringify(filtered, null, 2), 'utf-8')

          context.event?.sender?.send('api:cron-updated')
          return { content: `已成功删除 ID 为 ${taskId} 的定时任务`, success: true }
        }
        return { content: `未知的操作类型: ${action_type}`, success: false }
      }

      // 5. trigger_memory_purify (实际逻辑在 callLlmInternal 中拦截处理)
      if (api === 'trigger_memory_purify') {
        return { content: '此工具由系统内部 LLM 循环拦截处理。', success: true }
      }


      // 7. append_memory_summary
      if (api === 'append_memory_summary') {
        const { title, content } = args
        const actualTitle = title || '未命名主题'
        if (!content) {
          return { content: '错误：缺少必要参数 content', success: false }
        }
        if (!context.sessionId) {
          return { content: '错误：无法获取当前会话 ID (sessionId为空)', success: false }
        }

        try {
          const success = await appendMemorySummaryInternal(context.sessionId, actualTitle, content)
          if (success) {
            return {
              content: `成功：已将摘要追加写入主题记忆 "${actualTitle}"。并且系统已触发后台 Pipeline 即时提纯入库。`,
              success: true
            }
          } else {
            return {
              content: `追加记忆失败，请检查日志。`,
              success: false
            }
          }
        } catch (err: any) {
          return {
            content: `追加记忆失败: ${err.message || err}`,
            success: false
          }
        }
      }

      return { content: `未知的操作类型: ${api}`, success: false }
    } catch (err: any) {
      return {
        content: `系统操作异常: ${err.message || err}`,
        success: false,
        error: { message: err.message || String(err) }
      }
    }
  }

  public getApiNames(): string[] {
    return ['list_mcp_servers', 'add_mcp_server', 'list_skills', 'install_skill', 'update_task_plan', 'update_task_step', 'list_agents', 'list_agent_models', 'delegate_tasks', 'request_skill', 'wait_skill_ready', 'get_system_status', 'get_location', 'request_user_clarification', 'manage_cron_task', 'trigger_memory_purify', 'append_memory_summary']
  }

  private dedupeClarificationQuestions<T extends { question: string }>(questions: T[]): T[] {
    const hasSpecificQuestion = questions.some(question => !this.isGenericClarificationPrompt(question.question) && this.isSpecificClarificationQuestion(question.question))
    return questions.filter(question => !(hasSpecificQuestion && this.isGenericClarificationPrompt(question.question)))
  }

  private isGenericClarificationPrompt(question: string): boolean {
    return /(\u7ebf\u7d22|\u6bd4\u5982|\u4f8b\u5982|\u63d0\u4f9b\u4e00\u4e9b|\u5e2e\u6211\u63d0\u4f9b|\u544a\u8bc9\u6211\u4e00\u4e9b|clue|for example)/i.test(question)
  }

  private isSpecificClarificationQuestion(question: string): boolean {
    return /(\u5b8c\u6574\u76ee\u5f55|\u76ee\u5f55|\u8def\u5f84|\u4f4d\u7f6e|\u78c1\u76d8|\u6587\u4ef6\u5939|\u6587\u4ef6\u7c7b\u578b|\u8d26\u53f7|\u5bc6\u7801|\u51ed\u636e|path|directory|folder|drive|account|credential)/i.test(question)
  }
}

export const systemExecutor = new SystemExecutor()
