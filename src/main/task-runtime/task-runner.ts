import type {
  TaskPlanInput,
  TaskRun,
  TaskRunStatus,
  TaskStep,
  TaskStepExecutionResult,
  TaskStepExecutor
} from './types'
import { taskStore, type TaskStore } from './task-store'
import { buildTaskStepPrompt } from './prompt-builder'
import { getReadyPendingSteps, validateTaskDependencies } from './task-scheduler'
import { evaluateWorkflowCondition } from './workflow-validation'

export type TaskControlAction = 'pause' | 'resume' | 'cancel'
export type TaskRunUpdate = {
  taskRunId: string
  run: TaskRun
  steps: TaskStep[]
  action: string
  taskStepId?: string
  payload?: Record<string, unknown>
}

type ActiveExecution = {
  controller: AbortController
  promise: Promise<TaskRun | null>
}

const TRANSIENT_EXTERNAL_AGENT_ERROR = /\bEOF\b|TLS handshake timeout|stream (?:was )?interrupted|loadCodeAssist|failed to get profile picture|ECONNRESET|ETIMEDOUT|socket hang up/i

async function waitForRetry(delayMs: number, signal: AbortSignal): Promise<void> {
  if (delayMs <= 0 || signal.aborted) return
  await new Promise<void>(resolve => {
    const timer = setTimeout(resolve, delayMs)
    signal.addEventListener('abort', () => {
      clearTimeout(timer)
      resolve()
    }, { once: true })
  })
}

/** Owns durable state, dependency scheduling, cancellation and resumable step execution. */
export class TaskRunner {
  private executor?: TaskStepExecutor
  private readonly active = new Map<string, ActiveExecution>()
  private readonly controls = new Map<string, Promise<unknown>>()
  private readonly listeners = new Set<(update: TaskRunUpdate) => void>()

  public constructor(private readonly store: TaskStore = taskStore) {}

  public setExecutor(executor: TaskStepExecutor): void {
    this.executor = executor
  }

  public subscribe(listener: (update: TaskRunUpdate) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  public async updatePlan(sessionId: string | undefined, messageId: number | string | undefined, plan: TaskPlanInput): Promise<TaskRun> {
    const status = this.deriveStatus(plan)
    const run = await this.store.upsertPlan(sessionId || 'default', messageId === undefined ? undefined : String(messageId), plan, status)
    await this.publish(run.id, 'plan_updated')
    return run
  }

  public checkpointActiveRuns(): Promise<void> {
    return this.store.checkpointActiveRuns()
  }

  public recoverInterruptedRuns(): Promise<number> {
    return this.store.recoverInterruptedRuns()
  }

  private serializeControl<T>(id: string, operation: () => Promise<T>): Promise<T> {
    const pending = (this.controls.get(id) || Promise.resolve()).catch(() => {}).then(operation)
    this.controls.set(id, pending)
    void pending.finally(() => { if (this.controls.get(id) === pending) this.controls.delete(id) }).catch(() => {})
    return pending
  }

  public control(taskRunId: string, action: TaskControlAction): Promise<TaskRun | null> {
    return this.serializeControl(taskRunId, () => this.applyControl(taskRunId, action))
  }

  private async applyControl(taskRunId: string, action: TaskControlAction): Promise<TaskRun | null> {
    const snapshot = await this.store.getRun(taskRunId)
    if (!snapshot) return null
    if (action === 'resume' && !['paused', 'pending'].includes(snapshot.run.status)) {
      throw new Error('只有暂停或等待中的编排可以继续')
    }
    const active = this.active.get(taskRunId)
    const status: Record<TaskControlAction, TaskRunStatus> = { pause: 'paused', resume: 'pending', cancel: 'cancelled' }
    let run = await this.store.setRunStatus(taskRunId, status[action], `user_${action}`)
    if (action === 'pause' || action === 'cancel') {
      active?.controller.abort()
      await active?.promise.catch(() => {})
      if (active) run = await this.store.setRunStatus(taskRunId, status[action], `user_${action}`)
    }
    if (run) await this.publish(taskRunId, action)
    if (action === 'resume' && run) this.executeInBackground(taskRunId)
    return run
  }

  public deleteRun(taskRunId: string): Promise<boolean> {
    return this.serializeControl(taskRunId, async () => {
      const snapshot = await this.store.getRun(taskRunId)
      if (!snapshot) return false
      if (this.active.has(taskRunId) || ['pending', 'running', 'paused'].includes(snapshot.run.status)) {
        await this.applyControl(taskRunId, 'cancel')
      }
      const deleted = await this.store.deleteRun(taskRunId)
      if (deleted) for (const listener of this.listeners) {
        try { listener({ taskRunId, ...snapshot, action: 'deleted' }) } catch (error) { console.error('[TaskRunner] update listener failed', error) }
      }
      return deleted
    })
  }

  public async retryStep(taskRunId: string, taskStepId: string) {
    const result = await this.store.retryStep(taskRunId, taskStepId)
    if (result) {
      await this.publish(taskRunId, 'retry_step', taskStepId)
      this.executeInBackground(taskRunId)
    }
    return result
  }

  public async retryFailedSteps(taskRunId: string) {
    const result = await this.store.retryFailedSteps(taskRunId)
    if (result && result.steps.some(step => step.status === 'pending')) {
      await this.publish(taskRunId, 'retry_failed_steps', undefined, {
        retriedStepIds: result.steps.filter(step => step.status === 'pending').map(step => step.id)
      })
      this.executeInBackground(taskRunId)
    }
    return result
  }

  public rerunAllSteps(taskRunId: string): Promise<{ run: TaskRun; steps: TaskStep[] } | null> {
    return this.serializeControl(taskRunId, async () => {
      const snapshot = await this.store.getRun(taskRunId)
      if (!snapshot) return null
      if (this.active.has(taskRunId) || ['pending', 'running', 'paused'].includes(snapshot.run.status)) {
        throw new Error('只能重新执行已经结束的流程')
      }
      const result = await this.store.rerunAllSteps(taskRunId)
      if (result) {
        await this.publish(taskRunId, 'rerun_all_steps', undefined, {
          rerunStepIds: result.steps.map(step => step.id)
        })
        this.executeInBackground(taskRunId)
      }
      return result
    })
  }

  public getRun(taskRunId: string) {
    return this.store.getRun(taskRunId)
  }

  public listRuns(sessionId?: string) {
    return this.store.listRuns(sessionId)
  }

  public listSubagentTasks(taskRunId: string) {
    return this.store.listSubagentTasks(taskRunId)
  }

  public async getRunForMessage(sessionId: string | undefined, messageId: number | string | undefined) {
    if (messageId === undefined) return null
    const runs = await this.store.listRuns(sessionId || 'default')
    return runs.find(item => String(item.run.messageId || '') === String(messageId)) || null
  }

  public async updateStep(
    taskRunId: string,
    taskStepId: string,
    status: 'in_progress' | 'completed' | 'blocked',
    update: { detail?: string; resultSummary?: string; artifactPaths?: string[] } = {}
  ) {
    const snapshot = await this.store.getRun(taskRunId)
    if (!snapshot) throw new Error('Task plan was not found.')
    if (['completed', 'failed', 'cancelled'].includes(snapshot.run.status)) {
      throw new Error(`Task plan is already ${snapshot.run.status}.`)
    }
    const target = snapshot.steps.find(step => step.id === taskStepId)
    if (!target) throw new Error(`Unknown task step: ${taskStepId}`)
    if (status === 'in_progress') {
      const otherRunning = snapshot.steps.find(step => step.status === 'running' && step.id !== taskStepId)
      if (otherRunning) throw new Error(`Complete or block ${otherRunning.id} before starting ${taskStepId}.`)
      const incompleteDependencies = (target.dependencies || []).filter(id =>
        snapshot.steps.find(step => step.id === id)?.status !== 'completed'
      )
      if (incompleteDependencies.length > 0) {
        throw new Error(`${taskStepId} is waiting for: ${incompleteDependencies.join(', ')}`)
      }
    }

    await this.store.setStepStatus(taskRunId, taskStepId, status === 'in_progress' ? 'running' : status, update)
    let current = await this.store.getRun(taskRunId)
    if (!current) return null

    if (status === 'completed' && !current.steps.some(step => step.status === 'running')) {
      const next = getReadyPendingSteps(current.steps)[0]
      if (next) {
        await this.store.setStepStatus(taskRunId, next.id, 'running', { detail: 'Ready for the next action.' })
        current = await this.store.getRun(taskRunId)
        if (!current) return null
      }
    }

    const nextRunStatus: TaskRunStatus = current.steps.some(step => step.status === 'blocked' || step.status === 'failed')
      ? 'blocked'
      : current.steps.every(step => step.status === 'completed')
        ? 'completed'
        : current.steps.some(step => step.status === 'running')
          ? 'running'
          : 'pending'
    await this.store.setRunStatus(taskRunId, nextRunStatus, `step_${status}`)
    await this.publish(taskRunId, `step_${status}`, taskStepId)
    return this.store.getRun(taskRunId)
  }

  public async finalizePlanForMessage(sessionId: string | undefined, messageId: number | string | undefined) {
    const snapshot = await this.getRunForMessage(sessionId, messageId)
    if (!snapshot || ['completed', 'failed', 'blocked', 'cancelled'].includes(snapshot.run.status)) return snapshot
    if (snapshot.steps.some(step => ['failed', 'blocked', 'cancelled'].includes(step.status))) return snapshot
    for (const step of snapshot.steps) {
      if (step.status !== 'completed') {
        await this.store.setStepStatus(snapshot.run.id, step.id, 'completed', {
          detail: step.detail || 'Completed when the agent finished successfully.'
        })
      }
    }
    await this.store.setRunStatus(snapshot.run.id, 'completed', 'agent_finished_successfully')
    await this.publish(snapshot.run.id, 'completed')
    return this.store.getRun(snapshot.run.id)
  }

  public async notify(taskRunId: string, action: string, taskStepId?: string, payload?: Record<string, unknown>): Promise<void> {
    await this.store.appendEvent(taskRunId, taskStepId, action, payload || {})
    await this.publish(taskRunId, action, taskStepId, payload)
  }

  /** Read one task snapshot per batch while preserving each original event. */
  public async notifyBatch(taskRunId: string, events: Array<Pick<TaskRunUpdate, 'action' | 'taskStepId' | 'payload'>>): Promise<void> {
    if (!events.length) return
    const snapshot = await this.store.getRun(taskRunId)
    if (!snapshot) return
    await this.store.appendEvents(
      taskRunId,
      events.map(event => ({ stepId: event.taskStepId, type: event.action, payload: event.payload || {} }))
    )
    for (const event of events) {
      const update = { taskRunId, run: snapshot.run, steps: snapshot.steps, ...event }
      for (const listener of this.listeners) {
        try { listener(update) } catch (error) { console.error('[TaskRunner] update listener failed', error) }
      }
    }
  }

  public executeRun(taskRunId: string, options: { maxConcurrency?: number } = {}): Promise<TaskRun | null> {
    const current = this.active.get(taskRunId)
    if (current) return current.promise
    if (!this.executor) return Promise.reject(new Error('TaskRunner executor has not been configured'))

    const controller = new AbortController()
    const promise = this.executeLoop(taskRunId, controller.signal, Math.max(1, Math.min(8, options.maxConcurrency || 1)))
      .finally(() => {
        if (this.active.get(taskRunId)?.controller === controller) this.active.delete(taskRunId)
      })
    this.active.set(taskRunId, { controller, promise })
    return promise
  }

  private async executeLoop(taskRunId: string, signal: AbortSignal, maxConcurrency: number): Promise<TaskRun | null> {
    if (signal.aborted || !(await this.store.getRun(taskRunId))) return null
    await this.store.setRunStatus(taskRunId, 'running', 'execution_started')
    await this.publish(taskRunId, 'execution_started')

    const inFlight = new Map<string, { agentId?: string; promise: Promise<void> }>()
    try {
      while (!signal.aborted) {
        const snapshot = await this.store.getRun(taskRunId)
        if (!snapshot) return null
        if (snapshot.run.status === 'paused' || snapshot.run.status === 'cancelled') return snapshot.run

        const pending = snapshot.steps.filter(step => step.status === 'pending' && !inFlight.has(step.id))
        if (pending.length === 0 && inFlight.size === 0) {
          const failed = snapshot.steps.some(step => step.status === 'failed' || step.status === 'blocked')
          const run = await this.store.setRunStatus(taskRunId, failed ? 'blocked' : 'completed', failed ? 'step_failed' : 'all_steps_completed')
          if (run) await this.publish(taskRunId, failed ? 'blocked' : 'completed')
          return run
        }

        const dependencyErrors = validateTaskDependencies(snapshot.steps)
        const ready = dependencyErrors.length === 0
          ? getReadyPendingSteps(snapshot.steps).filter(step => !inFlight.has(step.id))
          : []
        if (ready.length === 0 && inFlight.size === 0) {
          for (const step of pending) {
            await this.store.setStepStatus(taskRunId, step.id, 'blocked', {
              detail: dependencyErrors.length ? dependencyErrors.join('; ') : 'Dependencies cannot be satisfied.'
            })
          }
          const run = await this.store.setRunStatus(taskRunId, 'blocked', 'dependency_deadlock')
          if (run) await this.publish(taskRunId, 'dependency_deadlock')
          return run
        }

        let antigravityRunning = Array.from(inFlight.values()).some(entry => entry.agentId === 'antigravity')
        for (const step of ready) {
          if (inFlight.size >= maxConcurrency) break
          // Multiple simultaneous agy cold starts frequently fail during Google's
          // eligibility/profile requests. Serialize Antigravity while still allowing
          // other agents to use the remaining global concurrency slots.
          if (step.agentId === 'antigravity') {
            if (antigravityRunning) continue
            antigravityRunning = true
          }
          const promise = this.executeStep(snapshot.run, step, snapshot.steps, signal)
            .finally(() => {
              inFlight.delete(step.id)
            })
          inFlight.set(step.id, { agentId: step.agentId, promise })
        }

        if (inFlight.size === 0) break
        await Promise.race(Array.from(inFlight.values(), entry => entry.promise))
      }
    } finally {
      if (inFlight.size > 0) {
        await Promise.allSettled(Array.from(inFlight.values(), entry => entry.promise))
      }
    }

    return (await this.store.getRun(taskRunId))?.run || null
  }

  private async executeStep(run: TaskRun, step: TaskStep, allSteps: TaskStep[], signal: AbortSignal): Promise<void> {
    if (!this.executor || signal.aborted) return
    const parents = allSteps.filter(parent => (step.dependencies || []).includes(parent.id))
    const inactiveParent = parents.some(
      parent =>
        parent.status === 'skipped' ||
        (step.control?.branches?.[parent.id] &&
          parent.resultSummary !== step.control.branches[parent.id])
    )
    if (inactiveParent) {
      await this.store.setStepStatus(run.id, step.id, 'skipped', {
        detail: '条件未选中此分支',
        resultSummary: ''
      })
      await this.publish(run.id, 'step_skipped', step.id)
      return
    }
    await this.store.setStepStatus(run.id, step.id, 'running', { detail: 'Agent is working on this step.' })
    await this.publish(run.id, 'step_running', step.id)
    try {
      const completedSteps = allSteps.filter(candidate => candidate.status === 'completed')
      let result: TaskStepExecutionResult = { resultSummary: '' }
      const count = Math.max(1, Math.min(20, step.control?.repeat || 1))
      // Each successful iteration is checkpointed; resume does not repeat completed side effects.
      const snapshot = count > 1 ? await this.store.getRun(run.id) : null
      const iterations =
        snapshot?.events.filter(
          event => event.taskStepId === step.id && event.type === 'workflow_iteration'
        ) || []
      let completedIterations = iterations.length
      if (iterations.length) {
        result = iterations[iterations.length - 1].payload
          ?.result as unknown as TaskStepExecutionResult
      }
      while (completedIterations < count) {
        if (signal.aborted) throw new Error('TaskExecutionAborted')
        if (step.control?.kind === 'condition') {
          const condition = step.control.condition
          if (!condition) throw new Error('条件配置缺失')
          const source = completedSteps.find(parent => parent.id === condition.source)
          if (!source) throw new Error('条件来源未执行，无法判断')
          result = {
            resultSummary: String(
              evaluateWorkflowCondition(condition, source.resultSummary || '')
            )
          }
        } else {
          result = await this.executor({
            run,
            step,
            completedSteps,
            prompt:
              buildTaskStepPrompt(run, step, completedSteps) +
              (count > 1
                ? `\n\n当前是第 ${completedIterations + 1}/${count} 轮。上一轮输出：${result.resultSummary || '无'}`
                : ''),
            signal,
            reportProgress: async (detail: string) => {
              if (signal.aborted) return
              await this.store.setStepStatus(run.id, step.id, 'running', { detail })
              await this.publish(run.id, 'step_progress', step.id)
            }
          })
        }
        completedIterations++
        if (count > 1) {
          await this.store.appendEvent(run.id, step.id, 'workflow_iteration', {
            iteration: completedIterations,
            result
          })
          await this.publish(run.id, 'workflow_iteration', step.id, {
            iteration: completedIterations,
            count
          })
        }
      }
      if (signal.aborted) throw new Error('TaskExecutionAborted')
      await this.store.setStepStatus(run.id, step.id, 'completed', {
        detail: result.resultSummary,
        resultSummary: result.resultSummary,
        artifactPaths: result.artifactPaths || []
      })
      await this.publish(run.id, 'step_completed', step.id)
    } catch (error) {
      const latest = await this.store.getRun(run.id)
      if (signal.aborted || latest?.run.status === 'paused' || latest?.run.status === 'cancelled') {
        const nextStatus = latest?.run.status === 'cancelled' ? 'cancelled' : 'pending'
        await this.store.setStepStatus(run.id, step.id, nextStatus, { detail: nextStatus === 'pending' ? 'Paused at checkpoint; ready to resume.' : 'Cancelled.' })
        await this.publish(run.id, nextStatus, step.id)
        return
      }
      const message = error instanceof Error ? error.message : String(error)
      const retryCount = step.retryCount || 0
      const transientExternalFailure = TRANSIENT_EXTERNAL_AGENT_ERROR.test(message)
      const permanentRemoteFailure = step.connection?.kind === 'ssh' && /authentication methods failed|permission denied|主机密钥|密码引用|缺少已保存的登录密码|远端文件下载失败|远端 ACP 桥接尚未接入|ACP 任务已取消|ACP 任务失败|ACP 未返回任何正文|尝试离开指定远端工作目录/i.test(message)
      const maxRetries = step.control?.kind === 'rpa' || step.control?.kind === 'condition' || permanentRemoteFailure ? 0 : transientExternalFailure ? 4 : 2
      if (retryCount < maxRetries) {
        const retryDelayMs = transientExternalFailure ? Math.min(15_000, 2_000 * (2 ** retryCount)) : 0
        await this.store.setStepStatus(run.id, step.id, 'pending', {
          detail: `Attempt ${retryCount + 1} failed: ${message}. Retrying from checkpoint${retryDelayMs ? ` in ${Math.round(retryDelayMs / 1000)}s` : ''}.`,
          incrementRetry: true
        })
        await this.publish(run.id, 'step_retrying', step.id)
        await waitForRetry(retryDelayMs, signal)
      } else {
        await this.store.setStepStatus(run.id, step.id, 'failed', { detail: message, resultSummary: message })
        await this.publish(run.id, 'step_failed', step.id)
      }
    }
  }

  private async publish(taskRunId: string, action: string, taskStepId?: string, payload?: Record<string, unknown>): Promise<void> {
    const snapshot = await this.store.getRun(taskRunId)
    if (!snapshot) return
    const update = { taskRunId, run: snapshot.run, steps: snapshot.steps, action, taskStepId, payload }
    for (const listener of this.listeners) {
      try { listener(update) } catch (error) { console.error('[TaskRunner] update listener failed', error) }
    }
  }

  private executeInBackground(taskRunId: string): void {
    void this.executeRun(taskRunId).catch(error => console.error(`[TaskRunner] background execution failed for ${taskRunId}`, error))
  }

  private deriveStatus(plan: TaskPlanInput): TaskRunStatus {
    if (plan.steps.some(step => step.status === 'blocked')) return 'blocked'
    if (plan.steps.length > 0 && plan.steps.every(step => step.status === 'completed')) return 'completed'
    if (plan.steps.some(step => step.status === 'in_progress')) return 'running'
    return 'pending'
  }
}

export const taskRunner = new TaskRunner()
