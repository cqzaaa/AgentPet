import React, { useEffect, useMemo, useRef, useState } from 'react'
import { type AppStore, useAppStoreRaw } from '../hooks/useAppStore'
import {
  Activity,
  ArrowUpRight,
  BarChart3,
  Calendar,
  Flame,
  Gauge,
  MessageSquare,
  RotateCcw,
  Trash2,
  TrendingUp,
  X
} from 'lucide-react'
import './LogsPage.css'

interface LogsPageProps {
  store: AppStore
}

/** 清理提问文本中的附带文件路径尾注，保留干净的用户原始提问 */
function cleanUserQuestionText(rawText: unknown): string {
  if (typeof rawText !== 'string') return ''
  const withoutAttachmentBlock = rawText.split(/\n*---\s*\[附带文件:/)[0] || rawText
  return withoutAttachmentBlock.replace(/\s+/g, ' ').trim()
}

export function LogsPage({ store }: LogsPageProps): React.JSX.Element {
  const {
    tokenLogs,
    handleClearTokenLogs,
    showToast,
    setActiveTab,
    setActiveSessionId,
    setHighlightedMessageId
  } = store
  const sessions = useAppStoreRaw((state) => state.sessions)

  // 1. 时间范围筛选：'24h' | '7d' | 'all'，默认 '7d'
  const [timeRange, setTimeRange] = useState<'24h' | '7d' | 'all'>('7d')
  // 2. 跨图表模型联动筛选
  const [selectedModelFilter, setSelectedModelFilter] = useState<string>('all')
  // 3. 走势图模式：'area' (平滑面积曲线) | 'bar' (堆叠柱状图)
  const [chartMode, setChartMode] = useState<'area' | 'bar'>('area')
  // 4. 走势图、环形图与活跃度热力图交互状态
  const [hoveredPointIdx, setHoveredPointIdx] = useState<number | null>(null)
  const [hoveredModelName, setHoveredModelName] = useState<string | null>(null)
  const [activityWeeks, setActivityWeeks] = useState<13 | 26>(26)
  const [hoveredDayKey, setHoveredDayKey] = useState<string | null>(null)
  // 5. 走势图画布自适应实际容器尺寸，避免固定比例拉伸留下大块空白
  const trendStageRef = useRef<HTMLDivElement | null>(null)
  const [trendBoxSize, setTrendBoxSize] = useState<{ width: number; height: number }>({
    width: 640,
    height: 224
  })

  const hasTotalData = tokenLogs.length > 0

  // 会话与提问内容快速解析索引（用于走势图采样点检视与 Top 会话卡片）
  const sessionLookup = useMemo(() => {
    const nameMap = new Map<string, string>()
    const questionByReplyId = new Map<string, { question: string; targetMsgId: number }>()
    const userMsgsBySession = new Map<
      string,
      Array<{ id: number; text: string; timestamp: number }>
    >()

    sessions.forEach((sess) => {
      nameMap.set(sess.id, sess.name || '未命名会话')
      const msgs = Array.isArray(sess.messages) ? sess.messages : []
      let lastUserMsg: { id: number; text: string } | null = null
      const userList: Array<{ id: number; text: string; timestamp: number }> = []

      for (const msg of msgs) {
        const msgId = Number(msg?.id)
        if (msg?.sender === 'user') {
          const cleaned = cleanUserQuestionText(msg?.text)
          if (cleaned) {
            lastUserMsg = { id: Number.isFinite(msgId) ? msgId : 0, text: cleaned }
            if (Number.isFinite(msgId)) {
              userList.push({ id: msgId, text: cleaned, timestamp: msgId })
              questionByReplyId.set(`${sess.id}:${msgId}`, {
                question: cleaned,
                targetMsgId: msgId
              })
            }
          }
        } else if (msg?.sender === 'agent' && Number.isFinite(msgId) && lastUserMsg) {
          questionByReplyId.set(`${sess.id}:${msgId}`, {
            question: lastUserMsg.text,
            targetMsgId: msgId
          })
        }
      }

      userMsgsBySession.set(sess.id, userList)
    })

    const resolveLogContext = (log: {
      sessionId?: string
      messageId?: number
      timestamp: number
    }): { sessionName: string; questionText: string; locateMessageId?: number } => {
      if (!log.sessionId) {
        return { sessionName: '未关联会话', questionText: '' }
      }
      const sessionName = nameMap.get(log.sessionId) || '已归档会话'

      if (log.messageId !== undefined) {
        const exact = questionByReplyId.get(`${log.sessionId}:${log.messageId}`)
        if (exact) {
          return {
            sessionName,
            questionText: exact.question,
            locateMessageId: log.messageId
          }
        }
      }

      const userList = userMsgsBySession.get(log.sessionId)
      if (userList && userList.length > 0) {
        let best = userList[userList.length - 1]
        for (let i = userList.length - 1; i >= 0; i--) {
          if (userList[i].timestamp <= log.timestamp + 5000) {
            best = userList[i]
            break
          }
        }
        return {
          sessionName,
          questionText: best.text,
          locateMessageId: log.messageId || best.id
        }
      }

      return {
        sessionName,
        questionText: sessionName !== '已归档会话' && sessionName !== '未命名会话' ? sessionName : '',
        locateMessageId: log.messageId
      }
    }

    return { nameMap, resolveLogContext }
  }, [sessions])

  // 按时间窗口过滤的基础日志
  const timeWindowLogs = useMemo(() => {
    const now = Date.now()
    return tokenLogs.filter((log) => {
      if (timeRange === '24h') {
        return now - log.timestamp <= 24 * 3600 * 1000
      }
      if (timeRange === '7d') {
        return now - log.timestamp <= 7 * 24 * 3600 * 1000
      }
      return true
    })
  }, [tokenLogs, timeRange])

  // 叠加模型筛选后的活跃日志（驱动全页指标与图表联动）
  const activeLogs = useMemo(() => {
    if (selectedModelFilter === 'all') return timeWindowLogs
    return timeWindowLogs.filter((log) => (log.model || 'unknown') === selectedModelFilter)
  }, [timeWindowLogs, selectedModelFilter])

  const hasData = activeLogs.length > 0

  useEffect(() => {
    const el = trendStageRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const syncSize = (): void => {
      const rect = el.getBoundingClientRect()
      const nextW = Math.max(300, Math.round(rect.width))
      const nextH = Math.max(196, Math.round(rect.height))
      setTrendBoxSize((prev) =>
        prev.width === nextW && prev.height === nextH ? prev : { width: nextW, height: nextH }
      )
    }
    syncSize()
    const observer = new ResizeObserver(syncSize)
    observer.observe(el)
    return () => observer.disconnect()
  }, [hasTotalData, hasData])

  // ── 1. 深度统计指标计算 ───────────────────────────────────────────────
  const stats = useMemo(() => {
    let totalPrompt = 0
    let totalCompletion = 0
    const totalCalls = activeLogs.length
    let peakTokens = 0
    let peakModel = ''
    const perCallTotals: number[] = []
    const sessionTotals = new Map<
      string,
      {
        tokens: number
        prompt: number
        completion: number
        calls: number
        lastMsgId?: number
        lastQuestion?: string
      }
    >()

    activeLogs.forEach((log) => {
      const prompt = log.promptTokens || 0
      const completion = log.completionTokens || 0
      const total = prompt + completion
      totalPrompt += prompt
      totalCompletion += completion
      perCallTotals.push(total)

      if (total > peakTokens) {
        peakTokens = total
        peakModel = log.model || 'unknown'
      }

      if (log.sessionId) {
        const prev = sessionTotals.get(log.sessionId) || {
          tokens: 0,
          prompt: 0,
          completion: 0,
          calls: 0
        }
        prev.tokens += total
        prev.prompt += prompt
        prev.completion += completion
        prev.calls += 1
        if (log.messageId) prev.lastMsgId = log.messageId
        const ctx = sessionLookup.resolveLogContext(log)
        if (ctx.questionText) prev.lastQuestion = ctx.questionText
        sessionTotals.set(log.sessionId, prev)
      }
    })

    const totalTokens = totalPrompt + totalCompletion
    const promptRatio = totalTokens > 0 ? (totalPrompt / totalTokens) * 100 : 0
    const completionRatio = totalTokens > 0 ? (totalCompletion / totalTokens) * 100 : 0
    const avgTokens = totalCalls > 0 ? Math.round(totalTokens / totalCalls) : 0
    const avgPrompt = totalCalls > 0 ? Math.round(totalPrompt / totalCalls) : 0
    const avgCompletion = totalCalls > 0 ? Math.round(totalCompletion / totalCalls) : 0

    // 计算中位数 P50 与 P90 分位数
    let medianTokens = 0
    let p90Tokens = 0
    if (perCallTotals.length > 0) {
      const sorted = [...perCallTotals].sort((a, b) => a - b)
      const mid = Math.floor(sorted.length / 2)
      medianTokens =
        sorted.length % 2 !== 0 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2)
      const p90Idx = Math.min(Math.floor(sorted.length * 0.9), sorted.length - 1)
      p90Tokens = sorted[p90Idx]
    }

    const ioMultiplier =
      totalCompletion > 0 ? (totalPrompt / totalCompletion).toFixed(1) : totalPrompt > 0 ? '∞' : '0'

    type SessionRankItem = {
      id: string
      name: string
      tokens: number
      prompt: number
      completion: number
      calls: number
      share: number
      promptShareInSession: number
      lastMsgId?: number
      lastQuestion?: string
    }

    const rankedSessions: SessionRankItem[] = Array.from(sessionTotals.entries())
      .map(([sessId, val]) => ({
        id: sessId,
        name: sessionLookup.nameMap.get(sessId) || '历史已归档会话',
        tokens: val.tokens,
        prompt: val.prompt,
        completion: val.completion,
        calls: val.calls,
        share: totalTokens > 0 ? (val.tokens / totalTokens) * 100 : 0,
        promptShareInSession: val.tokens > 0 ? (val.prompt / val.tokens) * 100 : 50,
        lastMsgId: val.lastMsgId,
        lastQuestion: val.lastQuestion
      }))
      .sort((a, b) => b.tokens - a.tokens)

    const topSession = rankedSessions[0] || null

    return {
      totalPrompt,
      totalCompletion,
      totalTokens,
      totalCalls,
      promptRatio,
      completionRatio,
      avgTokens,
      avgPrompt,
      avgCompletion,
      medianTokens,
      p90Tokens,
      peakTokens,
      peakModel,
      ioMultiplier,
      activeSessionCount: sessionTotals.size,
      topSession,
      topSessionsList: rankedSessions.slice(0, 5)
    }
  }, [activeLogs, sessionLookup])

  // ── 2. 模型份额环形图计算（基于时间窗口全集，保持筛选入口始终可见）───────
  const modelDistribution = useMemo(() => {
    if (timeWindowLogs.length === 0) return []
    const modelMap: Record<
      string,
      {
        total: number
        prompt: number
        completion: number
        calls: number
        color: string
        provider: string
      }
    > = {}

    const colors = ['#3b63f6', '#0891b2', '#16a34a', '#d97706', '#7c3aed', '#db2777']
    let colorIdx = 0

    timeWindowLogs.forEach((log) => {
      const modelName = log.model || 'unknown'
      if (!modelMap[modelName]) {
        modelMap[modelName] = {
          total: 0,
          prompt: 0,
          completion: 0,
          calls: 0,
          provider: log.provider || 'custom',
          color: colors[colorIdx % colors.length]
        }
        colorIdx++
      }
      modelMap[modelName].total += log.totalTokens || 0
      modelMap[modelName].prompt += log.promptTokens || 0
      modelMap[modelName].completion += log.completionTokens || 0
      modelMap[modelName].calls += 1
    })

    const totalAll = Object.values(modelMap).reduce((sum, curr) => sum + curr.total, 0) || 1

    return Object.entries(modelMap)
      .map(([name, data]) => ({
        name,
        provider: data.provider,
        total: data.total,
        prompt: data.prompt,
        completion: data.completion,
        promptRatio: data.total > 0 ? (data.prompt / data.total) * 100 : 50,
        calls: data.calls,
        avgPerCall: Math.round(data.total / data.calls),
        percentage: (data.total / totalAll) * 100,
        color: data.color
      }))
      .sort((a, b) => b.total - a.total)
  }, [timeWindowLogs])

  // ── 3. 全量 X 轴压缩调用走势与堆叠图计算（一次看完当前时间范围全部调用）──────
  const trendData = useMemo(() => {
    if (!hasData) return null
    const records = activeLogs.map((r) => {
      const ctx = sessionLookup.resolveLogContext(r)
      return {
        ...r,
        sessionName: ctx.sessionName,
        questionText: ctx.questionText,
        locateMessageId: ctx.locateMessageId
      }
    })

    const maxVal =
      chartMode === 'bar'
        ? Math.max(...records.map((r) => (r.promptTokens || 0) + (r.completionTokens || 0))) || 100
        : Math.max(...records.map((r) => Math.max(r.promptTokens || 0, r.completionTokens || 0))) ||
          100
    const yMaxLimit = Math.ceil(maxVal * 1.14)

    const width = trendBoxSize.width
    const height = trendBoxSize.height
    const paddingLeft = 48
    const paddingRight = 14
    const paddingTop = 24
    const paddingBottom = 24

    const chartWidth = width - paddingLeft - paddingRight
    const chartHeight = height - paddingTop - paddingBottom
    const baselineY = paddingTop + chartHeight

    const pointsPrompt: { x: number; y: number }[] = []
    const pointsCompletion: { x: number; y: number }[] = []
    const bars: {
      x: number
      barWidth: number
      promptHeight: number
      completionHeight: number
      yPromptTop: number
      yCompletionTop: number
    }[] = []

    let peakIdx = 0
    let maxRecordTotal = -1

    const barWidth = Math.min(20, Math.max(1.8, (chartWidth / records.length) * 0.68))

    records.forEach((rec, idx) => {
      const stepX = records.length > 1 ? chartWidth / (records.length - 1) : chartWidth / 2
      const x =
        chartMode === 'bar'
          ? paddingLeft + (idx + 0.5) * (chartWidth / records.length)
          : records.length > 1
            ? paddingLeft + idx * stepX
            : paddingLeft + chartWidth / 2

      const promptVal = rec.promptTokens || 0
      const compVal = rec.completionTokens || 0
      const totalVal = promptVal + compVal

      if (totalVal > maxRecordTotal) {
        maxRecordTotal = totalVal
        peakIdx = idx
      }

      const yPrompt = baselineY - (promptVal / yMaxLimit) * chartHeight
      const yCompletion = baselineY - (compVal / yMaxLimit) * chartHeight

      pointsPrompt.push({ x, y: yPrompt })
      pointsCompletion.push({ x, y: yCompletion })

      const promptH = (promptVal / yMaxLimit) * chartHeight
      const compH = (compVal / yMaxLimit) * chartHeight
      const yPromptTop = baselineY - promptH
      const yCompletionTop = yPromptTop - compH

      bars.push({
        x,
        barWidth,
        promptHeight: Math.max(promptH, promptVal > 0 ? 1.5 : 0),
        completionHeight: Math.max(compH, compVal > 0 ? 1.5 : 0),
        yPromptTop,
        yCompletionTop
      })
    })

    const buildPath = (pts: { x: number; y: number }[]): string => {
      if (pts.length === 0) return ''
      if (pts.length === 1) return `M ${pts[0].x} ${pts[0].y}`
      // 采样点较少时使用三次贝塞尔平滑曲线，全量密集压缩时使用高保真折线防过冲
      if (pts.length <= 36) {
        let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`
        for (let i = 0; i < pts.length - 1; i++) {
          const curr = pts[i]
          const next = pts[i + 1]
          const cpx1 = curr.x + (next.x - curr.x) * 0.42
          const cpy1 = curr.y
          const cpx2 = curr.x + (next.x - curr.x) * 0.58
          const cpy2 = next.y
          d += ` C ${cpx1.toFixed(1)} ${cpy1.toFixed(1)}, ${cpx2.toFixed(1)} ${cpy2.toFixed(1)}, ${next.x.toFixed(1)} ${next.y.toFixed(1)}`
        }
        return d
      }
      return pts
        .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`)
        .join(' ')
    }

    const pathPromptStr = buildPath(pointsPrompt)
    const pathCompletionStr = buildPath(pointsCompletion)

    const areaPromptStr =
      pointsPrompt.length > 1
        ? `${pathPromptStr} L ${pointsPrompt[pointsPrompt.length - 1].x.toFixed(1)} ${baselineY} L ${pointsPrompt[0].x.toFixed(1)} ${baselineY} Z`
        : ''
    const areaCompletionStr =
      pointsCompletion.length > 1
        ? `${pathCompletionStr} L ${pointsCompletion[pointsCompletion.length - 1].x.toFixed(1)} ${baselineY} L ${pointsCompletion[0].x.toFixed(1)} ${baselineY} Z`
        : ''

    const refAvgVal = chartMode === 'bar' ? stats.avgTokens : stats.avgPrompt
    const avgLineY =
      refAvgVal > 0 && refAvgVal <= yMaxLimit
        ? baselineY - (refAvgVal / yMaxLimit) * chartHeight
        : null

    // 生成均匀分布的 X 轴刻度索引（最多 6 个刻度点，覆盖首尾全周期）
    const tickIndices: number[] = []
    const totalCount = records.length
    if (totalCount <= 6) {
      for (let i = 0; i < totalCount; i++) tickIndices.push(i)
    } else {
      const steps = 5
      for (let s = 0; s <= steps; s++) {
        tickIndices.push(Math.round((s * (totalCount - 1)) / steps))
      }
    }

    const spanMs =
      totalCount > 1 ? Math.abs(records[totalCount - 1].timestamp - records[0].timestamp) : 0
    const showDateOnAxis = spanMs > 20 * 3600 * 1000

    return {
      width,
      height,
      paddingLeft,
      paddingRight,
      paddingTop,
      paddingBottom,
      chartWidth,
      chartHeight,
      baselineY,
      records,
      pointsPrompt,
      pointsCompletion,
      bars,
      peakIdx,
      pathPromptStr,
      areaPromptStr,
      pathCompletionStr,
      areaCompletionStr,
      yMaxLimit,
      avgLineY,
      refAvgVal,
      tickIndices,
      showDateOnAxis
    }
  }, [
    activeLogs,
    hasData,
    stats.avgPrompt,
    stats.avgTokens,
    chartMode,
    sessionLookup,
    trendBoxSize.width,
    trendBoxSize.height
  ])

  // ── 4. GitHub 风格日历活跃度热力图（13 周 / 26 周全景）──────────────────
  const activityHeatmap = useMemo(() => {
    const sourceLogs =
      selectedModelFilter === 'all'
        ? tokenLogs
        : tokenLogs.filter((log) => (log.model || 'unknown') === selectedModelFilter)

    const toDateKey = (date: Date): string => {
      const y = date.getFullYear()
      const m = String(date.getMonth() + 1).padStart(2, '0')
      const d = String(date.getDate()).padStart(2, '0')
      return `${y}-${m}-${d}`
    }

    const dailyMap = new Map<string, { tokens: number; calls: number }>()
    sourceLogs.forEach((log) => {
      const total =
        typeof log.totalTokens === 'number' && log.totalTokens > 0
          ? log.totalTokens
          : (log.promptTokens || 0) + (log.completionTokens || 0)
      const key = toDateKey(new Date(log.timestamp))
      const prev = dailyMap.get(key) || { tokens: 0, calls: 0 }
      prev.tokens += total
      prev.calls += 1
      dailyMap.set(key, prev)
    })

    const totalDays = activityWeeks * 7
    const now = new Date()
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate())

    type RawCell = {
      key: string
      shortDate: string
      fullDate: string
      month: number
      dayOfMonth: number
      tokens: number
      calls: number
      isToday: boolean
      col: number
      row: number
    }

    const rawCells: RawCell[] = []
    let windowTotalTokens = 0
    let activeDays = 0
    let peakCell: RawCell | null = null
    const positiveValues: number[] = []

    for (let i = 0; i < totalDays; i++) {
      const offset = totalDays - 1 - i
      const d = new Date(todayStart)
      d.setDate(todayStart.getDate() - offset)
      const key = toDateKey(d)
      const stat = dailyMap.get(key) || { tokens: 0, calls: 0 }
      const month = d.getMonth() + 1
      const dayOfMonth = d.getDate()
      const mm = String(month).padStart(2, '0')
      const dd = String(dayOfMonth).padStart(2, '0')
      const cell: RawCell = {
        key,
        shortDate: `${mm}-${dd}`,
        fullDate: `${d.getFullYear()}-${mm}-${dd}`,
        month,
        dayOfMonth,
        tokens: stat.tokens,
        calls: stat.calls,
        isToday: offset === 0,
        col: Math.floor(i / 7),
        row: i % 7
      }
      rawCells.push(cell)
      if (stat.tokens > 0) {
        windowTotalTokens += stat.tokens
        activeDays += 1
        positiveValues.push(stat.tokens)
        if (!peakCell || stat.tokens > peakCell.tokens) {
          peakCell = cell
        }
      }
    }

    const sortedPos = [...positiveValues].sort((a, b) => a - b)
    const maxDayTokens = sortedPos[sortedPos.length - 1] || 0
    const quantile = (p: number): number => {
      if (sortedPos.length === 0) return 0
      const idx = Math.min(sortedPos.length - 1, Math.floor((sortedPos.length - 1) * p))
      return sortedPos[idx]
    }
    const q1 = quantile(0.25)
    const q2 = quantile(0.5)
    const q3 = quantile(0.75)

    const resolveLevel = (tokens: number): 0 | 1 | 2 | 3 | 4 => {
      if (tokens <= 0 || maxDayTokens <= 0) return 0
      if (sortedPos.length <= 3) {
        const ratio = tokens / maxDayTokens
        if (ratio <= 0.25) return 1
        if (ratio <= 0.55) return 2
        if (ratio <= 0.82) return 3
        return 4
      }
      if (tokens <= q1) return 1
      if (tokens <= q2) return 2
      if (tokens <= q3) return 3
      return 4
    }

    const cells = rawCells.map((c) => ({
      ...c,
      level: resolveLevel(c.tokens)
    }))

    // 计算月份刻度（放在每一列上方，避免紧邻列文字重叠）
    const monthLabels: Array<{ col: number; label: string }> = []
    let lastLabeledMonth = -1
    let lastLabeledCol = -3
    for (let col = 0; col < activityWeeks; col++) {
      const colCells = cells.slice(col * 7, col * 7 + 7)
      const firstOfMonth = colCells.find((c) => c.dayOfMonth === 1)
      const target = col === 0 ? colCells[0] : firstOfMonth
      if (target && target.month !== lastLabeledMonth && col - lastLabeledCol >= 2) {
        monthLabels.push({ col, label: `${target.month}月` })
        lastLabeledMonth = target.month
        lastLabeledCol = col
      }
    }

    // 计算当前连续活跃天数（若今日尚未产生调用则顺延检查昨日）
    let streakDays = 0
    const cursor = new Date(todayStart)
    if (!(dailyMap.get(toDateKey(cursor))?.tokens)) {
      cursor.setDate(cursor.getDate() - 1)
    }
    while ((dailyMap.get(toDateKey(cursor))?.tokens || 0) > 0) {
      streakDays += 1
      cursor.setDate(cursor.getDate() - 1)
      if (streakDays > 3650) break
    }

    const activeRate = totalDays > 0 ? Math.round((activeDays / totalDays) * 100) : 0
    const peakItem = peakCell ? cells.find((c) => c.key === peakCell!.key) || null : null
    const latestCell = cells[cells.length - 1] || null

    return {
      weeks: activityWeeks,
      totalDays,
      cells,
      monthLabels,
      totalTokens: windowTotalTokens,
      activeDays,
      activeRate,
      streakDays,
      peakCell: peakItem,
      latestCell
    }
  }, [tokenLogs, selectedModelFilter, activityWeeks])

  // 格式化紧凑数值
  const formatCompactNumber = (val: number): string => {
    if (val >= 1_000_000_000) return `${(val / 1_000_000_000).toFixed(1)}B`
    if (val >= 1_000_000) return `${(val / 1_000_000).toFixed(1)}M`
    if (val >= 1_000) return `${(val / 1_000).toFixed(1)}k`
    return String(val)
  }

  // 格式化 X 轴刻度（跨天自动附带月/日，同日显示时/分）
  const formatTimeX = (ts: number, includeDate: boolean): string => {
    const d = new Date(ts)
    const hh = String(d.getHours()).padStart(2, '0')
    const mm = String(d.getMinutes()).padStart(2, '0')
    if (!includeDate) return `${hh}:${mm}`
    const month = String(d.getMonth() + 1).padStart(2, '0')
    const day = String(d.getDate()).padStart(2, '0')
    return `${month}/${day} ${hh}:${mm}`
  }

  // 格式化完整月日时分
  const formatFullTime = (ts: number): string => {
    const d = new Date(ts)
    const month = String(d.getMonth() + 1).padStart(2, '0')
    const day = String(d.getDate()).padStart(2, '0')
    const hh = String(d.getHours()).padStart(2, '0')
    const mm = String(d.getMinutes()).padStart(2, '0')
    const ss = String(d.getSeconds()).padStart(2, '0')
    return `${month}-${day} ${hh}:${mm}:${ss}`
  }

  // 点击跳转定位功能
  const handleLocateChat = (sessId: string, msgId?: number): void => {
    const sessionExists = sessions.some((s) => s.id === sessId)
    if (!sessionExists) {
      showToast('关联会话已被删除，无法定位消息', 'error')
      return
    }
    setActiveSessionId(sessId)
    if (msgId) setHighlightedMessageId(msgId)
    setActiveTab('chat')
    showToast('正在为您定位到关联对话...', 'success')
  }

  // 圆环参数
  const ringRadius = 41
  const ringCircumference = 2 * Math.PI * ringRadius
  let ringAccumOffset = 0

  const activeHoveredModel = useMemo(() => {
    if (hoveredModelName) {
      return modelDistribution.find((m) => m.name === hoveredModelName) || modelDistribution[0] || null
    }
    if (selectedModelFilter !== 'all') {
      return (
        modelDistribution.find((m) => m.name === selectedModelFilter) ||
        modelDistribution[0] ||
        null
      )
    }
    return modelDistribution[0] || null
  }, [hoveredModelName, selectedModelFilter, modelDistribution])

  // 走势图底部实时检视的采样记录（默认展示悬停点，未悬停时展示最新一次调用）
  const inspectedRecord = useMemo(() => {
    if (!trendData || trendData.records.length === 0) return null
    const safeIdx =
      hoveredPointIdx !== null && trendData.records[hoveredPointIdx]
        ? hoveredPointIdx
        : trendData.records.length - 1
    return {
      record: trendData.records[safeIdx],
      index: safeIdx,
      isPeak: safeIdx === trendData.peakIdx
    }
  }, [trendData, hoveredPointIdx])

  // 在全量压缩走势图上通过鼠标横向移动平滑定位任意一次历史调用
  const handleTrendMouseMove = (e: React.MouseEvent<SVGRectElement>): void => {
    if (!trendData || trendData.records.length === 0) return
    const rect = e.currentTarget.getBoundingClientRect()
    if (rect.width <= 0) return
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
    const idx =
      chartMode === 'bar'
        ? Math.min(
            trendData.records.length - 1,
            Math.floor(ratio * trendData.records.length)
          )
        : Math.round(ratio * (trendData.records.length - 1))
    setHoveredPointIdx(idx)
  }

  // 支持键盘左右方向键在历史采样点间逐条检视
  const handleTrendKeyDown = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    if (!trendData || trendData.records.length === 0) return
    const maxIdx = trendData.records.length - 1
    if (e.key === 'ArrowLeft') {
      e.preventDefault()
      setHoveredPointIdx((prev) => (prev === null ? maxIdx : Math.max(0, prev - 1)))
    } else if (e.key === 'ArrowRight') {
      e.preventDefault()
      setHoveredPointIdx((prev) => (prev === null ? 0 : Math.min(maxIdx, prev + 1)))
    } else if (e.key === 'Home') {
      e.preventDefault()
      setHoveredPointIdx(0)
    } else if (e.key === 'End') {
      e.preventDefault()
      setHoveredPointIdx(maxIdx)
    } else if (e.key === 'Escape') {
      setHoveredPointIdx(null)
    }
  }

  return (
    <div className="logs-telemetry-page animate-fade-in">
      <div className="logs-telemetry-scroll">
        {!hasTotalData ? (
          <div className="logs-telemetry-empty">
            <div className="logs-empty-icon" aria-hidden="true">
              <BarChart3 size={24} strokeWidth={1.8} />
            </div>
            <h2 className="logs-empty-title">暂无 Token 消耗日志</h2>
            <p className="logs-empty-desc">
              在「聊天」窗口与桌面智能体交互后，上下文输入、生成词消耗、模型份额与高消耗会话将自动汇总于此。
            </p>
            <div className="logs-empty-actions">
              <button
                type="button"
                className="logs-primary-btn"
                onClick={() => setActiveTab('chat')}
              >
                <MessageSquare size={14} strokeWidth={2} aria-hidden="true" />
                <span>前往对话</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="logs-telemetry-container">
            {/* ── 0. 轻盈无边框页头与时间窗口控制 ── */}
            <header className="logs-page-header">
              <div className="logs-header-lead">
                <div className="logs-header-title-row">
                  <h1 className="logs-page-title">Token 消耗日志</h1>
                  {selectedModelFilter !== 'all' && (
                    <button
                      type="button"
                      className="logs-filter-chip"
                      onClick={() => setSelectedModelFilter('all')}
                      title="清除模型筛选，恢复全部模型视图"
                    >
                      <span>模型: {selectedModelFilter}</span>
                      <X size={11.5} strokeWidth={2.2} aria-hidden="true" />
                    </button>
                  )}
                </div>
                <div className="logs-header-summary">
                  <span className="logs-live-dot" aria-hidden="true" />
                  <span>
                    共 <strong>{stats.totalCalls.toLocaleString()}</strong> 次调用 ·{' '}
                    <strong>{stats.activeSessionCount}</strong> 个会话 ·{' '}
                    <strong>{modelDistribution.length}</strong> 个模型
                  </span>
                </div>
              </div>

              <div className="logs-header-controls">
                <div className="logs-segmented-control" role="tablist" aria-label="时间范围筛选">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={timeRange === '24h'}
                    className={`logs-segment-btn ${timeRange === '24h' ? 'is-active' : ''}`}
                    onClick={() => setTimeRange('24h')}
                  >
                    最近 24 小时
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={timeRange === '7d'}
                    className={`logs-segment-btn ${timeRange === '7d' ? 'is-active' : ''}`}
                    onClick={() => setTimeRange('7d')}
                  >
                    最近 7 天
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={timeRange === 'all'}
                    className={`logs-segment-btn ${timeRange === 'all' ? 'is-active' : ''}`}
                    onClick={() => setTimeRange('all')}
                  >
                    全部历史
                  </button>
                </div>

                <button
                  type="button"
                  className="logs-clear-btn"
                  onClick={handleClearTokenLogs}
                  title="清空所有历史 Token 统计日志"
                >
                  <Trash2 size={13.5} strokeWidth={1.9} aria-hidden="true" />
                  <span>清空日志</span>
                </button>
              </div>
            </header>

            {!hasData ? (
              <div className="logs-filtered-empty">
                <div className="logs-empty-icon" aria-hidden="true">
                  <BarChart3 size={22} strokeWidth={1.8} />
                </div>
                <h2 className="logs-empty-title">当前筛选范围内暂无调用记录</h2>
                <p className="logs-empty-desc">
                  {selectedModelFilter !== 'all'
                    ? `模型「${selectedModelFilter}」在所选时间段内没有 Token 记录，你可以重置筛选或切换更宽的时间窗口。`
                    : '所选时间窗口内暂无新的大模型调用记录，你可以切换至更长时间范围查看历史统计。'}
                </p>
                <div className="logs-empty-actions">
                  {selectedModelFilter !== 'all' && (
                    <button
                      type="button"
                      className="logs-primary-btn"
                      onClick={() => setSelectedModelFilter('all')}
                    >
                      <RotateCcw size={13.5} strokeWidth={2} aria-hidden="true" />
                      <span>重置模型筛选</span>
                    </button>
                  )}
                  {timeRange !== 'all' && (
                    <button
                      type="button"
                      className={
                        selectedModelFilter !== 'all' ? 'logs-secondary-btn' : 'logs-primary-btn'
                      }
                      onClick={() => setTimeRange('all')}
                    >
                      <span>查看全部历史</span>
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <>
                {/* ── 1. 错落质感 KPI 卡片行（1 Hero + 3 Refined Cards） ── */}
                <section className="logs-kpi-grid" aria-label="Token 核心诊断指标">
                  <article className="logs-stat-card is-hero">
                    <div className="logs-stat-head">
                      <span className="logs-stat-label">累计总吞吐量</span>
                      <span className="logs-ratio-pill">读写比 {stats.ioMultiplier} : 1</span>
                    </div>

                    <div className="logs-stat-main">
                      <span className="logs-stat-figure is-hero">
                        {stats.totalTokens.toLocaleString()}
                      </span>
                      <span className="logs-stat-unit">
                        {formatCompactNumber(stats.totalTokens)} tks
                      </span>
                    </div>

                    <div className="logs-hero-breakdown">
                      <div className="logs-composition-track" aria-hidden="true">
                        <div
                          className="logs-composition-seg is-prompt"
                          style={{
                            width: `${Math.max(stats.promptRatio, stats.totalTokens > 0 ? 3 : 50)}%`
                          }}
                        />
                        <div
                          className="logs-composition-seg is-completion"
                          style={{
                            width: `${Math.max(stats.completionRatio, stats.totalTokens > 0 ? 3 : 50)}%`
                          }}
                        />
                      </div>

                      <div className="logs-composition-legend">
                        <div className="logs-composition-pill">
                          <span className="logs-composition-key">
                            <i className="logs-series-dot is-prompt" />
                            输入
                          </span>
                          <span className="logs-composition-nums">
                            <strong>{formatCompactNumber(stats.totalPrompt)}</strong>
                            <span>{stats.promptRatio.toFixed(0)}%</span>
                          </span>
                        </div>
                        <div className="logs-composition-pill">
                          <span className="logs-composition-key">
                            <i className="logs-series-dot is-completion" />
                            输出
                          </span>
                          <span className="logs-composition-nums">
                            <strong>{formatCompactNumber(stats.totalCompletion)}</strong>
                            <span>{stats.completionRatio.toFixed(0)}%</span>
                          </span>
                        </div>
                      </div>
                    </div>
                  </article>

                  <article className="logs-stat-card">
                    <div className="logs-stat-head">
                      <div className="logs-stat-label-group">
                        <span className="logs-stat-icon-badge is-prompt" aria-hidden="true">
                          <Gauge size={14} strokeWidth={2} />
                        </span>
                        <span className="logs-stat-label">单次调用负载</span>
                      </div>
                    </div>
                    <div className="logs-stat-main">
                      <span className="logs-stat-figure">{stats.avgTokens.toLocaleString()}</span>
                      <span className="logs-stat-unit">均 tks/次</span>
                    </div>
                    <div className="logs-submetrics-row">
                      <div className="logs-submetric-chip">
                        <span>中位数 P50</span>
                        <strong>{formatCompactNumber(stats.medianTokens)}</strong>
                      </div>
                      <div className="logs-submetric-chip">
                        <span>单次峰值</span>
                        <strong className="is-accent">{formatCompactNumber(stats.peakTokens)}</strong>
                      </div>
                    </div>
                  </article>

                  <article className="logs-stat-card">
                    <div className="logs-stat-head">
                      <div className="logs-stat-label-group">
                        <span className="logs-stat-icon-badge is-completion" aria-hidden="true">
                          <Activity size={14} strokeWidth={2} />
                        </span>
                        <span className="logs-stat-label">单次读写均值</span>
                      </div>
                    </div>
                    <div className="logs-stat-main">
                      <span className="logs-stat-figure">{stats.avgPrompt.toLocaleString()}</span>
                      <span className="logs-stat-unit">平均输入</span>
                    </div>
                    <div className="logs-submetrics-row">
                      <div className="logs-submetric-chip">
                        <span>平均输出</span>
                        <strong>{formatCompactNumber(stats.avgCompletion)} tks</strong>
                      </div>
                      <div className="logs-submetric-chip">
                        <span>主力模型</span>
                        <strong title={modelDistribution[0]?.name || '-'}>
                          {modelDistribution[0]?.name || '-'}
                        </strong>
                      </div>
                    </div>
                  </article>

                  <article className="logs-stat-card">
                    <div className="logs-stat-head">
                      <div className="logs-stat-label-group">
                        <span className="logs-stat-icon-badge is-warm" aria-hidden="true">
                          <MessageSquare size={14} strokeWidth={2} />
                        </span>
                        <span className="logs-stat-label">最高消耗会话</span>
                      </div>
                      {stats.topSession && sessions.some((s) => s.id === stats.topSession!.id) && (
                        <button
                          type="button"
                          className="logs-icon-action-btn"
                          onClick={() =>
                            handleLocateChat(stats.topSession!.id, stats.topSession!.lastMsgId)
                          }
                          title="跳转到该高消耗会话"
                          aria-label={`跳转到会话 ${stats.topSession.name}`}
                        >
                          <ArrowUpRight size={14} strokeWidth={2} aria-hidden="true" />
                        </button>
                      )}
                    </div>
                    {stats.topSession ? (
                      <>
                        <div className="logs-top-session-row">
                          <span className="logs-top-session-name" title={stats.topSession.name}>
                            {stats.topSession.name}
                          </span>
                        </div>
                        <div className="logs-submetrics-row">
                          <div className="logs-submetric-chip">
                            <span>累计 ({stats.topSession.calls} 次)</span>
                            <strong>{formatCompactNumber(stats.topSession.tokens)} tks</strong>
                          </div>
                          <div className="logs-submetric-chip">
                            <span>占总开销</span>
                            <strong className="is-accent">
                              {stats.topSession.share.toFixed(1)}%
                            </strong>
                          </div>
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="logs-stat-main">
                          <span className="logs-stat-figure">
                            {stats.totalCalls.toLocaleString()}
                          </span>
                          <span className="logs-stat-unit">总调用</span>
                        </div>
                        <div className="logs-submetrics-row">
                          <div className="logs-submetric-chip">
                            <span>关联会话</span>
                            <strong>未绑定</strong>
                          </div>
                          <div className="logs-submetric-chip">
                            <span>会话占比</span>
                            <strong>—</strong>
                          </div>
                        </div>
                      </>
                    )}
                  </article>
                </section>

                {/* ── 2. 主视觉双栏：单次调用走势 + 模型份额聚焦 ── */}
                <section className="logs-grid-primary" aria-label="趋势与模型份额图表">
                  <article className="logs-panel">
                    <div className="logs-panel-header">
                      <div className="logs-panel-heading">
                        <div className="logs-panel-title-row">
                          <h2 className="logs-panel-title">单次调用消耗走势</h2>
                          <span className="logs-count-pill">
                            {trendData ? trendData.records.length : 0} 次采样
                          </span>
                        </div>
                        <span className="logs-panel-subtitle">
                          {chartMode === 'bar' ? '均值基线' : '平均输入基线'}{' '}
                          {formatCompactNumber(trendData?.refAvgVal || 0)} · 滑动或点击定位对话
                        </span>
                      </div>

                      <div className="logs-panel-controls">
                        <div className="logs-legend-group">
                          <span className="logs-legend-label">
                            <span className="logs-series-dot is-prompt" />
                            输入
                          </span>
                          <span className="logs-legend-label">
                            <span className="logs-series-dot is-completion" />
                            输出
                          </span>
                        </div>

                        <div className="logs-mode-switch" role="group" aria-label="图表视图模式">
                          <button
                            type="button"
                            aria-pressed={chartMode === 'area'}
                            className={`logs-mode-btn ${chartMode === 'area' ? 'is-active' : ''}`}
                            onClick={() => setChartMode('area')}
                            title="平滑面积曲线视图"
                          >
                            <TrendingUp size={12} strokeWidth={2} aria-hidden="true" />
                            <span>曲线</span>
                          </button>
                          <button
                            type="button"
                            aria-pressed={chartMode === 'bar'}
                            className={`logs-mode-btn ${chartMode === 'bar' ? 'is-active' : ''}`}
                            onClick={() => setChartMode('bar')}
                            title="读写堆叠柱状视图"
                          >
                            <BarChart3 size={12} strokeWidth={2} aria-hidden="true" />
                            <span>堆叠</span>
                          </button>
                        </div>
                      </div>
                    </div>

                    <div className="logs-trend-body">
                      {trendData ? (
                        <>
                          <div
                            ref={trendStageRef}
                            className="logs-trend-stage"
                            tabIndex={0}
                            role="region"
                            aria-label="Token 单次调用走势图，可用左右方向键逐次检视"
                            onKeyDown={handleTrendKeyDown}
                          >
                            <svg
                              viewBox={`0 0 ${trendData.width} ${trendData.height}`}
                              className="logs-trend-svg"
                            >
                              <defs>
                                <linearGradient id="logs-grad-prompt" x1="0" y1="0" x2="0" y2="1">
                                  <stop offset="0%" stopColor="var(--lt-prompt)" stopOpacity="0.22" />
                                  <stop
                                    offset="100%"
                                    stopColor="var(--lt-prompt)"
                                    stopOpacity="0"
                                  />
                                </linearGradient>
                                <linearGradient
                                  id="logs-grad-completion"
                                  x1="0"
                                  y1="0"
                                  x2="0"
                                  y2="1"
                                >
                                  <stop
                                    offset="0%"
                                    stopColor="var(--lt-completion)"
                                    stopOpacity="0.18"
                                  />
                                  <stop
                                    offset="100%"
                                    stopColor="var(--lt-completion)"
                                    stopOpacity="0"
                                  />
                                </linearGradient>
                                <linearGradient id="logs-bar-prompt" x1="0" y1="0" x2="0" y2="1">
                                  <stop
                                    offset="0%"
                                    stopColor="var(--lt-prompt)"
                                    stopOpacity="0.92"
                                  />
                                  <stop
                                    offset="100%"
                                    stopColor="var(--lt-prompt)"
                                    stopOpacity="0.65"
                                  />
                                </linearGradient>
                                <linearGradient
                                  id="logs-bar-completion"
                                  x1="0"
                                  y1="0"
                                  x2="0"
                                  y2="1"
                                >
                                  <stop
                                    offset="0%"
                                    stopColor="var(--lt-completion)"
                                    stopOpacity="0.94"
                                  />
                                  <stop
                                    offset="100%"
                                    stopColor="var(--lt-completion)"
                                    stopOpacity="0.7"
                                  />
                                </linearGradient>
                              </defs>

                              {/* 水平网格线与 Y 轴刻度 */}
                              {[0, 0.333, 0.666, 1].map((ratio, idx) => {
                                const y = trendData.paddingTop + trendData.chartHeight * ratio
                                const val = Math.round(trendData.yMaxLimit * (1 - ratio))
                                return (
                                  <g key={`grid-${idx}`}>
                                    <line
                                      x1={trendData.paddingLeft}
                                      y1={y}
                                      x2={trendData.width - trendData.paddingRight}
                                      y2={y}
                                      stroke="var(--lt-border)"
                                      strokeDasharray={ratio === 1 ? undefined : '3 4'}
                                      strokeWidth={ratio === 1 ? '1' : '0.9'}
                                    />
                                    <text
                                      x={trendData.paddingLeft - 9}
                                      y={y + 3.5}
                                      textAnchor="end"
                                      className="logs-axis-label"
                                    >
                                      {formatCompactNumber(val)}
                                    </text>
                                  </g>
                                )
                              })}

                              {/* 均值参考虚线（置于曲线下方） */}
                              {trendData.avgLineY !== null && (
                                <line
                                  x1={trendData.paddingLeft}
                                  y1={trendData.avgLineY}
                                  x2={trendData.width - trendData.paddingRight}
                                  y2={trendData.avgLineY}
                                  stroke="var(--lt-prompt)"
                                  strokeDasharray="4 4"
                                  strokeWidth="1.1"
                                  opacity="0.55"
                                />
                              )}

                              {chartMode === 'area' ? (
                                <>
                                  {trendData.areaPromptStr && (
                                    <path
                                      d={trendData.areaPromptStr}
                                      fill="url(#logs-grad-prompt)"
                                    />
                                  )}
                                  {trendData.areaCompletionStr && (
                                    <path
                                      d={trendData.areaCompletionStr}
                                      fill="url(#logs-grad-completion)"
                                    />
                                  )}

                                  <path
                                    d={trendData.pathPromptStr}
                                    fill="none"
                                    stroke="var(--lt-prompt)"
                                    strokeWidth={trendData.records.length > 60 ? '1.7' : '2.2'}
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                  />
                                  <path
                                    d={trendData.pathCompletionStr}
                                    fill="none"
                                    stroke="var(--lt-completion)"
                                    strokeWidth={trendData.records.length > 60 ? '1.5' : '1.9'}
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                  />
                                </>
                              ) : (
                                trendData.bars.map((bar, idx) => {
                                  const isHovered = hoveredPointIdx === idx
                                  const dimmed = hoveredPointIdx !== null && !isHovered
                                  return (
                                    <g
                                      key={`bar-group-${idx}`}
                                      style={{
                                        opacity: dimmed ? 0.34 : 1,
                                        transition: 'opacity 120ms ease'
                                      }}
                                    >
                                      {bar.promptHeight > 0 && (
                                        <rect
                                          x={bar.x - bar.barWidth / 2}
                                          y={bar.yPromptTop}
                                          width={bar.barWidth}
                                          height={bar.promptHeight}
                                          rx={bar.barWidth > 5 ? '2.5' : '1'}
                                          fill="url(#logs-bar-prompt)"
                                        />
                                      )}
                                      {bar.completionHeight > 0 && (
                                        <rect
                                          x={bar.x - bar.barWidth / 2}
                                          y={bar.yCompletionTop}
                                          width={bar.barWidth}
                                          height={Math.max(bar.completionHeight - 0.8, 1.4)}
                                          rx={bar.barWidth > 5 ? '2.5' : '1'}
                                          fill="url(#logs-bar-completion)"
                                        />
                                      )}
                                    </g>
                                  )
                                })
                              )}

                              {/* 均值胶囊标注（置于曲线上方防遮挡） */}
                              {trendData.avgLineY !== null &&
                                (() => {
                                  const avgText = `均值 ${formatCompactNumber(trendData.refAvgVal)}`
                                  const pillW = Math.max(68, avgText.length * 7 + 18)
                                  const pillH = 18
                                  const pillX = trendData.width - trendData.paddingRight - pillW
                                  const pillY = Math.max(
                                    trendData.avgLineY - pillH - 4,
                                    trendData.paddingTop
                                  )
                                  return (
                                    <g pointerEvents="none">
                                      <rect
                                        x={pillX}
                                        y={pillY}
                                        width={pillW}
                                        height={pillH}
                                        rx="9"
                                        fill="var(--lt-card)"
                                        fillOpacity="0.94"
                                        stroke="var(--accent-border)"
                                        strokeWidth="0.9"
                                      />
                                      <text
                                        x={pillX + pillW / 2}
                                        y={pillY + 12.2}
                                        textAnchor="middle"
                                        className="logs-avg-label"
                                      >
                                        {avgText}
                                      </text>
                                    </g>
                                  )
                                })()}

                              {/* 悬停垂直参考准星 */}
                              {hoveredPointIdx !== null &&
                                trendData.pointsPrompt[hoveredPointIdx] && (
                                  <line
                                    x1={trendData.pointsPrompt[hoveredPointIdx].x}
                                    y1={trendData.paddingTop}
                                    x2={trendData.pointsPrompt[hoveredPointIdx].x}
                                    y2={trendData.baselineY}
                                    stroke="var(--lt-prompt)"
                                    strokeDasharray="2.5 2.5"
                                    strokeWidth="1.15"
                                    opacity="0.65"
                                  />
                                )}

                              {/* 极简峰值提示（无硬框贴片） */}
                              {trendData.records.length > 2 &&
                                trendData.pointsPrompt[trendData.peakIdx] && (
                                  <g pointerEvents="none">
                                    {(() => {
                                      const pkIdx = trendData.peakIdx
                                      const pkX = Math.min(
                                        Math.max(
                                          trendData.pointsPrompt[pkIdx].x,
                                          trendData.paddingLeft + 34
                                        ),
                                        trendData.width - trendData.paddingRight - 34
                                      )
                                      const pkY =
                                        chartMode === 'bar'
                                          ? trendData.bars[pkIdx].yCompletionTop
                                          : Math.min(
                                              trendData.pointsPrompt[pkIdx].y,
                                              trendData.pointsCompletion[pkIdx].y
                                            )
                                      return (
                                        <>
                                          <circle
                                            cx={trendData.pointsPrompt[pkIdx].x}
                                            cy={pkY}
                                            r="5.5"
                                            fill="var(--status-warning-soft)"
                                          />
                                          <text
                                            x={pkX}
                                            y={Math.max(pkY - 9, 11)}
                                            textAnchor="middle"
                                            className="logs-peak-label"
                                          >
                                            峰值{' '}
                                            {formatCompactNumber(
                                              trendData.records[pkIdx].totalTokens
                                            )}
                                          </text>
                                        </>
                                      )
                                    })()}
                                  </g>
                                )}

                              {/* 关键采样节点圆点 */}
                              {chartMode === 'area' &&
                                trendData.pointsPrompt.map((p, idx) => {
                                  const isHovered = hoveredPointIdx === idx
                                  const shouldRenderDot =
                                    trendData.records.length <= 24 ||
                                    isHovered ||
                                    idx === 0 ||
                                    idx === trendData.records.length - 1 ||
                                    idx === trendData.peakIdx
                                  if (!shouldRenderDot) return null
                                  const compPt = trendData.pointsCompletion[idx]
                                  return (
                                    <g key={`dots-${idx}`} pointerEvents="none">
                                      <circle
                                        cx={p.x}
                                        cy={p.y}
                                        r={isHovered ? '4.8' : '2.8'}
                                        className="logs-trend-dot is-prompt"
                                      />
                                      <circle
                                        cx={compPt.x}
                                        cy={compPt.y}
                                        r={isHovered ? '4.2' : '2.4'}
                                        className="logs-trend-dot is-completion"
                                      />
                                    </g>
                                  )
                                })}

                              {/* 底部 X 轴均匀时间刻度 */}
                              {trendData.tickIndices.map((idx) => {
                                const pt = trendData.pointsPrompt[idx]
                                const rec = trendData.records[idx]
                                if (!pt || !rec) return null
                                const isFirst = idx === 0
                                const isLast = idx === trendData.records.length - 1 && idx > 0
                                return (
                                  <text
                                    key={`xtick-${idx}`}
                                    x={pt.x}
                                    y={trendData.baselineY + 17}
                                    textAnchor={isFirst ? 'start' : isLast ? 'end' : 'middle'}
                                    className={`logs-axis-label ${hoveredPointIdx === idx ? 'is-active' : ''}`}
                                  >
                                    {formatTimeX(rec.timestamp, trendData.showDateOnAxis)}
                                  </text>
                                )
                              })}

                              {/* 全宽平滑交互热区 */}
                              <rect
                                x={trendData.paddingLeft}
                                y={trendData.paddingTop}
                                width={trendData.chartWidth}
                                height={trendData.chartHeight + 20}
                                fill="transparent"
                                style={{ cursor: 'crosshair' }}
                                onMouseMove={handleTrendMouseMove}
                                onMouseLeave={() => setHoveredPointIdx(null)}
                                onClick={() => {
                                  if (inspectedRecord?.record.sessionId) {
                                    handleLocateChat(
                                      inspectedRecord.record.sessionId,
                                      inspectedRecord.record.locateMessageId
                                    )
                                  }
                                }}
                              />
                            </svg>

                            {/* 悬浮详情气泡 */}
                            {hoveredPointIdx !== null && trendData.records[hoveredPointIdx] && (
                              <div
                                className="logs-chart-tooltip"
                                style={{
                                  left: `${Math.min(
                                    Math.max(
                                      (trendData.pointsPrompt[hoveredPointIdx].x /
                                        trendData.width) *
                                        100,
                                      17
                                    ),
                                    83
                                  )}%`
                                }}
                              >
                                <div className="logs-tooltip-head">
                                  <span className="logs-tooltip-model">
                                    {trendData.records[hoveredPointIdx].model}
                                  </span>
                                  <span className="logs-tooltip-time">
                                    {formatFullTime(trendData.records[hoveredPointIdx].timestamp)}
                                  </span>
                                </div>
                                {trendData.records[hoveredPointIdx].questionText && (
                                  <div className="logs-tooltip-question">
                                    “{trendData.records[hoveredPointIdx].questionText}”
                                  </div>
                                )}
                                <div className="logs-tooltip-row">
                                  <span className="logs-series-dot is-prompt" />
                                  <span>Prompt 输入</span>
                                  <strong>
                                    {trendData.records[
                                      hoveredPointIdx
                                    ].promptTokens.toLocaleString()}
                                  </strong>
                                </div>
                                <div className="logs-tooltip-row">
                                  <span className="logs-series-dot is-completion" />
                                  <span>Completion 输出</span>
                                  <strong>
                                    {trendData.records[
                                      hoveredPointIdx
                                    ].completionTokens.toLocaleString()}
                                  </strong>
                                </div>
                                <div className="logs-tooltip-total">
                                  <span>单次总消耗</span>
                                  <strong>
                                    {trendData.records[
                                      hoveredPointIdx
                                    ].totalTokens.toLocaleString()}{' '}
                                    tks
                                  </strong>
                                </div>
                              </div>
                            )}
                          </div>

                          {/* 柔底嵌入式采样检视胶囊条 */}
                          {inspectedRecord && (
                            <div className="logs-inspector-bar">
                              <div className="logs-inspector-main">
                                <span className="logs-inspector-tag">
                                  {hoveredPointIdx !== null
                                    ? `#${inspectedRecord.index + 1}/${trendData.records.length}`
                                    : '最新调用'}
                                </span>
                                <span className="logs-inspector-model">
                                  {inspectedRecord.record.model}
                                </span>
                                <span className="logs-inspector-sep" aria-hidden="true">
                                  ·
                                </span>
                                <span
                                  className="logs-inspector-query"
                                  title={
                                    inspectedRecord.record.questionText ||
                                    inspectedRecord.record.sessionName
                                  }
                                >
                                  {inspectedRecord.record.questionText
                                    ? `提问：${inspectedRecord.record.questionText}`
                                    : `会话：${inspectedRecord.record.sessionName}`}
                                </span>
                              </div>
                              <div className="logs-inspector-actions">
                                <span className="logs-inspector-tokens">
                                  <strong>
                                    {inspectedRecord.record.totalTokens.toLocaleString()}
                                  </strong>{' '}
                                  tks
                                </span>
                                {inspectedRecord.record.sessionId && (
                                  <button
                                    type="button"
                                    className="logs-inline-jump-btn"
                                    onClick={() =>
                                      handleLocateChat(
                                        inspectedRecord.record.sessionId!,
                                        inspectedRecord.record.locateMessageId
                                      )
                                    }
                                  >
                                    <span>定位对话</span>
                                    <ArrowUpRight
                                      size={12}
                                      strokeWidth={2.2}
                                      aria-hidden="true"
                                    />
                                  </button>
                                )}
                              </div>
                            </div>
                          )}
                        </>
                      ) : (
                        <div className="logs-panel-empty">该时间段内暂无走势数据</div>
                      )}
                    </div>
                  </article>

                  {/* 右栏：上下平衡的模型份额聚焦与交互清单 */}
                  <article className="logs-panel">
                    <div className="logs-panel-header">
                      <div className="logs-panel-heading">
                        <div className="logs-panel-title-row">
                          <h2 className="logs-panel-title">模型份额与频次</h2>
                          <span className="logs-count-pill">{modelDistribution.length} 个模型</span>
                        </div>
                        <span className="logs-panel-subtitle">
                          点击模型行即可联动筛选全页统计与走势
                        </span>
                      </div>
                    </div>

                    {modelDistribution.length > 0 ? (
                      <div className="logs-model-panel-body">
                        <div className="logs-model-spotlight">
                          <div className="logs-donut-wrap">
                            <svg
                              width="78"
                              height="78"
                              viewBox="0 0 100 100"
                              role="img"
                              aria-label="模型 Token 消耗占比环形图"
                            >
                              <circle
                                cx="50"
                                cy="50"
                                r={ringRadius}
                                fill="transparent"
                                stroke="var(--lt-card)"
                                strokeWidth="9"
                              />
                              {modelDistribution.map((item, idx) => {
                                const offset = (ringAccumOffset / 100) * ringCircumference
                                ringAccumOffset += item.percentage
                                const isActive = activeHoveredModel?.name === item.name
                                const segLen = Math.max(
                                  (item.percentage / 100) * ringCircumference -
                                    (modelDistribution.length > 1 ? 2 : 0),
                                  2
                                )
                                return (
                                  <circle
                                    key={`ring-segment-${idx}`}
                                    cx="50"
                                    cy="50"
                                    r={ringRadius}
                                    fill="transparent"
                                    stroke={item.color}
                                    strokeWidth={isActive ? '10.5' : '8.5'}
                                    strokeDasharray={`${segLen} ${ringCircumference}`}
                                    strokeDashoffset={-offset}
                                    transform="rotate(-90 50 50)"
                                    strokeLinecap="butt"
                                    style={{
                                      transition: 'stroke-width 0.18s ease, opacity 0.18s ease',
                                      opacity:
                                        (hoveredModelName || selectedModelFilter !== 'all') &&
                                        !isActive
                                          ? 0.3
                                          : 1,
                                      cursor: 'pointer'
                                    }}
                                    onMouseEnter={() => setHoveredModelName(item.name)}
                                    onMouseLeave={() => setHoveredModelName(null)}
                                    onClick={() =>
                                      setSelectedModelFilter((prev) =>
                                        prev === item.name ? 'all' : item.name
                                      )
                                    }
                                  />
                                )
                              })}
                            </svg>
                          </div>

                          {activeHoveredModel && (
                            <div className="logs-spotlight-meta">
                              <div className="logs-spotlight-model">
                                <span
                                  className="logs-model-dot"
                                  style={{ backgroundColor: activeHoveredModel.color }}
                                />
                                <span
                                  className="logs-spotlight-name"
                                  title={activeHoveredModel.name}
                                >
                                  {activeHoveredModel.name}
                                </span>
                              </div>
                              <div className="logs-spotlight-pct">
                                {activeHoveredModel.percentage.toFixed(1)}%
                              </div>
                              <div className="logs-spotlight-stats">
                                <span>
                                  <strong>{formatCompactNumber(activeHoveredModel.total)}</strong>{' '}
                                  tks
                                </span>
                                <span>
                                  <strong>{activeHoveredModel.calls}</strong> 次调用
                                </span>
                                <span>
                                  均{' '}
                                  <strong>
                                    {formatCompactNumber(activeHoveredModel.avgPerCall)}
                                  </strong>
                                  /次
                                </span>
                              </div>
                            </div>
                          )}
                        </div>

                        <div className="logs-model-list">
                          {modelDistribution.map((item, idx) => {
                            const isSelected = selectedModelFilter === item.name
                            return (
                              <button
                                type="button"
                                key={`legend-${idx}`}
                                aria-pressed={isSelected}
                                className={`logs-model-row ${isSelected ? 'is-selected' : ''}`}
                                onMouseEnter={() => setHoveredModelName(item.name)}
                                onMouseLeave={() => setHoveredModelName(null)}
                                onClick={() =>
                                  setSelectedModelFilter((prev) =>
                                    prev === item.name ? 'all' : item.name
                                  )
                                }
                                title={`点击聚焦查看 ${item.name} 的消耗数据`}
                              >
                                <div className="logs-model-row-top">
                                  <div className="logs-model-identity">
                                    <span
                                      className="logs-model-dot"
                                      style={{ backgroundColor: item.color }}
                                    />
                                    <span className="logs-model-name" title={item.name}>
                                      {item.name}
                                    </span>
                                  </div>
                                  <div className="logs-model-right">
                                    <span className="logs-model-tokens">
                                      {formatCompactNumber(item.total)} tks
                                    </span>
                                    <span className="logs-model-pct">
                                      {item.percentage.toFixed(1)}%
                                    </span>
                                  </div>
                                </div>
                                <div className="logs-model-bar-row">
                                  <div className="logs-model-bar-track" aria-hidden="true">
                                    <div
                                      className="logs-model-bar-fill"
                                      style={{
                                        width: `${Math.max(item.percentage, 3)}%`,
                                        backgroundColor: item.color
                                      }}
                                    />
                                  </div>
                                  <span className="logs-model-calls-meta">{item.calls} 次</span>
                                </div>
                              </button>
                            )
                          })}
                        </div>
                      </div>
                    ) : (
                      <div className="logs-panel-empty">该时间段内暂无大模型占比数据</div>
                    )}
                  </article>
                </section>

                {/* ── 3. GitHub 风格周期活跃度热力图 ── */}
                <section className="logs-activity-section" aria-label="周期活跃度热力图">
                  {(() => {
                    const inspectedDay =
                      (hoveredDayKey
                        ? activityHeatmap.cells.find((c) => c.key === hoveredDayKey)
                        : null) ||
                      activityHeatmap.peakCell ||
                      activityHeatmap.latestCell
                    const isShowingHover = Boolean(hoveredDayKey)
                    const isShowingPeak =
                      !isShowingHover &&
                      Boolean(activityHeatmap.peakCell) &&
                      inspectedDay?.key === activityHeatmap.peakCell?.key

                    return (
                      <article className="logs-panel logs-activity-card">
                        <div className="logs-activity-header">
                          <div className="logs-activity-title-group">
                            <span className="logs-activity-icon" aria-hidden="true">
                              <Calendar size={15} strokeWidth={2} />
                            </span>
                            <h2 className="logs-activity-title">活跃度</h2>
                            <span className="logs-activity-span">
                              {activityHeatmap.totalDays} 天全景
                            </span>
                          </div>

                          <div className="logs-activity-header-right">
                            <div
                              className="logs-mode-switch"
                              role="group"
                              aria-label="活跃度统计周期"
                            >
                              <button
                                type="button"
                                aria-pressed={activityWeeks === 13}
                                className={`logs-mode-btn ${activityWeeks === 13 ? 'is-active' : ''}`}
                                onClick={() => setActivityWeeks(13)}
                              >
                                91 天
                              </button>
                              <button
                                type="button"
                                aria-pressed={activityWeeks === 26}
                                className={`logs-mode-btn ${activityWeeks === 26 ? 'is-active' : ''}`}
                                onClick={() => setActivityWeeks(26)}
                              >
                                182 天
                              </button>
                            </div>

                            <span
                              className={`logs-streak-pill ${activityHeatmap.streakDays > 0 ? 'is-active' : ''}`}
                            >
                              <Flame size={13} strokeWidth={2.2} aria-hidden="true" />
                              <span>
                                {activityHeatmap.streakDays > 0
                                  ? `连续 ${activityHeatmap.streakDays} 天`
                                  : '今日待开启'}
                              </span>
                            </span>
                          </div>
                        </div>

                        <div className="logs-activity-body">
                          <div
                            className={`logs-heatmap-pane ${activityWeeks === 13 ? 'is-compact-span' : 'is-wide-span'}`}
                          >
                            <div
                              className="logs-heatmap-months"
                              style={{
                                gridTemplateColumns: `repeat(${activityHeatmap.weeks}, var(--hm-tile))`
                              }}
                              aria-hidden="true"
                            >
                              {activityHeatmap.monthLabels.map((m) => (
                                <span
                                  key={`${m.col}-${m.label}`}
                                  className="logs-heatmap-month-label"
                                  style={{ gridColumnStart: m.col + 1 }}
                                >
                                  {m.label}
                                </span>
                              ))}
                            </div>

                            <div
                              className="logs-heatmap-grid"
                              role="grid"
                              aria-label={`近 ${activityHeatmap.totalDays} 天每日 Token 消耗热力图`}
                              onMouseLeave={() => setHoveredDayKey(null)}
                            >
                              {activityHeatmap.cells.map((cell) => {
                                const isFocused = hoveredDayKey === cell.key
                                return (
                                  <button
                                    key={cell.key}
                                    type="button"
                                    className={`logs-heatmap-cell lv-${cell.level} ${cell.isToday ? 'is-today' : ''} ${isFocused ? 'is-focused' : ''}`}
                                    aria-label={`${cell.fullDate}：${cell.tokens.toLocaleString()} tokens，${cell.calls} 次调用`}
                                    title={`${cell.fullDate} · ${formatCompactNumber(cell.tokens)} tks · ${cell.calls} 次调用`}
                                    onMouseEnter={() => setHoveredDayKey(cell.key)}
                                    onFocus={() => setHoveredDayKey(cell.key)}
                                    onBlur={() => setHoveredDayKey(null)}
                                  />
                                )
                              })}
                            </div>
                          </div>

                          <div className="logs-activity-divider" aria-hidden="true" />

                          <div className="logs-activity-summary">
                            <div className="logs-activity-total-block">
                              <span className="logs-activity-kicker">
                                {activityHeatmap.weeks}周累计活跃
                              </span>
                              <div className="logs-activity-total-row">
                                <strong className="logs-activity-total-num">
                                  {formatCompactNumber(activityHeatmap.totalTokens)}
                                </strong>
                                <span className="logs-activity-total-unit">Tokens</span>
                              </div>
                            </div>

                            <div className="logs-activity-stat-row">
                              <span className="logs-activity-stat-label">活跃天数</span>
                              <span className="logs-activity-stat-val">
                                <strong>{activityHeatmap.activeDays}</strong>
                                <span>({activityHeatmap.activeRate}%)</span>
                              </span>
                            </div>

                            <div className="logs-activity-day-inspect">
                              {inspectedDay ? (
                                <>
                                  <div className="logs-activity-day-left">
                                    <span className="logs-activity-day-date">
                                      {inspectedDay.shortDate}
                                    </span>
                                    <span className="logs-activity-day-hint">
                                      {isShowingHover
                                        ? `${inspectedDay.calls} 次`
                                        : isShowingPeak
                                          ? '峰值日'
                                          : '今日'}
                                    </span>
                                  </div>
                                  <strong className="logs-activity-day-tokens">
                                    {inspectedDay.tokens > 0
                                      ? formatCompactNumber(inspectedDay.tokens)
                                      : '0'}
                                  </strong>
                                </>
                              ) : (
                                <span className="logs-activity-day-hint">暂无记录</span>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="logs-activity-footer">
                          <div className="logs-heatmap-legend" aria-hidden="true">
                            <span>少</span>
                            <span className="logs-legend-tile lv-0" />
                            <span className="logs-legend-tile lv-1" />
                            <span className="logs-legend-tile lv-2" />
                            <span className="logs-legend-tile lv-3" />
                            <span className="logs-legend-tile lv-4" />
                            <span>多</span>
                          </div>
                          <span className="logs-activity-footnote">
                            {selectedModelFilter !== 'all'
                              ? `聚焦模型 · ${selectedModelFilter}`
                              : '连续周期沉淀'}
                          </span>
                        </div>
                      </article>
                    )
                  })()}
                </section>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
