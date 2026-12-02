/* eslint-disable react-hooks/set-state-in-effect */
import React, { Suspense, lazy, useState, useRef, useEffect, useMemo } from 'react'
import { createPortal } from 'react-dom'
import { useAppStore, useAppStoreRaw } from '../hooks/useAppStore'
import type { Session } from '../hooks/useAppStore'
import { ChatControllerProvider } from '../hooks/useChatController'
import { OverviewIcon, SkillsIcon, SettingsIcon } from './icons/Icons'
import {
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleX,
  Copy,
  FolderOpen,
  KeyRound,
  Library,
  Lightbulb,
  List,
  Menu,
  Minus,
  MessageSquareText,
  Moon,
  MoreHorizontal,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  PanelTopClose,
  Plus,
  Route,
  ScrollText,
  Settings as SettingsGlyph,
  Square,
  Store,
  Sun,
  Workflow,
  X
} from 'lucide-react'
import { RecentSessionList } from './RecentSessionList'
import { PermissionModeControl } from './PermissionModeControl'
import { normalizeSearchCitations } from '../utils/helpers'
import { AgentPetMark } from './AgentPetMark'
import { Tooltip } from './Tooltip'
import { ConfirmDialog } from './ConfirmDialog'
import { PermissionApprovalCard } from './PermissionApprovalCard'
import { NotificationCenter } from './NotificationCenter'
import { CronLogDetailModal } from './CronLogDetailModal'

const ChatPage = lazy(() => import('../pages/ChatPage').then(module => ({ default: module.ChatPage })))
const ControlPage = lazy(() => import('../pages/ControlPage').then(module => ({ default: module.ControlPage })))
const AgentPage = lazy(() => import('../pages/AgentPage').then(module => ({ default: module.AgentPage })))
const SettingsPage = lazy(() => import('../pages/SettingsPage').then(module => ({ default: module.SettingsPage })))
const LogsPage = lazy(() => import('../pages/LogsPage').then(module => ({ default: module.LogsPage })))
const TrajectoryPage = lazy(() => import('../pages/TrajectoryPage').then(module => ({ default: module.TrajectoryPage })))
const WikiPage = lazy(() => import('../pages/WikiPage').then(module => ({ default: module.WikiPage })))
const WorkflowPage = lazy(() => import('../pages/WorkflowPage').then(module => ({ default: module.WorkflowPage })))
const SkillHubPage = lazy(() => import('../pages/SkillHubPage').then(module => ({ default: module.SkillHubPage })))
const FilePreviewPanel = lazy(() =>
  import('./FilePreviewPanel').then(module => ({ default: module.FilePreviewPanel }))
)

function PageLoadingFallback(): React.JSX.Element {
  return <div className="page-loading-placeholder" aria-hidden="true" />
}

function getChatHeaderTitle(session: Session | undefined): string {
  if (!session) return '本地安全沙箱会话'
  const storedName = String(session.name || '')
  if (!storedName.endsWith('...')) return storedName

  const firstUserMessage = session.messages?.find((message) => message?.sender === 'user')
  const sourceText = String(firstUserMessage?.text || '').replace(/\s+/g, ' ').trim()
  if (!sourceText) return storedName
  return sourceText.length > 32 ? `${sourceText.slice(0, 32)}...` : sourceText
}

type FunctionPageId =
  | 'control' | 'agents' | 'agent' | 'skillhub' | 'knowledge' | 'workflow' | 'logs' | 'settings'

type WorkspaceTab =
  | { key: string; kind: 'session'; sessionId: string }
  | { key: string; kind: 'page'; pageId: FunctionPageId }

const FUNCTION_PAGE_LABELS: Record<FunctionPageId, string> = {
  agents: 'Agents',
  skillhub: '技能市场',
  control: '订阅频道',
  agent: '代理',
  knowledge: 'Wiki',
  workflow: '工作流',
  logs: '日志',
  settings: '设置'
}

const AGENT_SUB_TAB_LABELS: Record<string, string> = {
  skills: '技能加入',
  memory: '记忆控制',
  cron: '定时任务',
  mcp: 'MCP 服务'
}

const SETTINGS_SUB_TAB_LABELS: Record<string, string> = {
  keys: '模型配置',
  agents: 'Agents',
  storage: '存储管理',
  avatar: '虚拟体'
}

const isFunctionPage = (tab: string): tab is FunctionPageId =>
  Object.prototype.hasOwnProperty.call(FUNCTION_PAGE_LABELS, tab)

const restoreWorkspaceTabs = (): WorkspaceTab[] => {
  try {
    const saved = JSON.parse(localStorage.getItem('agentpet_workspace_tabs') || '[]')
    if (!Array.isArray(saved)) return []
    const tabs: WorkspaceTab[] = []
    const keys = new Set<string>()
    for (const item of saved) {
      let tab: WorkspaceTab | null = null
      if (item?.kind === 'session' && typeof item.sessionId === 'string' && item.sessionId) {
        tab = { key: `session:${item.sessionId}`, kind: 'session', sessionId: item.sessionId }
      } else if (item?.kind === 'page' && isFunctionPage(item.pageId)) {
        tab = { key: `page:${item.pageId}`, kind: 'page', pageId: item.pageId }
      }
      if (tab && !keys.has(tab.key)) {
        tabs.push(tab)
        keys.add(tab.key)
      }
    }
    return tabs
  } catch {
    return []
  }
}

const checkIsThinking = (s: Session | undefined): boolean => {
  if (!s || !s.messages) return false
  for (let i = s.messages.length - 1; i >= 0; i--) {
    const m = s.messages[i]
    if (m.sender === 'agent') return !!m.isThinking
  }
  return false
}

function getSessionPreview(session: Session): string {
  const messages = session.messages || []
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index]
    if (message.sender === 'system' || message.isThinking) continue
    const text = normalizeSearchCitations(message.text || '', 'plain')
      .replace(/```[\s\S]*?```/g, '[代码]')
      .replace(/[-*_`#>]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
    if (text) return text.slice(0, 40)
    const fileNames = Array.isArray(message.fileInfos)
      ? message.fileInfos.map((file: { name?: string }) => file.name).filter(Boolean)
      : []
    if (fileNames.length > 0) return `附件：${fileNames.join('、')}`
    if (message.fileInfo?.name) return `附件：${message.fileInfo.name}`
  }
  return (session.contextSummary || '').replace(/\s+/g, ' ').trim().slice(0, 40)
}

/** Keeps the shell stable while only the active agent message text is growing. */
function createShellSessionsSelector(): (state: { sessions: Session[] }) => Session[] {
  let cachedSessions: Session[] = []
  let cachedSignatures: string[] = []
  return (state: { sessions: Session[] }) => {
    const sessions = state.sessions
    const signatures = sessions.map((session) =>
      [
        session.id,
        session.name,
        session.pinned ? '1' : '0',
        session.workspacePath || '',
        session.createdAt || session.time,
        checkIsThinking(session) ? '1' : '0',
        getSessionPreview(session)
      ].join('\u0000')
    )
    if (
      signatures.length === cachedSignatures.length &&
      signatures.every((signature, index) => signature === cachedSignatures[index])
    ) {
      return cachedSessions
    }
    cachedSessions = sessions
    cachedSignatures = signatures
    return sessions
  }
}

export function AgentWindow(): React.JSX.Element {
  const store = useAppStore()
  const selectShellSessions = useMemo(() => createShellSessionsSelector(), [])

  // 使用 Zustand 细粒度选择器订阅状态以阻止全局无用重渲染
  const theme = useAppStoreRaw((state) => state.theme)
  const isCollapsed = useAppStoreRaw((state) => state.isCollapsed)
  const activeTab = useAppStoreRaw((state) => state.activeTab)
  const agentSubTab = useAppStoreRaw((state) => state.agentSubTab)
  const settingsSubTab = useAppStoreRaw((state) => state.settingsSubTab)
  const showApiKeyModal = useAppStoreRaw((state) => state.showApiKeyModal)
  const sessions = useAppStoreRaw(selectShellSessions)
  const activeSessionId = useAppStoreRaw((state) => state.activeSessionId)
  const customModelFile = useAppStoreRaw((state) => state.customModelFile)
  const skillsList = useAppStoreRaw((state) => state.skillsList)
  const contextRounds = useAppStoreRaw((state) => state.contextRounds)
  const toast = useAppStoreRaw((state) => state.toast)
  const activePermissionRequest = useAppStoreRaw((state) => state.activePermissionRequest)
  const generatedFiles = useAppStoreRaw((state) => state.generatedFiles)
  const openTabs = useAppStoreRaw((state) => state.openTabs)
  const showFilePanel = useAppStoreRaw((state) => state.showFilePanel)
  const isSessionsInitialized = useAppStoreRaw((state) => state.isSessionsInitialized)
  const sessionsById = useMemo(
    () => new Map(sessions.map((session) => [session.id, session])),
    [sessions]
  )
  const visibleFileCount = useMemo(
    () => new Set([...generatedFiles, ...openTabs].map((file) => file.path)).size,
    [generatedFiles, openTabs]
  )

  useEffect(() => {
    if (activePermissionRequest?.permissionKind !== 'scheduled-task') return
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const frame = window.requestAnimationFrame(() => {
      document.querySelector<HTMLElement>('.scheduled-permission-dialog button')?.focus()
    })
    return () => {
      window.cancelAnimationFrame(frame)
      previousFocus?.focus()
    }
  }, [activePermissionRequest?.permissionKind, activePermissionRequest?.requestId])

  // 派生状态从 Zustand 中获取
  const activeSession = sessionsById.get(activeSessionId) || sessions[0] || { messages: [] }
  const activeSessMessages = activeSession.messages || []

  const [showSplash, setShowSplash] = useState(true)
  const [splashFadeOut, setSplashFadeOut] = useState(false)
  const [isMinDelayPassed, setIsMinDelayPassed] = useState(false)

  useEffect(() => {
    const timer = setTimeout(() => {
      setIsMinDelayPassed(true)
    }, window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 1200 : 2600)
    return () => clearTimeout(timer)
  }, [])

  useEffect(() => {
    if (isMinDelayPassed && isSessionsInitialized) {
      setSplashFadeOut(true)
      const destroyTimer = setTimeout(() => {
        setShowSplash(false)
      }, 400)
      return () => clearTimeout(destroyTimer)
    }
    return undefined
  }, [isMinDelayPassed, isSessionsInitialized])

  const {
    handleThemeToggle,
    setIsCollapsed,
    setActiveTab,
    setSettingsSubTab,
    setShowApiKeyModal,
    setActiveSessionId,
    handleCreateNewSession,
    handleDeleteSession,
    handleTogglePinSession,
    handleRenameSession,
    setHighlightedMessageId,
    setShowFilePanel,
    setPreviewFile,
    setOpenTabs,
    loadGeneratedFiles
  } = store

  const currentAvatarName = customModelFile
    ? customModelFile.replace(/\.model3\.json$/i, '')
    : 'Mao'

  const [showHistoryDropdown, setShowHistoryDropdown] = useState(false)
  const [showTrajectory, setShowTrajectory] = useState(false)
  const historyDropdownRef = useRef<HTMLDivElement>(null)
  const historyMenuRef = useRef<HTMLDivElement>(null)
  const [historyMenuPosition, setHistoryMenuPosition] = useState({ top: 0, right: 0 })

  // 视口响应式自适应：当屏幕宽度小于等于 900px 时自动收起侧边栏为 Mini Rail 模式，扩宽后自动恢复
  const autoCollapsedByMediaRef = useRef(false)
  const isCollapsedRef = useRef(isCollapsed)
  isCollapsedRef.current = isCollapsed

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return
    const mql = window.matchMedia('(max-width: 900px)')
    const handleMediaChange = (e: MediaQueryListEvent | MediaQueryList) => {
      if (e.matches) {
        if (!isCollapsedRef.current) {
          autoCollapsedByMediaRef.current = true
          setIsCollapsed(true)
        }
      } else {
        if (autoCollapsedByMediaRef.current) {
          autoCollapsedByMediaRef.current = false
          setIsCollapsed(false)
        }
      }
    }

    handleMediaChange(mql)
    mql.addEventListener('change', handleMediaChange)
    return () => mql.removeEventListener('change', handleMediaChange)
  }, [setIsCollapsed])

  // 保护：一旦进入轨迹视图或切换非 chat 页面，立即清除编排全屏沉浸样式，防止标题栏控制按钮与内容区按钮重叠
  useEffect(() => {
    if (showTrajectory || activeTab !== 'chat') {
      document.documentElement.classList.remove('collab-takeover-active')
    }
  }, [showTrajectory, activeTab])

  const chatActions = useMemo(
    () => ({
      setInputValue: store.setInputValue,
      handleSendChat: store.handleSendChat,
      saveLlmConfig: store.saveLlmConfig,
      setAttachedFiles: store.setAttachedFiles,
      setSelectedKnowledgeBase: store.setSelectedKnowledgeBase,
      handlePasteFiles: store.handlePasteFiles,
      handleUploadFile: store.handleUploadFile,
      setHighlightedMessageId: store.setHighlightedMessageId,
      handleAbortLlm: store.handleAbortLlm,
      handleUpdateExecutionDevice: store.handleUpdateExecutionDevice,
      handleConnectSsh: store.handleConnectSsh,
      handleDisconnectSsh: store.handleDisconnectSsh,
      showToast: store.showToast,
      handleRespondPermission: store.handleRespondPermission,
      toggleSkillEnable: store.toggleSkillEnable,
      setActiveTab: store.setActiveTab,
      setAgentSubTab: store.setAgentSubTab,
      refreshSkillsAndStorage: store.refreshSkillsAndStorage,
      refreshMcpServers: store.refreshMcpServers,
      handleFetchModels: store.handleFetchModels,
      saveMcpConfig: store.saveMcpConfig,
      handlePreviewFile: store.handlePreviewFile,
      setShowFilePanel: store.setShowFilePanel,
      openTrajectory: () => {
        document.documentElement.classList.remove('collab-takeover-active')
        setShowTrajectory(true)
        setShowHistoryDropdown(false)
      }
    }),
    [
      store.setInputValue,
      store.handleSendChat,
      store.saveLlmConfig,
      store.setAttachedFiles,
      store.setSelectedKnowledgeBase,
      store.handlePasteFiles,
      store.handleUploadFile,
      store.setHighlightedMessageId,
      store.handleAbortLlm,
      store.handleUpdateExecutionDevice,
      store.handleConnectSsh,
      store.handleDisconnectSsh,
      store.showToast,
      store.handleRespondPermission,
      store.toggleSkillEnable,
      store.setActiveTab,
      store.setAgentSubTab,
      store.refreshSkillsAndStorage,
      store.refreshMcpServers,
      store.handleFetchModels,
      store.saveMcpConfig,
      store.handlePreviewFile,
      store.setShowFilePanel
    ]
  )

  // 侧边栏下方菜单组（控制/代理/日志/设置）默认收起，把空间让给最近会话
  const [menuCollapsed, setMenuCollapsed] = useState(true)
  useEffect(() => {
    if (activeTab !== 'chat') setMenuCollapsed(false)
  }, [activeTab])

  const [isMaximized, setIsMaximized] = useState(false)

  const checkMaximized = async (): Promise<void> => {
    if (window.api?.isAgentWindowMaximized) {
      const max = await window.api.isAgentWindowMaximized()
      setIsMaximized(max)
    }
  }

  useEffect(() => {
    checkMaximized()
    window.addEventListener('resize', checkMaximized)
    return () => window.removeEventListener('resize', checkMaximized)
  }, [])

  const [workspaceTabs, setWorkspaceTabs] = useState<WorkspaceTab[]>(restoreWorkspaceTabs)
  const [sessionToDeleteId, setSessionToDeleteId] = useState<string | null>(null)
  const [workspaceToDeletePath, setWorkspaceToDeletePath] = useState<string | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [showNewSessionDialog, setShowNewSessionDialog] = useState(false)
  const [hiddenTabKeys, setHiddenTabKeys] = useState<string[]>([])
  const [showTabOverflowMenu, setShowTabOverflowMenu] = useState(false)
  const [showTabActionsMenu, setShowTabActionsMenu] = useState(false)
  const tabActionsMenuRef = useRef<HTMLDivElement>(null)
  const [tabContextMenu, setTabContextMenu] = useState<{
    x: number
    y: number
    tabKey: string
  } | null>(null)
  const tabsViewportRef = useRef<HTMLDivElement>(null)
  const tabElementRefs = useRef(new Map<string, HTMLDivElement>())
  const tabOverflowMenuRef = useRef<HTMLDivElement>(null)

  const getWorkspaceTabLabel = (tab: WorkspaceTab): string => {
    if (tab.kind === 'session') {
      return sessionsById.get(tab.sessionId)?.name || '新会话'
    }
    if (tab.pageId === 'agent') {
      return `代理-${AGENT_SUB_TAB_LABELS[agentSubTab] || '技能加入'}`
    }
    if (tab.pageId === 'settings') {
      return `设置-${SETTINGS_SUB_TAB_LABELS[settingsSubTab] || '模型配置'}`
    }
    return FUNCTION_PAGE_LABELS[tab.pageId]
  }

  const renderWorkspaceTabIcon = (tab: WorkspaceTab): React.JSX.Element => {
    if (tab.kind === 'page') {
      switch (tab.pageId) {
        case 'workflow':
          return <Workflow size={13} className="titlebar-tab-icon" aria-hidden="true" />
        case 'knowledge':
          return <Library size={13} className="titlebar-tab-icon" aria-hidden="true" />
        case 'logs':
          return <ScrollText size={13} className="titlebar-tab-icon" aria-hidden="true" />
        case 'skillhub':
          return <Store size={13} className="titlebar-tab-icon" aria-hidden="true" />
        case 'control':
          return <Route size={13} className="titlebar-tab-icon" aria-hidden="true" />
        case 'agents':
        case 'agent':
          return <Bot size={13} className="titlebar-tab-icon" aria-hidden="true" />
        case 'settings':
          return <SettingsGlyph size={13} className="titlebar-tab-icon" aria-hidden="true" />
        default:
          return <MessageSquareText size={13} className="titlebar-tab-icon" aria-hidden="true" />
      }
    }
    const session = sessionsById.get(tab.sessionId)
    if (session?.workspacePath) {
      return <FolderOpen size={13} className="titlebar-tab-icon" aria-hidden="true" />
    }
    return <MessageSquareText size={13} className="titlebar-tab-icon" aria-hidden="true" />
  }

  const workspacePaths = useMemo(
    () =>
      Array.from(
        new Set(sessions.map((session) => session.workspacePath).filter(Boolean) as string[])
      ),
    [sessions]
  )

  const workspaceName = (path: string): string => {
    const segments = path
      .replace(/[\\/]+$/, '')
      .split(/[\\/]/)
      .filter(Boolean)
    return segments[segments.length - 1] || path
  }

  const createSessionFromDialog = async (workspacePath?: string): Promise<void> => {
    setShowNewSessionDialog(false)
    await handleCreateNewSession(workspacePath)
  }

  const chooseWorkspaceForSession = async (): Promise<void> => {
    const path = await window.api.selectDirectory({ title: '选择文件区/项目目录' })
    if (path) await createSessionFromDialog(path)
  }

  const confirmDeleteSession = async (): Promise<void> => {
    if (!sessionToDeleteId || deleteBusy) return
    setDeleteBusy(true)
    try {
      await handleDeleteSession(sessionToDeleteId)
      setSessionToDeleteId(null)
    } finally {
      setDeleteBusy(false)
    }
  }

  const confirmDeleteWorkspace = async (): Promise<void> => {
    if (!workspaceToDeletePath || deleteBusy) return
    const targetPath = workspaceToDeletePath
    const sessionIds = (useAppStoreRaw.getState().sessions as Session[])
      .filter((session) => session.workspacePath === targetPath)
      .map((session) => session.id)
    setDeleteBusy(true)
    try {
      for (const sessionId of sessionIds) {
        await handleDeleteSession(sessionId)
      }
      setWorkspaceToDeletePath(null)
    } finally {
      setDeleteBusy(false)
    }
  }

  const workspaceTabLabelSignature = workspaceTabs
    .map((tab) => `${tab.key}:${getWorkspaceTabLabel(tab)}`)
    .join('\u0000')

  const activeWorkspaceKey =
    activeTab === 'chat' ? `session:${activeSessionId}` : `page:${activeTab}`

  useEffect(() => {
    if (activeTab === 'rpa') setActiveTab('workflow')
  }, [activeTab, setActiveTab])

  useEffect(() => {
    if (activeTab === 'chat' && activeSessionId && sessionsById.has(activeSessionId)) {
      const key = `session:${activeSessionId}`
      setWorkspaceTabs((prev) =>
        prev.some((tab) => tab.key === key)
          ? prev
          : [...prev, { key, kind: 'session', sessionId: activeSessionId }]
      )
    }
  }, [activeSessionId, activeTab, sessionsById])

  useEffect(() => {
    if (isFunctionPage(activeTab)) {
      const key = `page:${activeTab}`
      setWorkspaceTabs((prev) =>
        prev.some((tab) => tab.key === key)
          ? prev
          : [...prev, { key, kind: 'page', pageId: activeTab }]
      )
    }
  }, [activeTab])

  useEffect(() => {
    if (!isSessionsInitialized) return
    const validIds = new Set(sessions.map((s) => s.id))
    setWorkspaceTabs((prev) => {
      const next = prev.filter((tab) => tab.kind === 'page' || validIds.has(tab.sessionId))
      return next.length === prev.length ? prev : next
    })
  }, [isSessionsInitialized, sessions])

  useEffect(() => {
    localStorage.setItem('agentpet_workspace_tabs', JSON.stringify(workspaceTabs))
  }, [workspaceTabs])

  useEffect(() => {
    localStorage.setItem('agentpet_active_tab', activeTab)
  }, [activeTab])

  const activateWorkspaceTab = (tab: WorkspaceTab): void => {
    if (tab.kind === 'session') {
      setActiveSessionId(tab.sessionId)
      setActiveTab('chat')
    } else {
      setActiveTab(tab.pageId)
    }
  }

  const handleCloseOtherTabs = (targetKey?: string): void => {
    const keepKey = targetKey || activeWorkspaceKey
    const targetTab = workspaceTabs.find((tab) => tab.key === keepKey)
    if (!targetTab) return
    setWorkspaceTabs([targetTab])
    activateWorkspaceTab(targetTab)
  }

  const handleCloseAllTabs = async (): Promise<void> => {
    setWorkspaceTabs([])
    await handleCreateNewSession()
  }

  const handleCloseTab = (keyToClose: string, e: React.MouseEvent): void => {
    e.stopPropagation()
    const currentIndex = workspaceTabs.findIndex((tab) => tab.key === keyToClose)
    const closingTab = workspaceTabs[currentIndex]
    if (!closingTab) return

    const isClosingActive = closingTab.key === activeWorkspaceKey
    const nextTabs = workspaceTabs.filter((tab) => tab.key !== keyToClose)
    setWorkspaceTabs(nextTabs)

    if (isClosingActive) {
      const nextTab = nextTabs[Math.min(currentIndex, nextTabs.length - 1)]
      if (nextTab) {
        activateWorkspaceTab(nextTab)
      } else if (sessions.length > 0) {
        setActiveSessionId(sessions[0].id)
        setActiveTab('chat')
      } else {
        void handleCreateNewSession()
      }
    }
  }

  useEffect(() => {
    const viewport = tabsViewportRef.current
    if (!viewport) return undefined

    let frameId = 0
    const updateHiddenTabs = (): void => {
      cancelAnimationFrame(frameId)
      frameId = requestAnimationFrame(() => {
        const viewportRect = viewport.getBoundingClientRect()
        const nextHiddenKeys = workspaceTabs
          .filter((tab) => {
            const element = tabElementRefs.current.get(tab.key)
            if (!element) return false
            const rect = element.getBoundingClientRect()
            return rect.left < viewportRect.left - 1 || rect.right > viewportRect.right + 1
          })
          .map((tab) => tab.key)
        setHiddenTabKeys((prev) =>
          prev.length === nextHiddenKeys.length &&
          prev.every((key, index) => key === nextHiddenKeys[index])
            ? prev
            : nextHiddenKeys
        )
      })
    }

    updateHiddenTabs()
    const resizeObserver = new ResizeObserver(updateHiddenTabs)
    resizeObserver.observe(viewport)
    viewport.addEventListener('scroll', updateHiddenTabs, { passive: true })
    return () => {
      cancelAnimationFrame(frameId)
      resizeObserver.disconnect()
      viewport.removeEventListener('scroll', updateHiddenTabs)
    }
  }, [workspaceTabs, workspaceTabLabelSignature])

  useEffect(() => {
    const viewport = tabsViewportRef.current
    const activeElement = tabElementRefs.current.get(activeWorkspaceKey)
    if (!viewport || !activeElement) return

    const frameId = requestAnimationFrame(() => {
      const viewportRect = viewport.getBoundingClientRect()
      const activeRect = activeElement.getBoundingClientRect()
      if (activeRect.left < viewportRect.left) {
        viewport.scrollLeft -= viewportRect.left - activeRect.left
      } else if (activeRect.right > viewportRect.right) {
        viewport.scrollLeft += activeRect.right - viewportRect.right
      }
    })
    return () => cancelAnimationFrame(frameId)
  }, [activeWorkspaceKey, workspaceTabs])

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent): void => {
      const target = event.target as Node
      if (
        tabOverflowMenuRef.current &&
        !tabOverflowMenuRef.current.contains(target)
      ) {
        setShowTabOverflowMenu(false)
      }
      if (
        tabActionsMenuRef.current &&
        !tabActionsMenuRef.current.contains(target)
      ) {
        setShowTabActionsMenu(false)
      }
      if (tabContextMenu) {
        setTabContextMenu(null)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [tabContextMenu])

  useEffect(() => {
    if (hiddenTabKeys.length === 0) setShowTabOverflowMenu(false)
  }, [hiddenTabKeys])

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent): void => {
      const target = event.target as Node
      if (
        historyDropdownRef.current &&
        !historyDropdownRef.current.contains(target) &&
        historyMenuRef.current &&
        !historyMenuRef.current.contains(target)
      ) {
        setShowHistoryDropdown(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
    }
  }, [])

  const userMessages = activeSessMessages?.filter((m) => m.sender === 'user') || []

  const renderPage = (): React.JSX.Element => {
    let page: React.JSX.Element
    switch (activeTab) {
      case 'chat':
        page = (
          <div className="chat-mode-stack">
            <div
              className={`chat-mode-panel conversation ${showTrajectory ? 'inactive' : 'active'}`}
            >
              <ChatControllerProvider actions={chatActions}>
                <ChatPage restoreScrollPosition={workspaceTabs.some((tab) => tab.kind === 'session' && tab.sessionId === activeSessionId)} />
                <PermissionModeControl />
              </ChatControllerProvider>
            </div>
            {showTrajectory && (
              <div className="chat-mode-panel trajectory active">
                <TrajectoryPage />
              </div>
            )}
          </div>
        )
        break
      case 'control':
        page = <ControlPage store={store} />
        break
      case 'agents':
        page = <SettingsPage store={{ ...store, settingsSubTab: 'agents' }} />
        break
      case 'agent':
        page = <AgentPage store={store} />
        break
      case 'skillhub':
        page = <SkillHubPage />
        break
      case 'knowledge':
        page = <WikiPage />
        break
      case 'logs':
        page = <LogsPage store={store} />
        break
      case 'settings':
        page = <SettingsPage store={store} />
        break
      case 'workflow':
        page = <WorkflowPage store={store} />
        break
      default:
        page = <div>Overview</div>
    }
    return <Suspense fallback={<PageLoadingFallback />}>{page}</Suspense>
  }

  const hiddenTabKeySet = new Set(hiddenTabKeys)
  const hiddenTabs = workspaceTabs.filter((tab) => hiddenTabKeySet.has(tab.key))

  return (
    <div className={`agent-window-container ${theme}`}>
      {/* ── 1. Left Sidebar ── */}
      <div className={`agent-sidebar ${isCollapsed ? 'collapsed' : ''}`}>
        <div>
          {/* 顶部无边框拖拽区 */}
          <div
            style={
              { height: '16px', flexShrink: 0, WebkitAppRegion: 'drag' } as React.CSSProperties & {
                WebkitAppRegion: string
              }
            }
          />
          {/* Brand/Avatar Info */}
          <div className="sidebar-brand">
            <div className="brand-left">
              <div className="brand-avatar">
                <AgentPetMark interactive className="brand-avatar-mark" />
              </div>
              {!isCollapsed && (
                <div className="brand-info">
                  <span className="brand-name"></span>
                  <span className="brand-status" title={currentAvatarName}>
                    <span className="status-dot-pulse"></span>
                    {currentAvatarName}
                  </span>
                </div>
              )}
            </div>
            {!isCollapsed ? (
              <div className="brand-actions" style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <NotificationCenter />
                <button
                  className="brand-collapse-btn"
                  onClick={() => {
                    autoCollapsedByMediaRef.current = false
                    setIsCollapsed(!isCollapsed)
                  }}
                  title="收起边栏"
                >
                  <PanelLeftClose size={16} strokeWidth={2} aria-hidden="true" />
                </button>
              </div>
            ) : (
              <button
                className="brand-collapse-btn"
                onClick={() => {
                  autoCollapsedByMediaRef.current = false
                  setIsCollapsed(!isCollapsed)
                }}
                title="展开边栏"
              >
                <PanelLeftOpen size={16} strokeWidth={2} aria-hidden="true" />
              </button>
            )}
          </div>

          {/* + 新会话 */}
          <div className="new-chat-btn-wrapper">
            <Tooltip content="创建新会话" placement="right">
              <button
                className="new-chat-btn"
                onClick={() => setShowNewSessionDialog(true)}
              >
                <Plus size={17} strokeWidth={2} aria-hidden="true" />
                {!isCollapsed && <span>新会话</span>}
              </button>
            </Tooltip>
          </div>

          {/* 最近会话列表（搜索 / 分组 / 置顶 / 重命名 / 虚拟滚动） */}
          {!isCollapsed && activePermissionRequest && (
            <div className="sidebar-recent-title">
              <Tooltip content="有待审批的终端命令" placement="right">
                <span
                  className="menu-sandbox-badge"
                  onClick={() => setActiveTab('chat')}
                >
                  ●
                </span>
              </Tooltip>
            </div>
          )}
          {!isCollapsed && (
            <RecentSessionList
              sessions={sessions}
              activeSessionId={activeSessionId}
              onSelect={(id) => {
                setActiveSessionId(id)
                setActiveTab('chat')
              }}
              onDelete={setSessionToDeleteId}
              onTogglePin={handleTogglePinSession}
              onRename={handleRenameSession}
              onCreateWorkspaceSession={(path) => {
                void handleCreateNewSession(path)
              }}
              onDeleteWorkspace={setWorkspaceToDeletePath}
            />
          )}

          <div className={`sidebar-menu ${menuCollapsed ? '' : 'open'}`} aria-hidden={isCollapsed ? false : menuCollapsed}>
            {isCollapsed && (
              <Tooltip content="当前对话" placement="right">
                <div
                  className={`menu-item ${activeTab === 'chat' ? 'active' : ''}`}
                  onClick={() => setActiveTab('chat')}
                >
                  <div className="menu-item-left">
                    <MessageSquareText size={18} strokeWidth={2} aria-hidden="true" />
                    <span>对话</span>
                  </div>
                </div>
              </Tooltip>
            )}
            <div className="sidebar-menu-group-label" aria-hidden="true">智能体与扩展</div>
            <Tooltip content="代理" placement="right" disabled={!isCollapsed}>
              <div
                className={`menu-item ${activeTab === 'agent' ? 'active' : ''}`}
                onClick={() => { setActiveTab('agent'); if (!isCollapsed) setMenuCollapsed(true) }}
              >
                <div className="menu-item-left">
                  <SkillsIcon />
                  <span>代理</span>
                </div>
                <ChevronRight
                  className="menu-item-arrow"
                  size={14}
                  strokeWidth={2}
                  aria-hidden="true"
                />
              </div>
            </Tooltip>
            <Tooltip content="技能市场" placement="right" disabled={!isCollapsed}>
              <div
                className={`menu-item ${activeTab === 'skillhub' ? 'active' : ''}`}
                onClick={() => { setActiveTab('skillhub'); if (!isCollapsed) setMenuCollapsed(true) }}
              >
                <div className="menu-item-left">
                  <Store size={18} strokeWidth={2} aria-hidden="true" />
                  <span>技能市场</span>
                </div>
                <ChevronRight
                  className="menu-item-arrow"
                  size={14}
                  strokeWidth={2}
                  aria-hidden="true"
                />
              </div>
            </Tooltip>
            <Tooltip content="工作流" placement="right" disabled={!isCollapsed}>
              <div
                className={`menu-item ${activeTab === 'workflow' ? 'active' : ''}`}
                onClick={() => { setActiveTab('workflow'); if (!isCollapsed) setMenuCollapsed(true) }}
              >
                <div className="menu-item-left">
                  <Workflow size={18} strokeWidth={2} aria-hidden="true" />
                  <span>工作流</span>
                </div>
                <ChevronRight
                  className="menu-item-arrow"
                  size={14}
                  strokeWidth={2}
                  aria-hidden="true"
                />
              </div>
            </Tooltip>
            <div className="sidebar-menu-group-label" aria-hidden="true">知识与频道</div>
            <Tooltip content="Wiki" placement="right" disabled={!isCollapsed}>
              <div
                className={`menu-item ${activeTab === 'knowledge' ? 'active' : ''}`}
                onClick={() => { setActiveTab('knowledge'); if (!isCollapsed) setMenuCollapsed(true) }}
              >
                <div className="menu-item-left">
                  <Library size={18} strokeWidth={2} aria-hidden="true" />
                  <span>Wiki</span>
                </div>
                <ChevronRight
                  className="menu-item-arrow"
                  size={14}
                  strokeWidth={2}
                  aria-hidden="true"
                />
              </div>
            </Tooltip>
            <Tooltip content="订阅频道" placement="right" disabled={!isCollapsed}>
              <div
                className={`menu-item ${activeTab === 'control' ? 'active' : ''}`}
                onClick={() => { setActiveTab('control'); if (!isCollapsed) setMenuCollapsed(true) }}
              >
                <div className="menu-item-left">
                  <OverviewIcon />
                  <span>订阅频道</span>
                </div>
                <ChevronRight
                  className="menu-item-arrow"
                  size={14}
                  strokeWidth={2}
                  aria-hidden="true"
                />
              </div>
            </Tooltip>
            <div className="sidebar-menu-group-label" aria-hidden="true">观测与系统</div>
            <Tooltip content="日志" placement="right" disabled={!isCollapsed}>
              <div
                className={`menu-item ${activeTab === 'logs' ? 'active' : ''}`}
                onClick={() => { setActiveTab('logs'); if (!isCollapsed) setMenuCollapsed(true) }}
              >
                <div className="menu-item-left">
                  <ScrollText size={18} strokeWidth={2} aria-hidden="true" />
                  <span>日志</span>
                </div>
                <ChevronRight
                  className="menu-item-arrow"
                  size={14}
                  strokeWidth={2}
                  aria-hidden="true"
                />
              </div>
            </Tooltip>
            <Tooltip content="设置" placement="right" disabled={!isCollapsed}>
              <div
                className={`menu-item ${activeTab === 'settings' ? 'active' : ''}`}
                onClick={() => { setActiveTab('settings'); if (!isCollapsed) setMenuCollapsed(true) }}
              >
                <div className="menu-item-left">
                  <SettingsIcon />
                  <span>设置</span>
                </div>
                <ChevronRight
                  className="menu-item-arrow"
                  size={14}
                  strokeWidth={2}
                  aria-hidden="true"
                />
              </div>
            </Tooltip>
          </div>
        </div>

        {/* Sidebar Footer */}
        <div className="sidebar-footer">
          <Tooltip content={theme === 'dark' ? '切换为浅色主题' : '切换为深色主题'} placement="right">
            <button className="theme-toggle-icon-btn" onClick={handleThemeToggle}>
              {theme === 'dark' ? (
                <Sun size={18} strokeWidth={2} aria-hidden="true" />
              ) : (
                <Moon size={18} strokeWidth={2} aria-hidden="true" />
              )}
            </button>
          </Tooltip>
          {!isCollapsed && (
            <Tooltip content={menuCollapsed ? '打开菜单' : '关闭菜单'} placement="right">
              <button
                className={`sidebar-menu-icon-btn ${menuCollapsed ? '' : 'active'}`}
                onClick={() => setMenuCollapsed((collapsed) => !collapsed)}
                aria-label={menuCollapsed ? '打开菜单' : '关闭菜单'}
                aria-expanded={!menuCollapsed}
              >
                {menuCollapsed ? (
                  <Menu size={18} strokeWidth={1.8} aria-hidden="true" />
                ) : (
                  <X size={18} strokeWidth={1.8} aria-hidden="true" />
                )}
              </button>
            </Tooltip>
          )}
        </div>
      </div>

      {/* ── 2. Right Content Area ── */}
      <div className="agent-content-area">
        {/* ── 自定义标题栏 (Custom Titlebar) ── */}
        <div className="window-titlebar">
          <div className="titlebar-tabs-shell">
            <div
              ref={tabsViewportRef}
              className="titlebar-tabs"
              onDoubleClick={() => setShowNewSessionDialog(true)}
            >
              {workspaceTabs.map((tab) => {
                const session = tab.kind === 'session' ? sessionsById.get(tab.sessionId) : undefined
                if (tab.kind === 'session' && !session) return null
                const isActive = tab.key === activeWorkspaceKey
                const isThinking = tab.kind === 'session' && checkIsThinking(session)
                const label = getWorkspaceTabLabel(tab)
                return (
                  <div
                    key={tab.key}
                    ref={(element) => {
                      if (element) tabElementRefs.current.set(tab.key, element)
                      else tabElementRefs.current.delete(tab.key)
                    }}
                    className={`titlebar-tab ${tab.kind === 'page' ? 'function-tab' : ''} ${isActive ? 'active' : ''} ${isThinking ? 'thinking' : ''}`}
                    onClick={() => activateWorkspaceTab(tab)}
                    onContextMenu={(e) => {
                      e.preventDefault()
                      e.stopPropagation()
                      setTabContextMenu({
                        x: e.clientX,
                        y: e.clientY,
                        tabKey: tab.key
                      })
                    }}
                  >
                    {isThinking ? (
                      <span className="tab-status-dot-pulse" aria-hidden="true" />
                    ) : (
                      renderWorkspaceTabIcon(tab)
                    )}
                    <span className="titlebar-tab-name">
                      {label}
                    </span>
                    <Tooltip content="关闭标签页" placement="bottom">
                      <span
                        className="titlebar-tab-close"
                        onClick={(e) => handleCloseTab(tab.key, e)}
                      >
                        <X size={12} strokeWidth={2} aria-hidden="true" />
                      </span>
                    </Tooltip>
                  </div>
                )
              })}

              <Tooltip content="新建会话" placement="bottom">
                <button
                  className="titlebar-new-tab-btn"
                  onClick={() => setShowNewSessionDialog(true)}
                >
                  <Plus size={15} strokeWidth={2} aria-hidden="true" />
                </button>
              </Tooltip>
            </div>

            {/* 标签栏操作菜单按钮：关闭其他页签 / 关闭全部页签 */}
            <div className="titlebar-tab-actions" ref={tabActionsMenuRef}>
              <Tooltip content="页签选项" placement="bottom">
                <button
                  className={`titlebar-tab-actions-btn ${showTabActionsMenu ? 'active' : ''}`}
                  onClick={(e) => {
                    e.stopPropagation()
                    setShowTabActionsMenu((prev) => !prev)
                  }}
                  aria-label="页签选项"
                  aria-expanded={showTabActionsMenu}
                >
                  <ChevronDown size={14} strokeWidth={2} aria-hidden="true" />
                </button>
              </Tooltip>
              {showTabActionsMenu && (
                <div className="titlebar-tab-actions-menu">
                  <div
                    className={`titlebar-tab-actions-item ${workspaceTabs.length <= 1 ? 'disabled' : ''}`}
                    onClick={() => {
                      if (workspaceTabs.length > 1) {
                        handleCloseOtherTabs()
                        setShowTabActionsMenu(false)
                      }
                    }}
                  >
                    <PanelTopClose size={13} strokeWidth={1.8} aria-hidden="true" />
                    <span>关闭其他页签</span>
                  </div>
                  <div
                    className="titlebar-tab-actions-item danger"
                    onClick={() => {
                      void handleCloseAllTabs()
                      setShowTabActionsMenu(false)
                    }}
                  >
                    <CircleX size={13} strokeWidth={1.8} aria-hidden="true" />
                    <span>关闭全部页签</span>
                  </div>
                </div>
              )}
            </div>
            {hiddenTabs.length > 0 && (
              <div className="titlebar-tab-overflow" ref={tabOverflowMenuRef}>
                <Tooltip content={`还有 ${hiddenTabs.length} 个标签`} placement="bottom">
                  <button
                    className={`titlebar-tab-overflow-btn ${showTabOverflowMenu ? 'active' : ''}`}
                    onClick={() => setShowTabOverflowMenu((prev) => !prev)}
                    aria-label="显示更多标签"
                    aria-expanded={showTabOverflowMenu}
                  >
                    <MoreHorizontal size={16} strokeWidth={2} aria-hidden="true" />
                  </button>
                </Tooltip>
                {showTabOverflowMenu && (
                  <div className="titlebar-tab-overflow-menu">
                    {hiddenTabs.map((tab) => (
                      <div
                        key={tab.key}
                        className={`titlebar-tab-overflow-item ${tab.key === activeWorkspaceKey ? 'active' : ''}`}
                        onClick={() => {
                          activateWorkspaceTab(tab)
                          setShowTabOverflowMenu(false)
                        }}
                      >
                        <span className="titlebar-tab-overflow-icon">{renderWorkspaceTabIcon(tab)}</span>
                        <span>{getWorkspaceTabLabel(tab)}</span>
                        <Tooltip content="关闭标签页" placement="left">
                          <span
                            className="titlebar-tab-overflow-close"
                            onClick={(event) => {
                              handleCloseTab(tab.key, event)
                              setShowTabOverflowMenu(false)
                            }}
                          >
                            <X size={12} strokeWidth={2} aria-hidden="true" />
                          </span>
                        </Tooltip>
                      </div>
                    ))}
                    <div className="titlebar-tab-overflow-divider" />
                    <div
                      className={`titlebar-tab-overflow-item ${workspaceTabs.length <= 1 ? 'disabled' : ''}`}
                      onClick={() => {
                        if (workspaceTabs.length > 1) {
                          handleCloseOtherTabs()
                          setShowTabOverflowMenu(false)
                        }
                      }}
                    >
                      <span className="titlebar-tab-overflow-icon">
                        <PanelTopClose size={13} strokeWidth={1.8} aria-hidden="true" />
                      </span>
                      <span>关闭其他页签</span>
                    </div>
                    <div
                      className="titlebar-tab-overflow-item danger"
                      onClick={() => {
                        void handleCloseAllTabs()
                        setShowTabOverflowMenu(false)
                      }}
                    >
                      <span className="titlebar-tab-overflow-icon">
                        <CircleX size={13} strokeWidth={1.8} aria-hidden="true" />
                      </span>
                      <span>关闭全部页签</span>
                    </div>
                  </div>
                )}
              </div>
            )}
            <div className="titlebar-drag-region" aria-hidden="true" />
          </div>

          {/* 窗口控制按钮 */}
          <div className="titlebar-controls">
            <div className="titlebar-controls-divider" style={{ width: '1px', height: '14px', background: 'var(--border-color)', opacity: 0.6, marginRight: '4px', alignSelf: 'center' }} />
            <Tooltip content="最小化" placement="bottom">
              <button
                className="titlebar-control-btn"
                onClick={() => window.api?.minimizeAgentWindow()}
              >
                <Minus size={12} strokeWidth={1.8} aria-hidden="true" />
              </button>
            </Tooltip>
            <Tooltip content={isMaximized ? '向下还原' : '最大化'} placement="bottom">
              <button
                className="titlebar-control-btn"
                onClick={() => {
                  window.api?.maximizeAgentWindow()
                  setTimeout(checkMaximized, 100)
                }}
              >
                {isMaximized ? (
                  <Copy size={11} strokeWidth={1.6} aria-hidden="true" />
                ) : (
                  <Square size={10} strokeWidth={1.6} aria-hidden="true" />
                )}
              </button>
            </Tooltip>
            <Tooltip content="关闭" placement="bottom">
              <button
                className="titlebar-control-btn close"
                onClick={() => window.api?.closeAgentWindow()}
              >
                <X size={12} strokeWidth={1.6} aria-hidden="true" />
              </button>
            </Tooltip>
          </div>
        </div>

        {activeTab !== 'workflow' && activeTab !== 'agent' && activeTab !== 'settings' && activeTab !== 'agents' && activeTab !== 'logs' && (
          <div
            className="content-header"
            style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}
          >
            <div>
              <div className="content-title">
                {activeTab === 'chat' &&
                  getChatHeaderTitle(sessions.find((s) => s.id === activeSessionId))}
                {activeTab === 'control' && '订阅频道'}
                {activeTab === 'agent' && 'Agent 智能体核心系统'}
                {activeTab === 'skillhub' && '腾讯 SkillHub 技能市场'}
                {activeTab === 'logs' && 'Token 消耗与模型日志统计'}
                {activeTab === 'settings' && '系统设置'}
              </div>
              {activeTab === 'chat' && activeSession.workspacePath && (
                <Tooltip title="当前工作区路径" description={activeSession.workspacePath} placement="bottom">
                  <div
                    className="content-subtitle active-workspace-path"
                  >
                    <FolderOpen size={12} strokeWidth={1.8} aria-hidden="true" />
                    <span>{activeSession.workspacePath}</span>
                  </div>
                </Tooltip>
              )}
              {activeTab !== 'chat' && (
                <div className="content-subtitle">
                  {activeTab === 'control' && '配置和管理您的订阅渠道'}
                  {activeTab === 'agent' &&
                    `当前扩展技能数: ${skillsList.length} | 上下文轮数: ${contextRounds}`}
                  {activeTab === 'skillhub' && '浏览第三方技能；安装仍由 AgentPet 进行权限确认'}
                  {activeTab === 'logs' && '实时监测大语言模型调用频率及 Token 开销走势'}
                  {activeTab === 'settings' && '大模型与虚拟体模拟配置项'}
                </div>
              )}
            </div>

            {/* 右侧工具栏 */}
            {activeTab === 'chat' && (
              <div style={{ position: 'relative' }} ref={historyDropdownRef}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                  <Tooltip content={showFilePanel ? '关闭文件预览区域' : '打开文件预览区域'} placement="bottom">
                    <button
                      className={`history-btn ${showFilePanel ? 'active' : ''}`}
                      onClick={() => {
                        if (!showFilePanel) void loadGeneratedFiles()
                        setShowFilePanel(!showFilePanel)
                        if (showFilePanel) {
                          setPreviewFile(null)
                          setOpenTabs([])
                        }
                      }}
                      aria-label={showFilePanel ? '关闭文件预览区域' : '打开文件预览区域'}
                    >
                      {showFilePanel ? (
                        <PanelRightClose size={18} strokeWidth={2} aria-hidden="true" />
                      ) : (
                        <PanelRightOpen size={18} strokeWidth={2} aria-hidden="true" />
                      )}
                      {visibleFileCount > 0 && <span>{visibleFileCount}</span>}
                    </button>
                  </Tooltip>
                  <Tooltip content="查看历史提问" placement="bottom">
                    <button
                      className="history-btn"
                      onClick={() => {
                        const rect = historyDropdownRef.current?.getBoundingClientRect()
                        if (rect) {
                          setHistoryMenuPosition({
                            top: rect.bottom + 8,
                            right: Math.max(12, window.innerWidth - rect.right)
                          })
                        }
                        setShowHistoryDropdown((current) => !current)
                      }}
                    >
                      <List size={18} strokeWidth={2} aria-hidden="true" />
                    </button>
                  </Tooltip>
                  <Tooltip content={showTrajectory ? '返回会话' : '查看当前会话执行轨迹'} placement="bottom">
                    <button
                      className={`history-btn trajectory-toggle-btn ${showTrajectory ? 'active' : ''}`}
                      onClick={() => {
                        document.documentElement.classList.remove('collab-takeover-active')
                        setShowTrajectory((current) => !current)
                        setShowHistoryDropdown(false)
                      }}
                      aria-pressed={showTrajectory}
                    >
                      <Route size={16} strokeWidth={2} aria-hidden="true" />
                      <span>{showTrajectory ? '会话' : '轨迹'}</span>
                    </button>
                  </Tooltip>
                </div>

                {showHistoryDropdown &&
                  createPortal(
                    <div
                      ref={historyMenuRef}
                      className="history-dropdown history-dropdown-portal"
                      style={{ top: historyMenuPosition.top, right: historyMenuPosition.right }}
                      onMouseDown={(event) => event.stopPropagation()}
                    >
                      <div className="history-dropdown-header">
                        历史提问 ({userMessages.length})
                      </div>
                      <div className="history-dropdown-list">
                        {userMessages.length > 0 ? (
                          userMessages.map((msg) => (
                            <div
                              key={msg.id}
                              className="history-item"
                              onClick={() => {
                                setShowTrajectory(false)
                                setHighlightedMessageId(msg.id)
                                setShowHistoryDropdown(false)
                              }}
                              title={normalizeSearchCitations(msg.text, 'plain')}
                            >
                              {normalizeSearchCitations(msg.text, 'plain')}
                            </div>
                          ))
                        ) : (
                          <div className="history-empty">暂无提问记录</div>
                        )}
                      </div>
                    </div>,
                    document.querySelector<HTMLElement>('.agent-window-container') || document.body
                  )}
              </div>
            )}
          </div>
        )}
        <div style={{ display: 'flex', flex: 1, minHeight: 0, overflow: 'hidden' }}>
          <div
            className={`content-body tab-${activeTab} ${activeTab === 'chat' ? 'chat-view-host' : ''}`}
            style={{ flex: 1, minWidth: 0 }}
          >
            {renderPage()}
          </div>

          {/* 右侧文件面板 */}
          {showFilePanel && activeTab === 'chat' && (
            <Suspense fallback={<PageLoadingFallback />}>
              <FilePreviewPanel store={store} />
            </Suspense>
          )}
        </div>
      </div>

      {showNewSessionDialog && (
        <div
          className="mcp-modal-overlay new-session-overlay"
          onMouseDown={() => setShowNewSessionDialog(false)}
        >
          <div
            className="new-session-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="new-session-title"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className="new-session-dialog-header">
              <div>
                <div id="new-session-title" className="new-session-dialog-title">
                  新建会话
                </div>
                <div className="new-session-dialog-subtitle">
                  直接聊天，或让会话持续绑定一个项目文件夹。
                </div>
              </div>
              <Tooltip content="关闭" placement="bottom">
                <button
                  className="new-session-dialog-close"
                  onClick={() => setShowNewSessionDialog(false)}
                >
                  <X size={17} strokeWidth={2} aria-hidden="true" />
                </button>
              </Tooltip>
            </div>

            <div className="new-session-primary-actions">
              <button
                className="new-session-choice"
                onClick={() => {
                  void createSessionFromDialog()
                }}
              >
                <span className="new-session-choice-icon chat">
                  <MessageSquareText size={19} strokeWidth={1.8} aria-hidden="true" />
                </span>
                <span className="new-session-choice-copy">
                  <strong>普通聊天</strong>
                  <small>不绑定文件夹，保持当前聊天方式</small>
                </span>
                <ChevronRight size={15} strokeWidth={2} aria-hidden="true" />
              </button>
              <button
                className="new-session-choice"
                onClick={() => {
                  void chooseWorkspaceForSession()
                }}
              >
                <span className="new-session-choice-icon workspace">
                  <FolderOpen size={19} strokeWidth={1.8} aria-hidden="true" />
                </span>
                <span className="new-session-choice-copy">
                  <strong>选择文件区</strong>
                  <small>选择项目目录，工具将以它作为工作区</small>
                </span>
                <ChevronRight size={15} strokeWidth={2} aria-hidden="true" />
              </button>
            </div>

            {workspacePaths.length > 0 && (
              <div className="new-session-recent-workspaces">
                <div className="new-session-section-label">最近文件区</div>
                <div className="new-session-workspace-list">
                  {workspacePaths.map((path) => (
                    <Tooltip key={path} title={workspaceName(path)} description={path} placement="right">
                      <button
                        className="new-session-workspace-row"
                        onClick={() => {
                          void createSessionFromDialog(path)
                        }}
                      >
                        <FolderOpen size={14} strokeWidth={1.8} aria-hidden="true" />
                        <span className="new-session-workspace-copy">
                          <strong>{workspaceName(path)}</strong>
                          <small>{path}</small>
                        </span>
                        <Plus size={13} strokeWidth={2} aria-hidden="true" />
                      </button>
                    </Tooltip>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(sessionToDeleteId)}
        busy={deleteBusy}
        tone="danger"
        title="删除此会话？"
        description="该会话及其消息记录将被永久删除。"
        confirmLabel="删除会话"
        onCancel={() => setSessionToDeleteId(null)}
        onConfirm={() => { void confirmDeleteSession() }}
      />

      <ConfirmDialog
        open={Boolean(workspaceToDeletePath)}
        busy={deleteBusy}
        tone="danger"
        title={`删除项目“${workspaceToDeletePath ? workspaceName(workspaceToDeletePath) : ''}”？`}
        description={`该项目下的 ${sessions.filter((session) => session.workspacePath === workspaceToDeletePath).length} 个会话及其消息记录将被永久删除。`}
        note="磁盘上的项目文件夹和代码文件不会被删除。"
        confirmLabel="删除项目"
        onCancel={() => setWorkspaceToDeletePath(null)}
        onConfirm={() => { void confirmDeleteWorkspace() }}
      />

      {/* API Key 引导配置弹窗 */}
      {showApiKeyModal && (
        <div
          className="mcp-modal-overlay"
          style={{
            backdropFilter: 'blur(10px)',
            backgroundColor: 'rgba(0, 0, 0, 0.45)',
            zIndex: 99999
          }}
        >
          <style>{`
            @keyframes modalSlideIn {
              from {
                opacity: 0;
                transform: scale(0.95) translateY(10px);
              }
              to {
                opacity: 1;
                transform: scale(1) translateY(0);
              }
            }
          `}</style>
          <div
            className="mcp-modal-card"
            style={{
              maxWidth: '420px',
              width: '90%',
              background: 'var(--bg-card, rgba(255, 255, 255, 0.85))',
              backdropFilter: 'blur(20px)',
              WebkitBackdropFilter: 'blur(20px)',
              border: '1px solid var(--border-color, rgba(255, 255, 255, 0.25))',
              boxShadow:
                '0 20px 50px rgba(0, 0, 0, 0.15), inset 0 1px 1px rgba(255, 255, 255, 0.2)',
              borderRadius: '16px',
              animation: 'modalSlideIn 0.3s cubic-bezier(0.34, 1.56, 0.64, 1)'
            }}
          >
            <div
              className="mcp-modal-header"
              style={{
                padding: '18px 24px',
                borderBottom: '1px solid var(--border-color, rgba(128,128,128,0.15))',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between'
              }}
            >
              <div
                className="mcp-modal-title"
                style={{
                  fontSize: '16px',
                  fontWeight: 'bold',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  color: 'var(--text-primary)'
                }}
              >
                <KeyRound size={18} strokeWidth={2} aria-hidden="true" />
                <span>缺少大模型配置</span>
              </div>
              <button
                className="mcp-modal-close-btn"
                style={{
                  fontSize: '20px',
                  background: 'transparent',
                  border: 'none',
                  color: 'var(--text-muted)',
                  cursor: 'pointer'
                }}
                onClick={() => setShowApiKeyModal(false)}
              >
                <X size={18} strokeWidth={2} aria-hidden="true" />
              </button>
            </div>
            <div
              className="mcp-modal-body"
              style={{
                padding: '24px',
                fontSize: '13.5px',
                color: 'var(--text-secondary, #4b5563)',
                lineHeight: '1.6'
              }}
            >
              <p style={{ margin: 0, fontWeight: 500, color: 'var(--text-primary)' }}>
                为了体验桌宠 {currentAvatarName} 的全部智能交互功能，建议您先配置大模型 API 密钥。
              </p>
              <p
                style={{
                  margin: '10px 0 0 0',
                  fontSize: '12.5px',
                  color: 'var(--text-muted, #6b7280)'
                }}
              >
                未配置 Key 状态下将无法开启 AI 聊天、代码编写、定时运行、系统操作等核心功能。
              </p>
            </div>
            <div
              className="mcp-modal-footer"
              style={{
                padding: '16px 24px 20px',
                display: 'flex',
                justifyContent: 'flex-end',
                gap: '12px',
                borderTop: 'none',
                background: 'transparent'
              }}
            >
              <button
                onClick={() => setShowApiKeyModal(false)}
                style={{
                  padding: '8px 18px',
                  borderRadius: '8px',
                  border: '1px solid var(--border-color, rgba(128, 128, 128, 0.2))',
                  background: 'transparent',
                  color: 'var(--text-primary, #374151)',
                  cursor: 'pointer',
                  fontSize: '12.5px',
                  fontWeight: 500,
                  transition: 'all 0.2s'
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.background = 'var(--bg-hover, rgba(128, 128, 128, 0.08))'
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.background = 'transparent'
                }}
              >
                暂不配置
              </button>
              <button
                onClick={() => {
                  setShowApiKeyModal(false)
                  setActiveTab('settings')
                  setSettingsSubTab('keys')
                }}
                style={{
                  padding: '8px 20px',
                  borderRadius: '8px',
                  border: 'none',
                  background: 'linear-gradient(135deg, #4f8cff 0%, #3b82f6 100%)',
                  color: '#ffffff',
                  cursor: 'pointer',
                  fontSize: '12.5px',
                  fontWeight: 'bold',
                  boxShadow: '0 4px 12px rgba(79, 140, 255, 0.3)',
                  transition: 'all 0.2s'
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.filter = 'brightness(1.08)'
                  e.currentTarget.style.boxShadow = '0 6px 16px rgba(79, 140, 255, 0.4)'
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.filter = 'none'
                  e.currentTarget.style.boxShadow = '0 4px 12px rgba(79, 140, 255, 0.3)'
                }}
              >
                前往配置 API Key
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Global Toast */}
      {activePermissionRequest?.permissionKind === 'scheduled-task' &&
        createPortal(
          <div
            className="scheduled-permission-overlay"
            role="presentation"
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                store.handleRespondPermission(false)
                return
              }
              if (event.key !== 'Tab') return
              const focusable = Array.from(
                event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled), textarea:not(:disabled)')
              )
              if (focusable.length === 0) return
              const first = focusable[0]
              const last = focusable[focusable.length - 1]
              if (event.shiftKey && document.activeElement === first) {
                event.preventDefault()
                last.focus()
              } else if (!event.shiftKey && document.activeElement === last) {
                event.preventDefault()
                first.focus()
              }
            }}
          >
            <div className="scheduled-permission-dialog" role="alertdialog" aria-modal="true" aria-label="授权定时任务">
              <PermissionApprovalCard
                request={activePermissionRequest}
                onRespond={store.handleRespondPermission}
              />
            </div>
          </div>,
          document.body
        )}

      {toast && (
        <div
          className={`global-toast-notification ${toast.type} ${activePermissionRequest ? 'has-approval' : ''}`}
          role="button"
          tabIndex={0}
          title="点击回到 AgentPet"
          onClick={() => window.api?.openAgentWindow?.()}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault()
              window.api?.openAgentWindow?.()
            }
          }}
        >
          <span className="toast-icon">
            {toast.type === 'success' && (
              <CheckCircle2 size={13} strokeWidth={2.2} aria-hidden="true" />
            )}
            {toast.type === 'error' && <CircleX size={13} strokeWidth={2.2} aria-hidden="true" />}
            {toast.type === 'info' && <Lightbulb size={13} strokeWidth={2.2} aria-hidden="true" />}
          </span>
          <span className="toast-message">{toast.message}</span>
        </div>
      )}

      {/* 全局初始化过渡页面 */}
      {showSplash && (
        <div className={`splash-container ${splashFadeOut ? 'fade-out' : ''}`}>
          <div role="status" aria-label="AgentPet 正在启动">
            <AgentPetMark active drawOnce className="splash-mark" />
          </div>
        </div>
      )}

      {/* 全局任务执行详情弹窗 */}
      <CronLogDetailModal currentAvatarName={store.currentAvatarName} handlePreviewFile={store.handlePreviewFile} />

      {/* 标签页右键菜单 */}
      {tabContextMenu &&
        createPortal(
          <div
            className="titlebar-tab-context-menu"
            style={{ top: tabContextMenu.y, left: tabContextMenu.x }}
            onMouseDown={(e) => e.stopPropagation()}
          >
            <div
              className="titlebar-tab-context-item"
              onClick={(e) => {
                handleCloseTab(tabContextMenu.tabKey, e)
                setTabContextMenu(null)
              }}
            >
              <X size={13} strokeWidth={1.8} aria-hidden="true" />
              <span>关闭当前页签</span>
            </div>
            <div
              className={`titlebar-tab-context-item ${workspaceTabs.length <= 1 ? 'disabled' : ''}`}
              onClick={() => {
                if (workspaceTabs.length > 1) {
                  handleCloseOtherTabs(tabContextMenu.tabKey)
                  setTabContextMenu(null)
                }
              }}
            >
              <PanelTopClose size={13} strokeWidth={1.8} aria-hidden="true" />
              <span>关闭其他页签</span>
            </div>
            <div className="titlebar-tab-context-divider" />
            <div
              className="titlebar-tab-context-item danger"
              onClick={() => {
                void handleCloseAllTabs()
                setTabContextMenu(null)
              }}
            >
              <CircleX size={13} strokeWidth={1.8} aria-hidden="true" />
              <span>关闭全部页签</span>
            </div>
          </div>,
          document.querySelector<HTMLElement>('.agent-window-container') || document.body
        )}
    </div>
  )
}
