import React from 'react'
import type { AppStore } from '../hooks/useAppStore'
import { ModelConfigPanel } from '../components/ModelConfigPanel'
import { AgentSettingsPanel } from '../components/AgentSettingsPanel'
import { requestConfirmation } from '../components/confirmService'
import {
  AudioLines,
  Bot,
  Cat,
  Check,
  ChevronDown,
  Cpu,
  Database,
  FolderOpen,
  HardDrive,
  MessageSquare,
  Pencil,
  RotateCcw,
  Save,
  Settings2,
  Sparkles,
  Trash2,
  Upload,
  Volume2,
  X
} from 'lucide-react'
import './SettingsPage.css'

interface SettingsPageProps {
  store: AppStore
}

export function SettingsPage({ store }: SettingsPageProps): React.JSX.Element {
  const {
    settingsSubTab, setSettingsSubTab,
    // storage
    storageInputPath, setStorageInputPath,
    actualStoragePath, storageSaveStatus,
    handleSaveStoragePath,
    // avatar
    customModelDir, setCustomModelDir,
    customModelFile, setCustomModelFile,
    avatarList, refreshAvatarsList,
    showToast,
    // tts
    ttsEnabled, setTtsEnabled,
  } = store

  // 虚拟体编辑弹窗状态
  const [showEditAvatarModal, setShowEditAvatarModal] = React.useState(false)
  const [editingAvatar, setEditingAvatar] = React.useState<any>(null)
  const [editAvatarName, setEditAvatarName] = React.useState('')
  const [editAvatarStyle, setEditAvatarStyle] = React.useState('normal')
  const [editAvatarVoice, setEditAvatarVoice] = React.useState('zh-CN-XiaoxiaoNeural')
  const [editAvatarScale, setEditAvatarScale] = React.useState(1.0)
  const [editAvatarXOffset, setEditAvatarXOffset] = React.useState(0)
  const [editAvatarYOffset, setEditAvatarYOffset] = React.useState(0)
  const [openAvatarDropdownId, setOpenAvatarDropdownId] = React.useState<string | null>(null)
  const [dropdownPos, setDropdownPos] = React.useState<{ top?: number, bottom?: number, right: number }>({ top: 0, right: 0 })
  const [toolCacheStats, setToolCacheStats] = React.useState({ fileCount: 0, totalBytes: 0 })
  const [isLoadingToolCache, setIsLoadingToolCache] = React.useState(false)

  const formatBytes = (bytes: number): string => {
    if (bytes < 1024) return `${bytes} B`
    if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`
    if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`
    return `${(bytes / 1024 ** 3).toFixed(2)} GB`
  }

  const refreshToolCacheStats = React.useCallback(async (): Promise<void> => {
    setIsLoadingToolCache(true)
    try {
      setToolCacheStats(await window.api.getToolCacheStats())
    } catch (error) {
      console.error('读取工具调用缓存统计失败:', error)
    } finally {
      setIsLoadingToolCache(false)
    }
  }, [])

  React.useEffect(() => {
    if (settingsSubTab === 'storage') void refreshToolCacheStats()
  }, [actualStoragePath, refreshToolCacheStats, settingsSubTab])

  const handleClearToolCache = async (): Promise<void> => {
    if (toolCacheStats.fileCount === 0) return
    const confirmed = await requestConfirmation({
      title: '清理全部工具调用缓存？',
      description: '缓存可以安全删除，但旧记忆或经验 Markdown 中指向这些缓存文件的链接将无法继续读取。',
      confirmLabel: '确认清理',
      tone: 'warning'
    })
    if (!confirmed) return
    setIsLoadingToolCache(true)
    try {
      await window.api.clearToolCache()
      await refreshToolCacheStats()
      showToast('工具调用缓存已清理', 'success')
    } catch (error: any) {
      showToast(`清理工具调用缓存失败：${error?.message || error}`, 'error')
    } finally {
      setIsLoadingToolCache(false)
    }
  }

  // 点击外部/滚动/缩放时关闭下拉菜单
  React.useEffect(() => {
    if (!openAvatarDropdownId) return
    const handleClose = () => setOpenAvatarDropdownId(null)
    window.addEventListener('click', handleClose)
    window.addEventListener('scroll', handleClose, { capture: true })
    window.addEventListener('resize', handleClose)
    return () => {
      window.removeEventListener('click', handleClose)
      window.removeEventListener('scroll', handleClose, { capture: true })
      window.removeEventListener('resize', handleClose)
    }
  }, [openAvatarDropdownId])

  return (
    <div className="settings-page-root">
      {/* Sub Nav */}
      <nav className="settings-sub-nav" aria-label="设置模块">
        <button
          type="button"
          className={`settings-sub-tab ${settingsSubTab === 'keys' ? 'active' : ''}`}
          onClick={() => setSettingsSubTab('keys')}
        >
          <Cpu size={13} strokeWidth={2} aria-hidden="true" />
          <span>模型配置</span>
        </button>
        <button
          type="button"
          className={`settings-sub-tab ${settingsSubTab === 'agents' ? 'active' : ''}`}
          onClick={() => setSettingsSubTab('agents')}
        >
          <Bot size={13} strokeWidth={2} aria-hidden="true" />
          <span>Agents</span>
        </button>
        <button
          type="button"
          className={`settings-sub-tab ${settingsSubTab === 'storage' ? 'active' : ''}`}
          onClick={() => setSettingsSubTab('storage')}
        >
          <HardDrive size={13} strokeWidth={2} aria-hidden="true" />
          <span>本地存储</span>
        </button>
        <button
          type="button"
          className={`settings-sub-tab ${settingsSubTab === 'avatar' ? 'active' : ''}`}
          onClick={() => setSettingsSubTab('avatar')}
        >
          <Cat size={13} strokeWidth={2} aria-hidden="true" />
          <span>虚拟体设置</span>
        </button>
      </nav>

      {/* Sub Panel */}
      <div className="settings-content-host">
        {/* ── 模型配置 ── */}
        {settingsSubTab === 'keys' && <ModelConfigPanel store={store} />}
        {/* ── Agents 配置 ── */}
        {settingsSubTab === 'agents' && <AgentSettingsPanel showToast={showToast} />}
        {/* ── 本地存储 ── */}
        {settingsSubTab === 'storage' && (
          <div className="settings-scroll-pane">
            <div className="settings-module-shell">
              <div className="settings-module-header">
                <div className="settings-module-heading">
                  <h2 className="settings-module-title">本地存储</h2>
                  <p className="settings-module-desc">
                    统一管理聊天记录（chat/）、虚拟体形象（live2d/）、技能扩展包（skills/）与记忆信息（memory/）的根目录，以及工具调用输出缓存。
                  </p>
                </div>
              </div>

              <section className="settings-card" aria-label="数据存储目录">
                <div className="settings-card-header">
                  <div className="settings-card-title-group">
                    <HardDrive size={14} strokeWidth={2} className="settings-card-icon" aria-hidden="true" />
                    <h3 className="settings-card-title">数据存储目录</h3>
                  </div>
                  <span className="settings-card-meta">保存后自动迁移技能包与数据</span>
                </div>

                <div className="settings-card-body">
                  <div className="settings-field">
                    <label className="settings-field-label">当前生效的物理路径</label>
                    <div className="settings-path-box">{actualStoragePath || '正在加载路径信息...'}</div>
                  </div>

                  <div className="settings-field">
                    <label className="settings-field-label">自定义存储路径</label>
                    <div className="settings-input-row">
                      <input
                        type="text"
                        className="settings-input is-picker"
                        placeholder="点击选择自定义存储路径，留空则恢复默认目录"
                        value={storageInputPath}
                        onChange={e => setStorageInputPath(e.target.value)}
                        onClick={async () => {
                          const path = await window.api.selectDirectory({ title: '选择自定义存储路径' })
                          if (path) setStorageInputPath(path)
                        }}
                        readOnly
                        title="点击选择自定义存储路径"
                      />
                      <button
                        type="button"
                        className="settings-btn settings-btn-secondary settings-btn-input"
                        onClick={async () => {
                          const path = await window.api.selectDirectory({ title: '选择自定义存储路径' })
                          if (path) setStorageInputPath(path)
                        }}
                      >
                        <FolderOpen size={13} strokeWidth={2} aria-hidden="true" />
                        <span>选择文件夹</span>
                      </button>
                    </div>
                  </div>

                  {storageSaveStatus.type !== 'idle' && (
                    <div className={`settings-status-banner ${storageSaveStatus.type === 'success' ? 'is-success' : 'is-error'}`}>
                      {storageSaveStatus.message}
                    </div>
                  )}
                </div>

                <div className="settings-card-footer">
                  <span className="settings-footer-hint">如果留空保存，将退回默认的应用数据目录。</span>
                  <button type="button" className="settings-btn settings-btn-primary" onClick={handleSaveStoragePath}>
                    <Save size={13} strokeWidth={2} aria-hidden="true" />
                    <span>保存路径并迁移技能包</span>
                  </button>
                </div>
              </section>

              <section className="settings-card" aria-label="工具调用缓存">
                <div className="settings-inline-row">
                  <div className="settings-inline-row-main">
                    <div className="settings-row-icon-badge">
                      <Database size={14} strokeWidth={2} aria-hidden="true" />
                    </div>
                    <div className="settings-row-copy">
                      <div className="settings-row-title-line">
                        <span className="settings-row-title">工具调用缓存</span>
                        <span className="settings-stat-pill">
                          {isLoadingToolCache ? '正在统计…' : `${toolCacheStats.fileCount} 个文件 · ${formatBytes(toolCacheStats.totalBytes)}`}
                        </span>
                      </div>
                      <span className="settings-row-desc">
                        超大的工具输出会保存在这里，上下文只保留预览、路径与分页读取指令以减少 Token 占用。缓存可安全删除，但旧经验 Markdown 中的缓存链接可能失效。
                      </span>
                    </div>
                  </div>

                  <button
                    type="button"
                    className="settings-btn settings-btn-secondary"
                    disabled={isLoadingToolCache || toolCacheStats.fileCount === 0}
                    onClick={() => void handleClearToolCache()}
                  >
                    <Trash2 size={13} strokeWidth={2} aria-hidden="true" />
                    <span>清理缓存</span>
                  </button>
                </div>
              </section>
            </div>
          </div>
        )}

        {/* ── 虚拟体设置 ── */}
        {settingsSubTab === 'avatar' && (
          <div className="settings-scroll-pane">
            <div className="settings-module-shell">
              <div className="settings-module-header">
                <div className="settings-module-heading">
                  <h2 className="settings-module-title">虚拟体设置</h2>
                  <p className="settings-module-desc">
                    管理桌面挂件的 Live2D 形象、语音播报和模型微调参数。导入的外部模型会自动归档到统一存储目录。
                  </p>
                </div>

                <div className="settings-header-actions">
                  {(customModelDir || customModelFile) && (
                    <button
                      type="button"
                      className="settings-btn settings-btn-secondary"
                      onClick={async () => {
                        if (await requestConfirmation({
                          title: '恢复为默认形象？',
                          description: '将清除当前自定义形象配置，并还原为系统内置默认形象。',
                          confirmLabel: '确认恢复',
                          tone: 'warning'
                        })) {
                          await window.api.clearCustomModel()
                          setCustomModelDir('')
                          setCustomModelFile('')
                          showToast('已恢复为默认形象！', 'success')
                        }
                      }}
                    >
                      <RotateCcw size={13} strokeWidth={2} aria-hidden="true" />
                      <span>恢复默认</span>
                    </button>
                  )}
                  <button
                    type="button"
                    className="settings-btn settings-btn-primary"
                    onClick={async () => {
                      try {
                        const res = await window.api.selectModelDir()
                        if (res) {
                          setCustomModelDir(res.customModelDir)
                          setCustomModelFile(res.customModelFile)
                          await refreshAvatarsList()
                          showToast('虚拟体导入并启用成功！', 'success')
                        }
                      } catch (e: any) {
                        showToast(e.message || '更换虚拟体失败', 'error')
                      }
                    }}
                  >
                    <Upload size={13} strokeWidth={2} aria-hidden="true" />
                    <span>导入虚拟体</span>
                  </button>
                </div>
              </div>

              {/* TTS 语音开关 */}
              <section className="settings-card" aria-label="语音朗读设置">
                <div className="settings-inline-row">
                  <div className="settings-inline-row-main">
                    <div className="settings-row-icon-badge">
                      <Volume2 size={14} strokeWidth={2} aria-hidden="true" />
                    </div>
                    <div className="settings-row-copy">
                      <span className="settings-row-title">语音朗读</span>
                      <span className="settings-row-desc">
                        开启后大模型回复将自动朗读，具体音色可在下方虚拟体参数中单独设置。
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={ttsEnabled}
                    aria-label="切换语音朗读"
                    className={`settings-switch ${ttsEnabled ? 'is-on' : ''}`}
                    onClick={() => {
                      const next = !ttsEnabled
                      setTtsEnabled(next)
                      localStorage.setItem('agentpet_tts_enabled', String(next))
                    }}
                  >
                    <span className="settings-switch-thumb" />
                  </button>
                </div>
              </section>

              {/* 本地形象库 */}
              <section className="settings-card" aria-label="本地形象库">
                <div className="settings-card-header">
                  <div className="settings-card-title-group">
                    <Cat size={14} strokeWidth={2} className="settings-card-icon" aria-hidden="true" />
                    <h3 className="settings-card-title">本地形象库</h3>
                  </div>
                  <span className="settings-card-meta">共 {avatarList.length} 个形象</span>
                </div>

                <div className="settings-table-scroll">
                  <table className="settings-table">
                    <thead>
                      <tr>
                        <th>虚拟体</th>
                        <th>语言风格</th>
                        <th>语音声音</th>
                        <th style={{ width: '92px', textAlign: 'center' }}>状态</th>
                        <th style={{ width: '96px', textAlign: 'right' }}>操作</th>
                      </tr>
                    </thead>
                    <tbody>
                      {avatarList.map(avatar => {
                        const isActive = avatar.isDefault ? (!customModelDir && !customModelFile) : (customModelDir === avatar.dir)
                        return (
                          <tr key={avatar.id}>
                            <td>
                              <div className="settings-avatar-cell">
                                {avatar.isDefault ? (
                                  <div className="settings-avatar-thumb is-default">
                                    <Cat size={15} strokeWidth={2} aria-hidden="true" />
                                  </div>
                                ) : (
                                  <div className="settings-avatar-thumb is-custom">
                                    {avatar.name.substring(0, 2).toUpperCase()}
                                  </div>
                                )}
                                <div className="settings-avatar-info">
                                  <span className="settings-avatar-name">{avatar.name}</span>
                                  {avatar.isDefault ? (
                                    <span className="settings-avatar-sub">系统内置经典形象</span>
                                  ) : (
                                    <span className="settings-avatar-sub" title={avatar.dir}>{avatar.dir}</span>
                                  )}
                                </div>
                              </div>
                            </td>
                            <td>
                              <span className="settings-style-chip">
                                {avatar.languageStyle === 'cute' ? (
                                  <><Sparkles size={13} strokeWidth={2} aria-hidden="true" />可爱风格</>
                                ) : (
                                  <><MessageSquare size={13} strokeWidth={2} aria-hidden="true" />常规风格</>
                                )}
                              </span>
                            </td>
                            <td>
                              {(() => {
                                const voiceMap: Record<string, string> = {
                                  'zh-CN-XiaoxiaoNeural': '萝莉甜妹',
                                  'zh-CN-XiaoyiNeural': '活泼少女',
                                  'zh-CN-XiaoxuanNeural': '可爱萌妹',
                                  'zh-CN-XiaomoNeural': '温柔御姐',
                                  'zh-CN-XiaohanNeural': '知性御姐',
                                  'zh-CN-XiaoruiNeural': '成熟女王',
                                  'zh-CN-XiaozhenNeural': '专业女声',
                                  'zh-CN-YunxiNeural': '活力少年',
                                  'zh-CN-YunjianNeural': '磁性男声',
                                  'zh-CN-YunyangNeural': '新闻播音'
                                }
                                return voiceMap[avatar.voice] || avatar.voice || '萝莉甜妹'
                              })()}
                            </td>
                            <td style={{ textAlign: 'center' }}>
                              <span className={`settings-badge ${isActive ? 'is-success' : 'is-neutral'}`}>
                                {isActive ? '使用中' : '未启用'}
                              </span>
                            </td>
                            <td style={{ textAlign: 'right' }}>
                              <button
                                type="button"
                                className="settings-btn settings-btn-secondary settings-btn-sm"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  if (openAvatarDropdownId === avatar.id) {
                                    setOpenAvatarDropdownId(null)
                                  } else {
                                    const rect = e.currentTarget.getBoundingClientRect()
                                    const spaceBelow = window.innerHeight - rect.bottom
                                    if (spaceBelow < 160) {
                                      setDropdownPos({ bottom: window.innerHeight - rect.top + 4, right: window.innerWidth - rect.right })
                                    } else {
                                      setDropdownPos({ top: rect.bottom + 4, right: window.innerWidth - rect.right })
                                    }
                                    setOpenAvatarDropdownId(avatar.id)
                                  }
                                }}
                              >
                                <Settings2 size={12} strokeWidth={2} aria-hidden="true" />
                                <span>操作</span>
                                <ChevronDown size={12} strokeWidth={2} aria-hidden="true" />
                              </button>

                              {openAvatarDropdownId === avatar.id && (
                                <div
                                  className="settings-dropdown-menu"
                                  style={{
                                    top: dropdownPos.top !== undefined ? `${dropdownPos.top}px` : 'auto',
                                    bottom: dropdownPos.bottom !== undefined ? `${dropdownPos.bottom}px` : 'auto',
                                    right: `${dropdownPos.right}px`
                                  }}
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  {!isActive && (
                                    <button
                                      type="button"
                                      className="settings-dropdown-item"
                                      onClick={async () => {
                                        try {
                                          if (avatar.isDefault) {
                                            await window.api.clearCustomModel()
                                            setCustomModelDir('')
                                            setCustomModelFile('')
                                          } else {
                                            const res = await window.api.switchAvatar({ dir: avatar.dir, configFile: avatar.configFile })
                                            setCustomModelDir(res.customModelDir)
                                            setCustomModelFile(res.customModelFile)
                                          }
                                          showToast('已启用此虚拟形象！', 'success')
                                        } catch (err: any) {
                                          showToast(err.message || '切换形象失败', 'error')
                                        }
                                        setOpenAvatarDropdownId(null)
                                      }}
                                    >
                                      <Check size={13} strokeWidth={2} aria-hidden="true" />
                                      <span>启用</span>
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    className="settings-dropdown-item"
                                    onClick={() => {
                                      setEditingAvatar(avatar)
                                      setEditAvatarName(avatar.name)
                                      setEditAvatarStyle(avatar.languageStyle || 'normal')
                                      setEditAvatarVoice(avatar.voice || 'zh-CN-XiaoxiaoNeural')
                                      setEditAvatarScale(avatar.scale ?? 1.0)
                                      setEditAvatarXOffset(avatar.xOffset ?? 0)
                                      setEditAvatarYOffset(avatar.yOffset ?? 0)
                                      setShowEditAvatarModal(true)
                                      setOpenAvatarDropdownId(null)
                                    }}
                                  >
                                    <Pencil size={13} strokeWidth={2} aria-hidden="true" />
                                    <span>编辑参数</span>
                                  </button>
                                  {!avatar.isDefault && (
                                    <>
                                      <div className="settings-dropdown-divider" />
                                      <button
                                        type="button"
                                        className="settings-dropdown-item is-danger"
                                        onClick={async () => {
                                          setOpenAvatarDropdownId(null)
                                          if (await requestConfirmation({
                                            title: `彻底删除形象 [${avatar.name}]？`,
                                            description: '这会物理清空对应的本地模型文件夹，此操作不可撤销。',
                                            confirmLabel: '彻底删除',
                                            tone: 'danger'
                                          })) {
                                            try {
                                              await window.api.deleteAvatar(avatar.dir)
                                              await refreshAvatarsList()
                                              showToast('形象已成功删除。', 'success')
                                            } catch (err: any) {
                                              showToast(err.message || err, 'error')
                                            }
                                          }
                                        }}
                                      >
                                        <Trash2 size={13} strokeWidth={2} aria-hidden="true" />
                                        <span>删除</span>
                                      </button>
                                    </>
                                  )}
                                </div>
                              )}
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              </section>
            </div>
          </div>
        )}

      </div>

      {/* 虚拟体参数编辑弹窗 Modal */}
      {showEditAvatarModal && editingAvatar && (
        <div
          className="mcp-modal-overlay"
          onClick={() => {
            setShowEditAvatarModal(false)
            setEditingAvatar(null)
          }}
        >
          <div className="mcp-modal-card settings-modal-card" onClick={e => e.stopPropagation()}>
            <div className="mcp-modal-header">
              <div className="mcp-modal-title">
                <Pencil size={15} strokeWidth={2} aria-hidden="true" />
                <span>编辑虚拟体参数</span>
              </div>
              <button
                type="button"
                className="mcp-modal-close-btn"
                onClick={() => { setShowEditAvatarModal(false); setEditingAvatar(null) }}
                title="关闭"
              >
                <X size={16} strokeWidth={2} aria-hidden="true" />
              </button>
            </div>

            <div className="settings-modal-body">
              <div className="settings-modal-grid-2">
                <div className="settings-field">
                  <label className="settings-field-label">名称别名</label>
                  <input
                    type="text"
                    className="settings-input"
                    placeholder="给形象起个名字"
                    value={editAvatarName}
                    onChange={e => setEditAvatarName(e.target.value)}
                  />
                </div>

                <div className="settings-field">
                  <label className="settings-field-label">语言风格</label>
                  <select
                    className="settings-select"
                    value={editAvatarStyle}
                    onChange={e => setEditAvatarStyle(e.target.value)}
                  >
                    <option value="cute">可爱风格</option>
                    <option value="normal">常规风格（友好）</option>
                  </select>
                </div>
              </div>

              <div className="settings-field">
                <label className="settings-field-label">语音声音</label>
                <div className="settings-input-row">
                  <select
                    className="settings-select"
                    value={editAvatarVoice}
                    onChange={e => setEditAvatarVoice(e.target.value)}
                    style={{ flex: 1 }}
                  >
                    <option value="zh-CN-XiaoxiaoNeural">萝莉甜妹 (Xiaoxiao)</option>
                    <option value="zh-CN-XiaoyiNeural">活泼少女 (Xiaoyi)</option>
                    <option value="zh-CN-XiaoxuanNeural">可爱萌妹 (Xiaoxuan)</option>
                    <option value="zh-CN-XiaomoNeural">温柔御姐 (Xiaomo)</option>
                    <option value="zh-CN-XiaohanNeural">知性御姐 (Xiaohan)</option>
                    <option value="zh-CN-XiaoruiNeural">成熟女王 (Xiaorui)</option>
                    <option value="zh-CN-XiaozhenNeural">专业女声 (Xiaozhen)</option>
                    <option value="zh-CN-YunxiNeural">活力少年 (Yunxi)</option>
                    <option value="zh-CN-YunjianNeural">磁性男声 (Yunjian)</option>
                    <option value="zh-CN-YunyangNeural">新闻播音 (Yunyang)</option>
                  </select>
                  <button
                    type="button"
                    className="settings-btn settings-btn-secondary settings-btn-input"
                    onClick={async () => {
                      try {
                        const buf = await window.api.synthesizeTts('你好呀，我是你的桌面助手！', editAvatarVoice)
                        if (buf) {
                          const blob = new Blob([buf], { type: 'audio/mp3' })
                          const url = URL.createObjectURL(blob)
                          const audio = new Audio(url)
                          audio.onended = () => URL.revokeObjectURL(url)
                          audio.play()
                        }
                      } catch (e) {
                        console.error('试听失败', e)
                      }
                    }}
                  >
                    <AudioLines size={13} strokeWidth={2} aria-hidden="true" />
                    <span>试听</span>
                  </button>
                </div>
                <span className="settings-field-help">
                  语言风格决定回复语气，语音声音将在开启朗读后自动生效。
                </span>
              </div>

              <div className="settings-field">
                <label className="settings-field-label">
                  <span>微调缩放比例</span>
                  <span className="settings-field-value">{editAvatarScale.toFixed(2)}x</span>
                </label>
                <div className="settings-slider-row">
                  <input
                    type="range"
                    min="0.5"
                    max="2.0"
                    step="0.05"
                    className="settings-range-input"
                    value={editAvatarScale}
                    onChange={e => setEditAvatarScale(parseFloat(e.target.value))}
                  />
                  <input
                    type="number"
                    min="0.5"
                    max="2.0"
                    step="0.05"
                    className="settings-number-input"
                    value={editAvatarScale}
                    onChange={e => {
                      const val = parseFloat(e.target.value)
                      if (!isNaN(val)) setEditAvatarScale(val)
                    }}
                  />
                </div>
              </div>

              <div className="settings-field">
                <label className="settings-field-label">
                  <span>水平位置微调 (X 轴)</span>
                  <span className="settings-field-value">{editAvatarXOffset} px</span>
                </label>
                <div className="settings-slider-row">
                  <input
                    type="range"
                    min="-200"
                    max="200"
                    step="1"
                    className="settings-range-input"
                    value={editAvatarXOffset}
                    onChange={e => setEditAvatarXOffset(parseInt(e.target.value, 10))}
                  />
                  <input
                    type="number"
                    min="-200"
                    max="200"
                    step="1"
                    className="settings-number-input"
                    value={editAvatarXOffset}
                    onChange={e => {
                      const val = parseInt(e.target.value, 10)
                      if (!isNaN(val)) setEditAvatarXOffset(val)
                    }}
                  />
                </div>
              </div>

              <div className="settings-field">
                <label className="settings-field-label">
                  <span>垂直位置微调 (Y 轴)</span>
                  <span className="settings-field-value">{editAvatarYOffset} px</span>
                </label>
                <div className="settings-slider-row">
                  <input
                    type="range"
                    min="-200"
                    max="200"
                    step="1"
                    className="settings-range-input"
                    value={editAvatarYOffset}
                    onChange={e => setEditAvatarYOffset(parseInt(e.target.value, 10))}
                  />
                  <input
                    type="number"
                    min="-200"
                    max="200"
                    step="1"
                    className="settings-number-input"
                    value={editAvatarYOffset}
                    onChange={e => {
                      const val = parseInt(e.target.value, 10)
                      if (!isNaN(val)) setEditAvatarYOffset(val)
                    }}
                  />
                </div>
              </div>
            </div>

            <div className="settings-modal-footer">
              <button
                type="button"
                className="settings-btn settings-btn-secondary"
                onClick={() => { setShowEditAvatarModal(false); setEditingAvatar(null) }}
              >
                取消
              </button>
              <button
                type="button"
                className="settings-btn settings-btn-primary"
                onClick={async () => {
                  if (!editAvatarName.trim()) {
                    showToast('名称不能为空！', 'error')
                    return
                  }
                  try {
                    await window.api.saveAvatarConfig({
                      id: editingAvatar.id,
                      name: editAvatarName.trim(),
                      languageStyle: editAvatarStyle,
                      voice: editAvatarVoice,
                      scale: editAvatarScale,
                      xOffset: editAvatarXOffset,
                      yOffset: editAvatarYOffset
                    })
                    await refreshAvatarsList()
                    setShowEditAvatarModal(false)
                    setEditingAvatar(null)
                    showToast('虚拟体参数已更新！', 'success')
                  } catch (err: any) {
                    showToast(err.message || '保存失败', 'error')
                  }
                }}
              >
                保存修改
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  )
}
