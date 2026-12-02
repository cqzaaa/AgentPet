import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronDown, Cpu, Search, SlidersHorizontal, Sparkles, X } from 'lucide-react'
import type { ClarificationOption, ModelReasoningOptions } from '../../../preload/agent-model-types'
import './ModelStrengthCapsule.css'

interface ReasoningEffortSelectProps {
  model?: ModelReasoningOptions
  value?: string
  onChange: (value?: string) => void
}

export function ReasoningEffortSelect({
  model,
  value,
  onChange
}: ReasoningEffortSelectProps): React.JSX.Element | null {
  const efforts = model?.reasoningEfforts
  if (!efforts?.length) return null
  const selected = efforts.find((effort) => effort.value === value)
  const defaultEffort = model?.defaultReasoningEffort

  return (
    <select
      aria-label="推理强度"
      title={selected?.description}
      value={selected?.value || ''}
      onChange={(event) => onChange(event.target.value || undefined)}
    >
      <option value="">{defaultEffort ? `默认（${defaultEffort}）` : '默认'}</option>
      {efforts.map((effort) => (
        <option key={effort.value} value={effort.value} title={effort.description}>
          {effort.value}
        </option>
      ))}
    </select>
  )
}

interface ModelStrengthCapsuleProps {
  agentId?: string
  options: ClarificationOption[]
  selectedValue: string
  reasoningEffort?: string
  onChange: (model: string, effort?: string) => void
}

interface FormattedModelOption {
  option: ClarificationOption
  title: string
  subtitle: string
  description: string
  searchText: string
}

interface MenuLayout {
  top?: number
  bottom?: number
  left: number
  width: number
  maxHeight: number
  placement: 'top' | 'bottom'
}

const AGENT_BADGE_MAP: Record<string, { label: string; kind: 'internal' | 'external' }> = {
  agentpet: { label: 'AgentPet 内置子代理', kind: 'internal' },
  'claude-code': { label: 'Claude Code CLI', kind: 'external' },
  codex: { label: 'Codex CLI', kind: 'external' },
  antigravity: { label: 'Antigravity CLI', kind: 'external' },
  openclaw: { label: 'OpenClaw ACP', kind: 'external' }
}

function cleanModelValueForDisplay(rawValue: string): string {
  const trimmed = rawValue.trim()
  if (trimmed.startsWith('profile:')) {
    const sepIndex = trimmed.indexOf('::')
    if (sepIndex > 0) {
      return trimmed.slice(sepIndex + 2).trim() || trimmed
    }
  }
  return trimmed
}

function formatModelOption(option: ClarificationOption): FormattedModelOption {
  const rawLabel = (option.label || '').trim()
  const rawValue = (option.value || '').trim()
  const displayId = cleanModelValueForDisplay(rawValue)
  let title = rawLabel || displayId

  // 防御性清洗：部分 CLI 会将 "model-id  Human Name" 拼在 label 里，拆离重复 ID 前缀
  if (rawValue && title.startsWith(rawValue) && title.length > rawValue.length) {
    const rest = title.slice(rawValue.length).trim()
    if (rest && /^[\s\-–—:|]+/.test(title.slice(rawValue.length))) {
      title = rest.replace(/^[-–—:|]+\s*/, '').trim() || displayId
    }
  } else if (displayId && title.startsWith(displayId) && title.length > displayId.length) {
    const rest = title.slice(displayId.length).trim()
    if (rest && /^[\s\-–—:|]+/.test(title.slice(displayId.length))) {
      title = rest.replace(/^[-–—:|]+\s*/, '').trim() || displayId
    }
  }

  const subtitle = title.toLowerCase() === displayId.toLowerCase() ? '' : displayId
  const description = (option.description || '').trim()

  return {
    option,
    title,
    subtitle,
    description,
    searchText: `${title} ${displayId} ${rawValue} ${description}`.toLowerCase()
  }
}

function formatEffortLabel(effort: string): string {
  const normalized = effort.trim().toLowerCase()
  const labels: Record<string, string> = {
    minimal: '极低',
    low: '低',
    medium: '中',
    high: '高',
    xhigh: '极高',
    max: '最高'
  }
  return labels[normalized] ? `${labels[normalized]} (${effort})` : effort
}

export function ModelStrengthCapsule({
  agentId,
  options,
  selectedValue,
  reasoningEffort,
  onChange
}: ModelStrengthCapsuleProps): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [highlightedIndex, setHighlightedIndex] = useState(0)
  const [menuLayout, setMenuLayout] = useState<MenuLayout | null>(null)

  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)
  const searchInputRef = useRef<HTMLInputElement | null>(null)
  const listRef = useRef<HTMLDivElement | null>(null)

  const formattedOptions = useMemo(
    () => options.map(formatModelOption),
    [options]
  )

  const activeEntry = useMemo(
    () => formattedOptions.find((entry) => entry.option.value === selectedValue),
    [formattedOptions, selectedValue]
  )
  const activeModel = activeEntry?.option

  const showSearch = formattedOptions.length > 5

  const filteredOptions = useMemo(() => {
    const keyword = query.trim().toLowerCase()
    if (!keyword) return formattedOptions
    return formattedOptions.filter((entry) => entry.searchText.includes(keyword))
  }, [formattedOptions, query])

  const agentBadge = agentId
    ? AGENT_BADGE_MAP[agentId] || { label: agentId, kind: 'external' as const }
    : null

  const updateMenuLayout = (): void => {
    const trigger = triggerRef.current
    if (!trigger) return
    const rect = trigger.getBoundingClientRect()
    const viewportHeight = window.innerHeight
    const viewportWidth = window.innerWidth
    const spaceAbove = rect.top - 12
    const spaceBelow = viewportHeight - rect.bottom - 12
    const preferTop = spaceAbove >= 220 || spaceAbove > spaceBelow
    const availableSpace = Math.max(120, preferTop ? spaceAbove : spaceBelow)
    const maxHeight = Math.min(280, availableSpace - 6)
    const width = Math.min(Math.max(rect.width, 240), viewportWidth - 24)
    const left = Math.max(12, Math.min(rect.left, viewportWidth - width - 12))

    if (preferTop) {
      setMenuLayout({
        bottom: viewportHeight - rect.top + 6,
        left,
        width,
        maxHeight,
        placement: 'top'
      })
    } else {
      setMenuLayout({
        top: rect.bottom + 6,
        left,
        width,
        maxHeight,
        placement: 'bottom'
      })
    }
  }

  useEffect(() => {
    if (!open) return
    updateMenuLayout()
    const selectedIdx = filteredOptions.findIndex((entry) => entry.option.value === selectedValue)
    setHighlightedIndex(selectedIdx >= 0 ? selectedIdx : 0)

    const rafId = requestAnimationFrame(() => {
      if (showSearch) {
        searchInputRef.current?.focus()
      }
      const selectedButton = listRef.current?.querySelector<HTMLButtonElement>('[data-selected="true"]')
      selectedButton?.scrollIntoView({ block: 'nearest' })
    })

    const handlePointerDown = (event: MouseEvent): void => {
      const target = event.target as Node | null
      if (!target) return
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return
      setOpen(false)
    }

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault()
        setOpen(false)
        triggerRef.current?.focus()
      }
    }

    const handleViewportChange = (): void => updateMenuLayout()

    document.addEventListener('mousedown', handlePointerDown, true)
    document.addEventListener('keydown', handleKeyDown)
    window.addEventListener('resize', handleViewportChange)
    window.addEventListener('scroll', handleViewportChange, true)

    return () => {
      cancelAnimationFrame(rafId)
      document.removeEventListener('mousedown', handlePointerDown, true)
      document.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener('resize', handleViewportChange)
      window.removeEventListener('scroll', handleViewportChange, true)
    }
  }, [open, showSearch])

  useEffect(() => {
    if (!open) {
      setQuery('')
      return
    }
    setHighlightedIndex((current) => {
      if (filteredOptions.length === 0) return 0
      return Math.min(current, filteredOptions.length - 1)
    })
  }, [filteredOptions.length, open])

  useEffect(() => {
    if (!open) return
    const highlightedButton = listRef.current?.querySelector<HTMLButtonElement>('[data-highlighted="true"]')
    highlightedButton?.scrollIntoView({ block: 'nearest' })
  }, [highlightedIndex, open])

  const selectModel = (option: ClarificationOption): void => {
    const keepsEffort =
      reasoningEffort && option.reasoningEfforts?.some((effort) => effort.value === reasoningEffort)
    onChange(option.value, keepsEffort ? reasoningEffort : undefined)
    setOpen(false)
    triggerRef.current?.focus()
  }

  const handleMenuKeyDown = (event: React.KeyboardEvent): void => {
    if (!filteredOptions.length) return
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setHighlightedIndex((index) => (index + 1) % filteredOptions.length)
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setHighlightedIndex((index) => (index - 1 + filteredOptions.length) % filteredOptions.length)
    } else if (event.key === 'Enter') {
      event.preventDefault()
      const entry = filteredOptions[highlightedIndex]
      if (entry) selectModel(entry.option)
    }
  }

  const efforts = activeModel?.reasoningEfforts || []

  return (
    <div className="taste-model-capsule-container">
      {agentBadge && (
        <div className="msc-header">
          <span className={`msc-agent-badge is-${agentBadge.kind}`}>
            {agentBadge.kind === 'internal' ? (
              <Sparkles size={12} strokeWidth={2.2} aria-hidden="true" />
            ) : (
              <Cpu size={12} strokeWidth={2.2} aria-hidden="true" />
            )}
            <span>{agentBadge.label}</span>
          </span>
          <span className="msc-count">{formattedOptions.length} 个可用模型</span>
        </div>
      )}

      <div className="msc-field">
        <span className="msc-field-label">模型</span>
        <button
          ref={triggerRef}
          type="button"
          className={`msc-trigger ${open ? 'is-open' : ''}`}
          aria-haspopup="listbox"
          aria-expanded={open}
          title={activeEntry?.description || activeEntry?.title}
          onClick={() => setOpen((current) => !current)}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown' || event.key === 'Enter' || event.key === ' ') {
              event.preventDefault()
              setOpen(true)
            }
          }}
        >
          <span className="msc-trigger-content">
            {activeEntry ? (
              <>
                <span className="msc-trigger-title">{activeEntry.title}</span>
                {(activeEntry.description || activeEntry.subtitle) && (
                  <span className="msc-trigger-meta">
                    {activeEntry.description || activeEntry.subtitle}
                  </span>
                )}
              </>
            ) : (
              <span className="msc-trigger-placeholder">请选择模型</span>
            )}
          </span>
          <ChevronDown
            size={15}
            strokeWidth={2.2}
            className={`msc-trigger-chevron ${open ? 'is-open' : ''}`}
            aria-hidden="true"
          />
        </button>
      </div>

      {efforts.length > 0 && (
        <div className="msc-field is-efforts">
          <span className="msc-field-label">
            <SlidersHorizontal size={12} strokeWidth={2.1} aria-hidden="true" />
            <span>推理强度</span>
          </span>
          <div className="msc-effort-pills" role="radiogroup" aria-label="推理强度">
            <button
              type="button"
              role="radio"
              aria-checked={!reasoningEffort}
              className={`msc-effort-pill ${!reasoningEffort ? 'is-selected' : ''}`}
              onClick={() => onChange(selectedValue, undefined)}
            >
              {activeModel?.defaultReasoningEffort
                ? `默认 (${activeModel.defaultReasoningEffort})`
                : '默认'}
            </button>
            {efforts.map((effort) => {
              const isSelected = reasoningEffort === effort.value
              return (
                <button
                  key={effort.value}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  title={effort.description}
                  className={`msc-effort-pill ${isSelected ? 'is-selected' : ''}`}
                  onClick={() => onChange(selectedValue, effort.value)}
                >
                  {formatEffortLabel(effort.value)}
                </button>
              )
            })}
          </div>
        </div>
      )}

      {open && menuLayout && createPortal(
        <div
          ref={menuRef}
          className={`msc-menu is-${menuLayout.placement}`}
          style={{
            top: menuLayout.top !== undefined ? `${menuLayout.top}px` : undefined,
            bottom: menuLayout.bottom !== undefined ? `${menuLayout.bottom}px` : undefined,
            left: `${menuLayout.left}px`,
            width: `${menuLayout.width}px`,
            maxHeight: `${menuLayout.maxHeight}px`
          }}
          onKeyDown={handleMenuKeyDown}
        >
          {showSearch && (
            <div className="msc-menu-search">
              <Search size={13} strokeWidth={2.2} className="msc-menu-search-icon" aria-hidden="true" />
              <input
                ref={searchInputRef}
                type="text"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="筛选模型名称或 ID..."
                aria-label="筛选模型"
              />
              {query && (
                <button
                  type="button"
                  className="msc-menu-search-clear"
                  aria-label="清除搜索"
                  onClick={() => {
                    setQuery('')
                    searchInputRef.current?.focus()
                  }}
                >
                  <X size={12} strokeWidth={2.2} />
                </button>
              )}
            </div>
          )}

          <div ref={listRef} className="msc-menu-list" role="listbox" aria-label="可选模型列表">
            {filteredOptions.length === 0 ? (
              <div className="msc-menu-empty">没有匹配的模型</div>
            ) : (
              filteredOptions.map((entry, index) => {
                const isSelected = entry.option.value === selectedValue
                const isHighlighted = index === highlightedIndex
                return (
                  <button
                    key={entry.option.value}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    data-selected={isSelected ? 'true' : undefined}
                    data-highlighted={isHighlighted ? 'true' : undefined}
                    className={`msc-menu-option ${isSelected ? 'is-selected' : ''} ${isHighlighted ? 'is-highlighted' : ''}`}
                    onMouseEnter={() => setHighlightedIndex(index)}
                    onClick={() => selectModel(entry.option)}
                  >
                    <span className="msc-menu-option-main">
                      <span className="msc-menu-option-row">
                        <span className="msc-menu-option-title">{entry.title}</span>
                        {entry.description && (
                          <span className="msc-menu-option-tag">{entry.description}</span>
                        )}
                      </span>
                      {entry.subtitle && (
                        <span className="msc-menu-option-id">{entry.subtitle}</span>
                      )}
                    </span>
                    <span className="msc-menu-option-check" aria-hidden="true">
                      {isSelected ? <Check size={14} strokeWidth={2.6} /> : null}
                    </span>
                  </button>
                )
              })
            )}
          </div>
        </div>,
        document.body
      )}
    </div>
  )
}
