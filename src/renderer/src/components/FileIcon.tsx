import React from 'react'

export interface FileIconProps extends React.SVGProps<SVGSVGElement> {
  fileName?: string
  fileType?: string
  size?: number
  className?: string
  style?: React.CSSProperties
}

/**
 * 16x16 像素网格原生对齐的高清矢量文件图标组件
 * 所有几何路径与线宽（>= 1.25px）针对 14px–20px 桌面高密列表优化，避免子像素模糊与锯齿。
 */
export function FileIcon({
  fileName = '',
  fileType = '',
  size = 16,
  className = '',
  style,
  ...rest
}: FileIconProps): React.JSX.Element {
  let ext = ''
  if (fileName) {
    const parts = fileName.split(/[\\/]/).pop()?.split('.') || []
    if (parts.length > 1) {
      ext = parts.pop()?.toLowerCase() || ''
    }
  }
  if (!ext && fileType) {
    ext = fileType.replace(/^\./, '').toLowerCase().trim()
  }

  const combinedClass = `app-file-icon ${className}`.trim()
  const baseProps: React.SVGProps<SVGSVGElement> = {
    width: size,
    height: size,
    viewBox: '0 0 16 16',
    fill: 'none',
    className: combinedClass,
    style: {
      display: 'inline-block',
      verticalAlign: 'middle',
      flexShrink: 0,
      ...style
    },
    'aria-hidden': true,
    ...rest
  }

  // 1. React (TSX / JSX) — 高清 16px 原子轨道，线宽 1.25px 无发虚透明度
  if (['tsx', 'jsx'].includes(ext)) {
    const color = ext === 'tsx' ? '#0ea5e9' : '#06b6d4'
    return (
      <svg {...baseProps}>
        <ellipse cx="8" cy="8" rx="6.25" ry="2.45" stroke={color} strokeWidth="1.25" />
        <ellipse
          cx="8"
          cy="8"
          rx="6.25"
          ry="2.45"
          stroke={color}
          strokeWidth="1.25"
          transform="rotate(60 8 8)"
        />
        <ellipse
          cx="8"
          cy="8"
          rx="6.25"
          ry="2.45"
          stroke={color}
          strokeWidth="1.25"
          transform="rotate(120 8 8)"
        />
        <circle cx="8" cy="8" r="1.45" fill={color} />
      </svg>
    )
  }

  // 2. TypeScript — 16px 像素对齐圆角蓝标 + 锐利 TS 笔画
  if (['ts', 'mts', 'cts'].includes(ext)) {
    return (
      <svg {...baseProps}>
        <rect x="1.5" y="1.5" width="13" height="13" rx="2.5" fill="#2f74c0" />
        <path
          d="M3.75 6.25H7.75M5.75 6.25V11.5"
          stroke="#ffffff"
          strokeWidth="1.45"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M12.1 6.75C11.75 6.35 11.2 6.15 10.6 6.15C9.75 6.15 9.2 6.6 9.2 7.25C9.2 7.95 9.8 8.2 10.75 8.5C11.7 8.8 12.25 9.15 12.25 9.95C12.25 10.85 11.5 11.45 10.5 11.45C9.75 11.45 9.15 11.15 8.75 10.7"
          stroke="#ffffff"
          strokeWidth="1.35"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    )
  }

  // 3. CSS / SCSS / SASS / LESS — 极简高清 # 样式符号，彻底告别 16px 盾牌糊块
  if (['css', 'scss', 'sass', 'less'].includes(ext)) {
    const color =
      ext === 'scss' || ext === 'sass' ? '#db2777' : ext === 'less' ? '#4f46e5' : '#2563eb'
    return (
      <svg {...baseProps}>
        <path
          d="M6.5 2.5L4.9 13.5M11.1 2.5L9.5 13.5M2.6 5.75H13.4M2.2 10.25H13"
          stroke={color}
          strokeWidth="1.65"
          strokeLinecap="round"
        />
      </svg>
    )
  }

  // 4. JavaScript — 16px 像素对齐圆角黄标 + 深色 JS 笔画
  if (['js', 'mjs', 'cjs'].includes(ext)) {
    return (
      <svg {...baseProps}>
        <rect x="1.5" y="1.5" width="13" height="13" rx="2.5" fill="#eab308" />
        <path
          d="M6.75 6.25V10.15C6.75 10.95 6.25 11.45 5.45 11.45C4.8 11.45 4.35 11.15 4.1 10.7"
          stroke="#18181b"
          strokeWidth="1.45"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M12.1 6.75C11.75 6.35 11.2 6.15 10.6 6.15C9.75 6.15 9.2 6.6 9.2 7.25C9.2 7.95 9.8 8.2 10.75 8.5C11.7 8.8 12.25 9.15 12.25 9.95C12.25 10.85 11.5 11.45 10.5 11.45C9.75 11.45 9.15 11.15 8.75 10.7"
          stroke="#18181b"
          strokeWidth="1.35"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    )
  }

  // 5. JSON — 对齐网格的清晰花括号 { }
  if (ext === 'json') {
    return (
      <svg {...baseProps}>
        <path
          d="M5.75 2.75C4.65 2.75 4 3.4 4 4.5V6.1C4 7 3.45 7.6 2.5 8C3.45 8.4 4 9 4 9.9V11.5C4 12.6 4.65 13.25 5.75 13.25"
          stroke="#0284c7"
          strokeWidth="1.55"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M10.25 2.75C11.35 2.75 12 3.4 12 4.5V6.1C12 7 12.55 7.6 13.5 8C12.55 8.4 12 9 12 9.9V11.5C12 12.6 11.35 13.25 10.25 13.25"
          stroke="#0284c7"
          strokeWidth="1.55"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    )
  }

  // 6. PDF — 高辨识度红色文档图标（16px 清晰可读）
  if (ext === 'pdf') {
    return (
      <svg {...baseProps}>
        <path
          d="M3.5 1.75H9.5L13 5.25V13.25C13 13.8 12.55 14.25 12 14.25H3.5C2.95 14.25 2.5 13.8 2.5 13.25V2.75C2.5 2.2 2.95 1.75 3.5 1.75Z"
          fill="#dc2626"
          fillOpacity="0.12"
          stroke="#dc2626"
          strokeWidth="1.35"
          strokeLinejoin="round"
        />
        <path d="M9.25 1.75V5.5H13" stroke="#dc2626" strokeWidth="1.35" strokeLinejoin="round" />
        <rect x="4.5" y="8.25" width="6.5" height="3.5" rx="1" fill="#dc2626" />
        <path
          d="M6.25 10H9.25"
          stroke="#ffffff"
          strokeWidth="1.2"
          strokeLinecap="round"
        />
      </svg>
    )
  }

  // 7. HTML — 锋利橙红 </> 标签符号
  if (['html', 'htm'].includes(ext)) {
    return (
      <svg {...baseProps}>
        <path
          d="M5.25 4.75L2 8L5.25 11.25M10.75 4.75L14 8L10.75 11.25M9.1 3.25L6.9 12.75"
          stroke="#ea580c"
          strokeWidth="1.55"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    )
  }

  // 8. Python — 16px 精简双蛇几何图形
  if (['py', 'pyw', 'ipynb'].includes(ext)) {
    return (
      <svg {...baseProps}>
        <path
          d="M7.9 1.75C5.6 1.75 5.75 2.65 5.75 3.6V5H10V5.6H4.15C3 5.6 2.25 6.45 2.25 8C2.25 9.55 3 10.4 4.15 10.4H5.35V8.9C5.35 7.95 6.1 7.2 7.1 7.2H10.5C11.35 7.2 12 6.55 12 5.7V3.6C12 2.45 11.05 1.75 7.9 1.75Z"
          fill="#3776ab"
        />
        <circle cx="7" cy="3.5" r="0.7" fill="#ffffff" />
        <path
          d="M8.1 14.25C10.4 14.25 10.25 13.35 10.25 12.4V11H6V10.4H11.85C13 10.4 13.75 9.55 13.75 8C13.75 6.45 13 5.6 11.85 5.6H10.65V7.1C10.65 8.05 9.9 8.8 8.9 8.8H5.5C4.65 8.8 4 9.45 4 10.3V12.4C4 13.55 4.95 14.25 8.1 14.25Z"
          fill="#eab308"
        />
        <circle cx="9" cy="12.5" r="0.7" fill="#ffffff" />
      </svg>
    )
  }

  // 9. Markdown — 清晰外框 + M↓ 标识
  if (['md', 'mdx', 'markdown'].includes(ext)) {
    return (
      <svg {...baseProps}>
        <rect
          x="1.5"
          y="3"
          width="13"
          height="10"
          rx="2"
          fill="#0284c7"
          fillOpacity="0.12"
          stroke="#0284c7"
          strokeWidth="1.35"
        />
        <path
          d="M3.75 10.25V5.75L5.75 8.25L7.75 5.75V10.25"
          stroke="#0284c7"
          strokeWidth="1.35"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M11.25 5.75V10M9.75 8.75L11.25 10.25L12.75 8.75"
          stroke="#0284c7"
          strokeWidth="1.35"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    )
  }

  // 10. Word — 蓝底清晰 W
  if (['doc', 'docx'].includes(ext)) {
    return (
      <svg {...baseProps}>
        <rect x="1.5" y="1.5" width="13" height="13" rx="2.5" fill="#185abd" />
        <path
          d="M4.2 5.25L5.7 10.75L8 6.5L10.3 10.75L11.8 5.25"
          stroke="#ffffff"
          strokeWidth="1.45"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    )
  }

  // 11. Excel / CSV — 绿底清晰 X
  if (['xls', 'xlsx', 'csv'].includes(ext)) {
    return (
      <svg {...baseProps}>
        <rect x="1.5" y="1.5" width="13" height="13" rx="2.5" fill="#107c41" />
        <path
          d="M5.25 5.25L10.75 10.75M10.75 5.25L5.25 10.75"
          stroke="#ffffff"
          strokeWidth="1.6"
          strokeLinecap="round"
        />
      </svg>
    )
  }

  // 12. PowerPoint — 橙红底清晰 P
  if (['ppt', 'pptx'].includes(ext)) {
    return (
      <svg {...baseProps}>
        <rect x="1.5" y="1.5" width="13" height="13" rx="2.5" fill="#c43e1c" />
        <path
          d="M6 11V5H8.5C9.75 5 10.5 5.7 10.5 6.8C10.5 7.9 9.75 8.6 8.5 8.6H6"
          stroke="#ffffff"
          strokeWidth="1.55"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    )
  }

  // 13. 图片文件
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'ico', 'avif'].includes(ext)) {
    return (
      <svg {...baseProps}>
        <rect
          x="1.75"
          y="2.25"
          width="12.5"
          height="11.5"
          rx="2.25"
          fill="#8b5cf6"
          fillOpacity="0.12"
          stroke="#8b5cf6"
          strokeWidth="1.35"
        />
        <circle cx="5.5" cy="5.75" r="1.15" fill="#ec4899" />
        <path
          d="M2.75 12L5.75 8.75L8 10.75L10.75 7.5L13.25 10.5"
          stroke="#8b5cf6"
          strokeWidth="1.35"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    )
  }

  // 14. 压缩包文件
  if (['zip', 'rar', '7z', 'tar', 'gz', 'bz2', 'xz'].includes(ext)) {
    return (
      <svg {...baseProps}>
        <path
          d="M3.5 1.75H9.5L13 5.25V13.25C13 13.8 12.55 14.25 12 14.25H3.5C2.95 14.25 2.5 13.8 2.5 13.25V2.75C2.5 2.2 2.95 1.75 3.5 1.75Z"
          fill="#7c3aed"
          fillOpacity="0.12"
          stroke="#7c3aed"
          strokeWidth="1.35"
          strokeLinejoin="round"
        />
        <path
          d="M7.75 4.25V5.5M7.75 7.25V8.5M7.75 10.25V11.75"
          stroke="#7c3aed"
          strokeWidth="1.8"
          strokeLinecap="round"
        />
      </svg>
    )
  }

  // 15. 音频文件
  if (['mp3', 'wav', 'flac', 'ogg', 'aac', 'm4a'].includes(ext)) {
    return (
      <svg {...baseProps}>
        <rect
          x="1.75"
          y="1.75"
          width="12.5"
          height="12.5"
          rx="2.5"
          fill="#0d9488"
          fillOpacity="0.12"
          stroke="#0d9488"
          strokeWidth="1.35"
        />
        <path
          d="M6.5 10.5V5.5L11 4.5V9.5"
          stroke="#0d9488"
          strokeWidth="1.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="5.4" cy="10.75" r="1.25" fill="#0d9488" />
        <circle cx="9.9" cy="9.75" r="1.25" fill="#0d9488" />
      </svg>
    )
  }

  // 16. 视频文件
  if (['mp4', 'avi', 'mkv', 'mov', 'webm', 'flv'].includes(ext)) {
    return (
      <svg {...baseProps}>
        <rect
          x="1.75"
          y="2.25"
          width="12.5"
          height="11.5"
          rx="2.5"
          fill="#db2777"
          fillOpacity="0.12"
          stroke="#db2777"
          strokeWidth="1.35"
        />
        <path d="M6.75 5.6L10.75 8L6.75 10.4V5.6Z" fill="#db2777" />
      </svg>
    )
  }

  // 17. 数据库文件
  if (['sql', 'sqlite', 'db', 'prisma'].includes(ext)) {
    return (
      <svg {...baseProps}>
        <ellipse
          cx="8"
          cy="4.25"
          rx="4.75"
          ry="1.85"
          fill="#3b82f6"
          fillOpacity="0.14"
          stroke="#3b82f6"
          strokeWidth="1.35"
        />
        <path
          d="M3.25 4.25V11.75C3.25 12.8 5.4 13.6 8 13.6C10.6 13.6 12.75 12.8 12.75 11.75V4.25"
          stroke="#3b82f6"
          strokeWidth="1.35"
        />
        <path
          d="M3.25 8C3.25 9.05 5.4 9.85 8 9.85C10.6 9.85 12.75 9.05 12.75 8"
          stroke="#3b82f6"
          strokeWidth="1.35"
        />
      </svg>
    )
  }

  // 18. 终端与脚本
  if (['sh', 'bash', 'zsh', 'bat', 'cmd', 'ps1'].includes(ext)) {
    return (
      <svg {...baseProps}>
        <rect x="1.5" y="2.25" width="13" height="11.5" rx="2.25" fill="#181f2e" stroke="#475569" strokeWidth="1.2" />
        <path
          d="M4.5 5.75L7 8L4.5 10.25M8.5 10.25H11.5"
          stroke="#34d399"
          strokeWidth="1.45"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    )
  }

  // 19. 配置文件
  if (['yaml', 'yml', 'toml', 'xml', 'ini', 'env', 'conf', 'config'].includes(ext)) {
    return (
      <svg {...baseProps}>
        <circle cx="8" cy="8" r="2.25" stroke="#d97706" strokeWidth="1.45" />
        <path
          d="M8 2V3.6M8 12.4V14M2 8H3.6M12.4 8H14M3.75 3.75L4.9 4.9M11.1 11.1L12.25 12.25M12.25 3.75L11.1 4.9M4.9 11.1L3.75 12.25"
          stroke="#d97706"
          strokeWidth="1.45"
          strokeLinecap="round"
        />
      </svg>
    )
  }

  // 20. 普通代码文件
  if (['java', 'c', 'cpp', 'h', 'hpp', 'go', 'rs', 'php', 'swift', 'kt', 'dart', 'vue'].includes(ext)) {
    return (
      <svg {...baseProps}>
        <path
          d="M5.25 4.75L2 8L5.25 11.25M10.75 4.75L14 8L10.75 11.25M9.1 3.25L6.9 12.75"
          stroke="#6366f1"
          strokeWidth="1.55"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    )
  }

  // 21. 纯文本 / 日志文件
  if (['txt', 'log'].includes(ext)) {
    return (
      <svg {...baseProps}>
        <path
          d="M3.5 1.75H9.5L13 5.25V13.25C13 13.8 12.55 14.25 12 14.25H3.5C2.95 14.25 2.5 13.8 2.5 13.25V2.75C2.5 2.2 2.95 1.75 3.5 1.75Z"
          fill="currentColor"
          fillOpacity="0.06"
          stroke="currentColor"
          strokeWidth="1.3"
          strokeLinejoin="round"
        />
        <path
          d="M5.25 8H10.25M5.25 10.75H8.5"
          stroke="currentColor"
          strokeWidth="1.3"
          strokeLinecap="round"
        />
      </svg>
    )
  }

  // 22. 默认通用文件图标
  return (
    <svg {...baseProps}>
      <path
        d="M3.5 1.75H9.5L13 5.25V13.25C13 13.8 12.55 14.25 12 14.25H3.5C2.95 14.25 2.5 13.8 2.5 13.25V2.75C2.5 2.2 2.95 1.75 3.5 1.75Z"
        fill="currentColor"
        fillOpacity="0.06"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
      <path d="M9.25 1.75V5.5H13" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
    </svg>
  )
}
