import React, { useState, useMemo, useCallback, useEffect, useId } from 'react'
import {
  FileCode2,
  RotateCcw,
  Check,
  Eye,
  ChevronDown,
  ChevronRight
} from 'lucide-react'
import { FileIcon } from './FileIcon'
import { FileDiffDrawer, type FileChangeItem } from './FileDiffModal'
import './FileChangesCard.css'

const COLLAPSE_THRESHOLD = 4

export interface FileChangesCardProps {
  changes: FileChangeItem[]
  onRevertSuccess?: (revertedPaths: string[]) => void | Promise<void>
}

function splitFilePath(change: FileChangeItem): { fileName: string; dirPath: string } {
  const raw = (change.relativePath || change.fileName || change.filePath || '').replace(/\\/g, '/')
  const lastSlash = raw.lastIndexOf('/')
  if (lastSlash === -1) {
    return { fileName: raw, dirPath: '' }
  }
  return {
    fileName: raw.slice(lastSlash + 1) || raw,
    dirPath: raw.slice(0, lastSlash)
  }
}

function summarizeFileExtensions(changes: FileChangeItem[]): string {
  const counts = new Map<string, number>()
  for (const item of changes) {
    const { fileName } = splitFilePath(item)
    const dotIndex = fileName.lastIndexOf('.')
    const ext = dotIndex > 0 ? fileName.slice(dotIndex).toLowerCase() : '其他'
    counts.set(ext, (counts.get(ext) || 0) + 1)
  }
  const top = [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([ext, count]) => `${count} 个 ${ext}`)
  const remainingTypes = counts.size - top.length
  return remainingTypes > 0 ? `${top.join(' · ')} 等` : top.join(' · ')
}

export function FileChangesCard({
  changes,
  onRevertSuccess
}: FileChangesCardProps): React.JSX.Element | null {
  const listId = useId()
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [drawerIndex, setDrawerIndex] = useState(0)
  const [localRevertedPaths, setRevertedPaths] = useState<Set<string>>(new Set())
  const [revertingAll, setRevertingAll] = useState(false)

  // [Diff Review] 过滤有效文件变更：必须包含代码增删或属于新建文件
  const validChanges = useMemo(() => {
    if (!Array.isArray(changes)) return []
    return changes.filter(
      (c) => Boolean(c?.filePath) && (c.additions > 0 || c.deletions > 0 || c.wasCreated)
    )
  }, [changes])

  const shouldDefaultCollapse = validChanges.length > COLLAPSE_THRESHOLD
  const [manualExpanded, setManualExpanded] = useState<boolean | null>(null)
  const isExpanded = manualExpanded ?? !shouldDefaultCollapse

  // 如果文件数回落到阈值以内，重置手动折叠记录以保持自然状态
  useEffect(() => {
    if (validChanges.length <= COLLAPSE_THRESHOLD && manualExpanded === false) {
      setManualExpanded(null)
    }
  }, [validChanges.length, manualExpanded])

  const revertedPaths = useMemo(
    () =>
      new Set([
        ...localRevertedPaths,
        ...changes.filter((change) => change.reverted).map((change) => change.filePath)
      ]),
    [changes, localRevertedPaths]
  )

  const { totalAdditions, totalDeletions, addRatio } = useMemo(() => {
    let additions = 0
    let deletions = 0
    for (const item of validChanges) {
      additions += item.additions || 0
      deletions += item.deletions || 0
    }
    const total = additions + deletions
    return {
      totalAdditions: additions,
      totalDeletions: deletions,
      addRatio: total > 0 ? Math.round((additions / total) * 100) : 50
    }
  }, [validChanges])

  const extensionSummary = useMemo(
    () => summarizeFileExtensions(validChanges),
    [validChanges]
  )

  const previewItems = useMemo(() => validChanges.slice(0, 3), [validChanges])

  const allReverted = useMemo(() => {
    return (
      validChanges.length > 0 &&
      validChanges.every((item) => revertedPaths.has(item.filePath))
    )
  }, [validChanges, revertedPaths])

  const handleToggleExpand = useCallback(() => {
    setManualExpanded((prev) => !(prev ?? !shouldDefaultCollapse))
  }, [shouldDefaultCollapse])

  // 撤销全部文件
  const handleRevertAll = useCallback(async () => {
    if (revertingAll || allReverted || !window.api?.revertFileChanges) return
    const pendingChanges = validChanges.filter(
      (item) => !revertedPaths.has(item.filePath)
    )
    if (pendingChanges.length === 0) return

    setRevertingAll(true)
    try {
      const res = await window.api.revertFileChanges(pendingChanges)
      if (res.success) {
        setRevertedPaths((prev) => {
          const next = new Set(prev)
          for (const item of pendingChanges) {
            next.add(item.filePath)
          }
          return next
        })
        await onRevertSuccess?.(pendingChanges.map((item) => item.filePath))
      }
    } catch (err) {
      console.error('[FileChangesCard] 全部撤销失败:', err)
    } finally {
      setRevertingAll(false)
    }
  }, [revertingAll, allReverted, validChanges, revertedPaths, onRevertSuccess])

  // 撤销单个文件
  const handleRevertSingle = useCallback(
    async (targetChange: FileChangeItem) => {
      if (
        revertedPaths.has(targetChange.filePath) ||
        !window.api?.revertFileChanges
      )
        return

      try {
        const res = await window.api.revertFileChanges([targetChange])
        if (res.success) {
          setRevertedPaths((prev) => new Set(prev).add(targetChange.filePath))
          await onRevertSuccess?.([targetChange.filePath])
        }
      } catch (err) {
        console.error('[FileChangesCard] 单文件撤销失败:', err)
      }
    },
    [revertedPaths, onRevertSuccess]
  )

  const handleOpenReview = useCallback((index: number = 0) => {
    setDrawerIndex(index)
    setDrawerOpen(true)
  }, [])

  const handleToggleReview = useCallback(() => {
    setDrawerOpen((prev) => !prev)
  }, [])

  if (validChanges.length === 0) return null

  return (
    <>
      <section
        className={`file-changes-card ${isExpanded ? 'is-expanded' : 'is-collapsed'}`}
        aria-label={`文件修改记录，共 ${validChanges.length} 个文件`}
      >
        {/* Header 区域 */}
        <header className="file-changes-header">
          <button
            type="button"
            className="file-changes-header-toggle"
            onClick={handleToggleExpand}
            aria-expanded={isExpanded}
            aria-controls={listId}
            title={isExpanded ? '收起文件列表' : '展开文件列表'}
          >
            <span className="file-changes-badge-icon" aria-hidden="true">
              <FileCode2 size={17} strokeWidth={2} />
            </span>
            <span className="file-changes-title-group">
              <span className="file-changes-title-row">
                <span className="file-changes-title">
                  已编辑 <span className="tabular-nums">{validChanges.length}</span> 个文件
                </span>
                <ChevronDown
                  size={15}
                  strokeWidth={2.1}
                  className={`file-changes-chevron ${isExpanded ? 'is-open' : ''}`}
                  aria-hidden="true"
                />
              </span>
              <span className="file-changes-meta-row">
                <span className="file-changes-stats">
                  <span className="stat-add">+{totalAdditions}</span>
                  <span className="stat-del">-{totalDeletions}</span>
                </span>
                {totalAdditions + totalDeletions > 0 && (
                  <span className="file-changes-delta-bar" aria-hidden="true">
                    <span
                      className="file-changes-delta-bar-add"
                      style={{ width: `${addRatio}%` }}
                    />
                  </span>
                )}
              </span>
            </span>
          </button>

          <div className="file-changes-header-actions">
            <button
              type="button"
              className={`file-changes-btn btn-revert ${allReverted ? 'is-reverted' : ''}`}
              onClick={handleRevertAll}
              disabled={allReverted || revertingAll}
              title={allReverted ? '所有修改已撤销' : '撤销本轮所有文件变更'}
            >
              {allReverted ? (
                <>
                  <Check size={13} strokeWidth={2.4} aria-hidden="true" />
                  <span>已撤销</span>
                </>
              ) : (
                <>
                  <RotateCcw size={13} strokeWidth={2} aria-hidden="true" />
                  <span>{revertingAll ? '撤销中...' : '撤销'}</span>
                </>
              )}
            </button>

            <button
              type="button"
              className={`file-changes-btn btn-review ${drawerOpen ? 'is-active' : ''}`}
              onClick={drawerOpen ? handleToggleReview : () => handleOpenReview(0)}
              title={drawerOpen ? '关闭右侧差异审核面板' : '在右侧弹出逐行差异审核'}
            >
              <Eye size={14} strokeWidth={2} aria-hidden="true" />
              <span>{drawerOpen ? '收起审核' : '审核'}</span>
            </button>
          </div>
        </header>

        {/* 收起态紧凑摘要条 */}
        {!isExpanded && (
          <button
            type="button"
            className="file-changes-collapsed-bar"
            onClick={handleToggleExpand}
            aria-expanded={false}
            aria-controls={listId}
          >
            <span className="file-changes-collapsed-preview">
              <span className="file-changes-icon-stack" aria-hidden="true">
                {previewItems.map((item) => (
                  <span key={item.filePath} className="file-changes-icon-chip">
                    <FileIcon
                      fileName={item.relativePath || item.fileName || item.filePath}
                      size={14}
                    />
                  </span>
                ))}
              </span>
              <span className="file-changes-collapsed-summary">
                {extensionSummary}
              </span>
            </span>
            <span className="file-changes-collapsed-action">
              <span>展开 {validChanges.length} 个文件</span>
              <ChevronDown size={14} strokeWidth={2.1} aria-hidden="true" />
            </span>
          </button>
        )}

        {/* 展开态平滑折叠容器 */}
        <div
          id={listId}
          className={`file-changes-collapse-region ${isExpanded ? 'is-open' : ''}`}
          aria-hidden={!isExpanded}
        >
          <div className="file-changes-collapse-inner">
            <div className={`file-changes-list ${validChanges.length > 7 ? 'is-scrollable' : ''}`}>
              {validChanges.map((item, index) => {
                const isItemReverted = revertedPaths.has(item.filePath)
                const isViewing = drawerOpen && drawerIndex === index
                const { fileName, dirPath } = splitFilePath(item)
                return (
                  <button
                    key={item.filePath}
                    type="button"
                    tabIndex={isExpanded ? 0 : -1}
                    className={`file-changes-item ${isItemReverted ? 'is-item-reverted' : ''} ${isViewing ? 'is-viewing' : ''}`}
                    onClick={() => handleOpenReview(index)}
                    title={`在右侧审核: ${item.relativePath || item.filePath}`}
                  >
                    <span className="file-changes-item-left">
                      <FileIcon
                        fileName={item.relativePath || item.fileName || item.filePath}
                        size={16}
                        className="file-item-icon"
                      />
                      <span className="file-item-identity">
                        <span className="file-item-name">{fileName}</span>
                        {dirPath && <span className="file-item-dir">{dirPath}</span>}
                      </span>
                      {item.wasCreated && !isItemReverted && (
                        <span className="file-item-created-tag">新建</span>
                      )}
                      {item.subtaskTitle && (
                        <span
                          className="file-item-subtask-tag"
                          title={`由子任务「${item.subtaskTitle}」修改${item.agentId ? ` (${item.agentId})` : ''}`}
                        >
                          {item.subtaskTitle}
                        </span>
                      )}
                      {isItemReverted && (
                        <span className="file-item-reverted-tag">已撤销</span>
                      )}
                    </span>

                    <span className="file-changes-item-right">
                      <span className="item-stat-add">+{item.additions}</span>
                      <span className="item-stat-del">-{item.deletions}</span>
                      <ChevronRight
                        size={14}
                        strokeWidth={2}
                        className="file-item-arrow"
                        aria-hidden="true"
                      />
                    </span>
                  </button>
                )
              })}
            </div>

            {shouldDefaultCollapse && (
              <button
                type="button"
                tabIndex={isExpanded ? 0 : -1}
                className="file-changes-footer-collapse"
                onClick={handleToggleExpand}
              >
                <span>收起文件列表</span>
                <ChevronDown
                  size={14}
                  strokeWidth={2.1}
                  className="file-changes-chevron is-open"
                  aria-hidden="true"
                />
              </button>
            )}
          </div>
        </div>
      </section>

      {/* 右侧抽屉式 Diff 审核面板 */}
      {drawerOpen && (
        <FileDiffDrawer
          changes={validChanges}
          initialIndex={drawerIndex}
          revertedPaths={revertedPaths}
          onClose={() => setDrawerOpen(false)}
          onRevertFile={handleRevertSingle}
        />
      )}
    </>
  )
}
