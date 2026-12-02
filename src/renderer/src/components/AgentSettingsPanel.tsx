import React from 'react'
import { CheckCircle2, LoaderCircle, Plus, RefreshCw, Trash2, X } from 'lucide-react'
import { AgentBrandIcon } from './AgentBrandIcon'
import { requestConfirmation } from './confirmService'

type AgentStatus = 'unchecked' | 'missing' | 'ready' | 'interactive' | 'auth_required' | 'error'
type AgentProtocol = 'internal' | 'acp-v1' | 'claude-stream-json' | 'codex-app-server' | 'antigravity-json'

interface AgentListItem {
  id: string
  name: string
  description: string
  source: 'builtin' | 'custom'
  protocol: AgentProtocol
  executable: string
  args: string[]
  probe: null | {
    status: AgentStatus
    installed: boolean
    protocolVersion?: number
    latencyMs: number
    error?: string
    agentInfo?: { name?: string; version?: string }
  }
}

const STATUS_LABELS: Record<AgentStatus, string> = {
  unchecked: '未检测',
  missing: '未安装',
  ready: '可用',
  interactive: '交互式',
  auth_required: '需要登录',
  error: '连接失败'
}

function statusBadgeTone(status: AgentStatus): string {
  if (status === 'ready') return 'is-success'
  if (status === 'interactive') return 'is-info'
  if (status === 'missing' || status === 'error') return 'is-danger'
  if (status === 'auth_required') return 'is-warning'
  return 'is-neutral'
}

export function AgentSettingsPanel({ showToast }: { showToast: (message: string, type: any) => void }): React.JSX.Element {
  const [agents, setAgents] = React.useState<AgentListItem[]>([])
  const [loading, setLoading] = React.useState(true)
  const [testingId, setTestingId] = React.useState<string | null>(null)
  const [showAdd, setShowAdd] = React.useState(false)
  const [name, setName] = React.useState('')
  const [executable, setExecutable] = React.useState('')
  const [argsText, setArgsText] = React.useState('')

  const handleCloseModal = (): void => {
    setShowAdd(false)
    setName('')
    setExecutable('')
    setArgsText('')
  }

  const refresh = React.useCallback(async (): Promise<void> => {
    setLoading(true)
    try {
      setAgents(await window.api.listAgents())
    } catch (error: any) {
      showToast(error?.message || '读取 Agent 列表失败', 'error')
    } finally {
      setLoading(false)
    }
  }, [showToast])

  React.useEffect(() => { void refresh() }, [refresh])

  const testAgent = async (agent: AgentListItem): Promise<void> => {
    setTestingId(agent.id)
    try {
      const result = await window.api.probeAgent(agent.id)
      setAgents(current => current.map(item => item.id === agent.id ? { ...item, probe: result } : item))
      if (result.status === 'ready') showToast(`${agent.name} 连接成功`, 'success')
      else if (result.status === 'interactive') showToast(`${agent.name} 需要交互操作`, 'info')
      else if (result.status === 'auth_required') showToast(`${agent.name} 可以连接，但需要先登录`, 'info')
      else showToast(result.error || `${agent.name} 连接失败`, 'error')
    } catch (error: any) {
      showToast(error?.message || `${agent.name} 连接失败`, 'error')
    } finally {
      setTestingId(null)
    }
  }

  const addAgent = async (): Promise<void> => {
    if (!name.trim() || !executable.trim()) {
      showToast('请填写 Agent 名称和可执行文件', 'info')
      return
    }
    try {
      await window.api.upsertAgent({
        name: name.trim(),
        executable: executable.trim(),
        args: argsText.split(/\r?\n/).map(value => value.trim()).filter(Boolean)
      })
      setName('')
      setExecutable('')
      setArgsText('')
      setShowAdd(false)
      await refresh()
      showToast('Agent 已添加，可以开始测试连接', 'success')
    } catch (error: any) {
      showToast(error?.message || '添加 Agent 失败', 'error')
    }
  }

  const removeAgent = async (agent: AgentListItem): Promise<void> => {
    if (!(await requestConfirmation({
      title: '删除 Agent？',
      description: `Agent“${agent.name}”将被删除。`,
      confirmLabel: '删除 Agent',
      tone: 'danger'
    }))) return
    try {
      await window.api.deleteAgent(agent.id)
      await refresh()
      showToast('Agent 已删除', 'success')
    } catch (error: any) {
      showToast(error?.message || '删除 Agent 失败', 'error')
    }
  }

  return (
    <div className="settings-scroll-pane">
      <div className="settings-module-shell">
        <div className="settings-module-header">
          <div className="settings-module-heading">
            <h2 className="settings-module-title">Agents</h2>
            <p className="settings-module-desc">
              AgentPet 是默认内置 Agent；Claude Code、Codex、Antigravity CLI 与 OpenClaw 将直接调用本机已安装的命令行程序。
            </p>
          </div>
          <div className="settings-header-actions">
            <button className="settings-btn settings-btn-primary" type="button" onClick={() => setShowAdd(true)}>
              <Plus size={13} strokeWidth={2.2} aria-hidden="true" />
              <span>添加 Agent</span>
            </button>
          </div>
        </div>

        {showAdd && (
          <div className="mcp-modal-overlay" onClick={handleCloseModal}>
            <div className="mcp-modal-card settings-modal-card" onClick={e => e.stopPropagation()}>
              <div className="mcp-modal-header">
                <div className="mcp-modal-title">
                  <Plus size={15} strokeWidth={2.2} aria-hidden="true" />
                  <span>添加自定义 ACP Agent</span>
                </div>
                <button className="mcp-modal-close-btn" type="button" onClick={handleCloseModal} title="关闭">
                  <X size={16} strokeWidth={2} aria-hidden="true" />
                </button>
              </div>
              <div className="settings-modal-body">
                <div className="settings-field">
                  <label className="settings-field-label">名称</label>
                  <input
                    className="settings-input"
                    value={name}
                    onChange={event => setName(event.target.value)}
                    placeholder="例如：My Coding Agent"
                    autoFocus
                  />
                </div>
                <div className="settings-field">
                  <label className="settings-field-label">可执行文件</label>
                  <input
                    className="settings-input"
                    value={executable}
                    onChange={event => setExecutable(event.target.value)}
                    placeholder="例如：my-agent-acp 或 D:\tools\agent.exe"
                  />
                </div>
                <div className="settings-field">
                  <label className="settings-field-label">参数（每行一个参数）</label>
                  <textarea
                    className="settings-textarea is-mono"
                    rows={4}
                    value={argsText}
                    onChange={event => setArgsText(event.target.value)}
                    placeholder={'--acp\n--profile\ndefault'}
                  />
                </div>
              </div>
              <div className="settings-modal-footer">
                <button className="settings-btn settings-btn-secondary" type="button" onClick={handleCloseModal}>
                  取消
                </button>
                <button className="settings-btn settings-btn-primary" type="button" onClick={() => void addAgent()}>
                  保存 Agent
                </button>
              </div>
            </div>
          </div>
        )}

        {loading ? (
          <div className="settings-loading-box">
            <LoaderCircle className="spin" size={16} aria-hidden="true" />
            <span>正在加载 Agent 列表…</span>
          </div>
        ) : (
          <div className="settings-agent-list" role="list">
            {agents.map(agent => {
              const status: AgentStatus = agent.probe?.status || 'unchecked'
              const testing = testingId === agent.id
              return (
                <div key={agent.id} className="settings-agent-item" role="listitem">
                  <div className="settings-agent-row">
                    <div className="agent-brand-icon"><AgentBrandIcon agentId={agent.id} /></div>
                    <div className="settings-agent-main">
                      <div className="settings-agent-title-line">
                        <span className="settings-agent-name">{agent.name}</span>
                        {agent.id === 'agentpet' && <span className="settings-badge is-accent">默认</span>}
                        <span className={`settings-badge ${statusBadgeTone(status)}`}>
                          {status === 'ready' && <CheckCircle2 size={11} strokeWidth={2.2} aria-hidden="true" />}
                          <span>{STATUS_LABELS[status]}</span>
                        </span>
                      </div>
                      <div className="settings-agent-desc">{agent.description}</div>
                      {agent.protocol !== 'internal' && (
                        <div>
                          <code className="settings-agent-cmd">
                            {agent.executable}{agent.args.length > 0 ? ` ${agent.args.join(' ')}` : ''}
                          </code>
                        </div>
                      )}
                    </div>
                    <div className="settings-agent-actions">
                      {agent.protocol !== 'internal' && (
                        <button
                          className="settings-btn settings-btn-secondary settings-btn-sm"
                          type="button"
                          disabled={testing}
                          onClick={() => void testAgent(agent)}
                        >
                          <RefreshCw size={12} className={testing ? 'spin' : ''} aria-hidden="true" />
                          <span>{testing ? '检测中' : '测试连接'}</span>
                        </button>
                      )}
                      {agent.source === 'custom' && (
                        <button
                          className="settings-btn settings-btn-danger-ghost settings-btn-icon"
                          type="button"
                          title="删除 Agent"
                          aria-label={`删除 ${agent.name}`}
                          onClick={() => void removeAgent(agent)}
                        >
                          <Trash2 size={13} aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  </div>
                  {agent.probe?.error && (
                    <div className="settings-agent-error">{agent.probe.error}</div>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
