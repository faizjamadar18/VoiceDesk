import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode
} from 'react'
import {
  fileKind,
  fileKindBadge,
  formatFileModified,
  formatFileSize,
  middleTruncate,
  type FileKind
} from '../../../shared/file-display'
import type {
  NotchBrowseFolderResult,
  NotchFileResult,
  NotchFileResultsMeta,
  NotchOpenResult
} from '../../../shared/types'

const useIsomorphicLayoutEffect =
  typeof window !== 'undefined' ? useLayoutEffect : useEffect

export const FILES_LIST_MAX_HEIGHT_PX = 238
const SELECTION_BLUE = 'rgba(10, 132, 255, 0.82)'

export type GallerySortKey = 'name' | 'size' | 'date'

export interface GallerySortState {
  key: GallerySortKey
  ascending: boolean
}

export interface GalleryViewPayload {
  items: NotchFileResult[]
  label: string | null
  meta: NotchFileResultsMeta | null
}

interface NavFrame extends GalleryViewPayload {
  isRoot?: boolean
}

export interface GalleryRowModel {
  item: NotchFileResult
  depth: number
  expandedState: 'none' | 'collapsed' | 'loading' | 'expanded'
}

export interface FilesResultsGalleryProps {
  results: NotchFileResult[]
  resultsLabel?: string | null
  resultsMeta?: NotchFileResultsMeta | null
  /** Incremented only when a brand new root result payload arrives. */
  turnKey?: number | string
  /** Optional enriched thumbnails keyed by item id (e.g. browsed subfolders). */
  thumbnailUpdates?: Readonly<Record<number, string>>
  /** Max height of the scrollable rows area (defaults to 238px). */
  maxListHeight?: number
  onDismiss?: () => void
  onOpenResult?: (id: number) => Promise<NotchOpenResult> | NotchOpenResult
  onBrowseFolder?: (id: number) => Promise<NotchBrowseFolderResult>
  onOpenFolder?: (folderId: number | null) => Promise<NotchOpenResult> | NotchOpenResult
  onContextMenu?: (id: number) => void
}

function isAppBundle(item: NotchFileResult): boolean {
  return item.kind === 'folder' && item.name.toLowerCase().endsWith('.app')
}

function isExpandableFolder(item: NotchFileResult): boolean {
  return item.kind === 'folder' && !isAppBundle(item)
}

/**
 * Returns true when `nextItems`/`nextMeta` represents the same root result set
 * as `prevItems`/`prevMeta` (e.g. async thumbnail enrichment for the active list).
 */
export function isSameRootResultSet(
  prevItems: readonly NotchFileResult[] | null,
  prevMeta: NotchFileResultsMeta | null | undefined,
  nextItems: readonly NotchFileResult[] | null,
  nextMeta: NotchFileResultsMeta | null | undefined
): boolean {
  if (!prevItems || !nextItems) return false
  if ((prevMeta?.folderId ?? null) !== (nextMeta?.folderId ?? null)) return false
  if ((prevMeta?.folderName ?? null) !== (nextMeta?.folderName ?? null)) return false
  if (prevItems.length !== nextItems.length) return false
  return prevItems.every(
    (item, index) =>
      item.id === nextItems[index]?.id && item.name === nextItems[index]?.name
  )
}

/** Merge newly enriched thumbnails into an existing `NotchFileResult[]` list. */
export function mergeResultsThumbnails(
  current: readonly NotchFileResult[],
  incoming: readonly NotchFileResult[]
): NotchFileResult[] {
  const thumbById = new Map<number, string | null>()
  for (const item of incoming) {
    if (item.thumbnail) {
      thumbById.set(item.id, item.thumbnail)
    }
  }
  return current.map((item) => {
    const nextThumb = thumbById.get(item.id)
    if (nextThumb && nextThumb !== item.thumbnail) {
      return { ...item, thumbnail: nextThumb }
    }
    return item
  })
}

/** Sort a flat slice of gallery items by Name, Size, or Date Modified. */
export function sortGalleryItems(
  items: readonly NotchFileResult[],
  sort: GallerySortState | null
): NotchFileResult[] {
  if (!sort) return [...items]
  const direction = sort.ascending ? 1 : -1
  return [...items].sort((a, b) => {
    let diff = 0
    if (sort.key === 'name') {
      diff = a.name.localeCompare(b.name, undefined, {
        numeric: true,
        sensitivity: 'base'
      })
    } else if (sort.key === 'size') {
      const sizeA = a.kind === 'folder' ? -1 : (a.sizeBytes ?? -1)
      const sizeB = b.kind === 'folder' ? -1 : (b.sizeBytes ?? -1)
      diff = sizeA - sizeB
    } else {
      diff = (a.modified ?? '').localeCompare(b.modified ?? '')
    }
    if (diff === 0) {
      diff = a.name.localeCompare(b.name, undefined, {
        numeric: true,
        sensitivity: 'base'
      })
    }
    return diff * direction
  })
}

function formatHeaderLabel(
  label: string | null | undefined,
  meta: NotchFileResultsMeta | null | undefined,
  shownCount: number
): string {
  if (label && label.trim()) return label
  const totalCount = meta?.totalCount ?? shownCount
  const shownAll = totalCount <= shownCount
  const countLabel = shownAll
    ? `${totalCount} ${totalCount === 1 ? 'item' : 'items'}`
    : `${shownCount} of ${totalCount} items`
  return meta?.folderName ? `${meta.folderName} — ${countLabel}` : countLabel
}

const FILE_KIND_BADGE_STYLES: Record<
  FileKind,
  { background: string; color: string; border: string }
> = {
  pdf: {
    background: 'rgba(255, 69, 58, 0.24)',
    color: '#FF7B72',
    border: 'rgba(255, 69, 58, 0.35)'
  },
  doc: {
    background: 'rgba(10, 132, 255, 0.24)',
    color: '#7AC0FF',
    border: 'rgba(10, 132, 255, 0.35)'
  },
  sheet: {
    background: 'rgba(48, 209, 88, 0.22)',
    color: '#6DE38D',
    border: 'rgba(48, 209, 88, 0.35)'
  },
  slides: {
    background: 'rgba(255, 159, 10, 0.24)',
    color: '#FFB84D',
    border: 'rgba(255, 159, 10, 0.35)'
  },
  image: {
    background: 'rgba(191, 90, 242, 0.22)',
    color: '#DC96FF',
    border: 'rgba(191, 90, 242, 0.35)'
  },
  archive: {
    background: 'rgba(255, 214, 10, 0.22)',
    color: '#FFE066',
    border: 'rgba(255, 214, 10, 0.35)'
  },
  code: {
    background: 'rgba(100, 210, 255, 0.22)',
    color: '#7CD9FF',
    border: 'rgba(100, 210, 255, 0.35)'
  },
  file: {
    background: 'rgba(255, 255, 255, 0.14)',
    color: 'rgba(255, 255, 255, 0.82)',
    border: 'rgba(255, 255, 255, 0.18)'
  }
}

function CardCloseButton({ onClick }: { onClick: () => void }): ReactNode {
  const [hovered, setHovered] = useState(false)
  return (
    <button
      type="button"
      onClick={onClick}
      onMouseDown={(e) => e.stopPropagation()}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      aria-label="Close file preview"
      style={{
        position: 'absolute',
        top: 10,
        right: 10,
        zIndex: 8,
        width: 24,
        height: 24,
        padding: 0,
        borderRadius: '50%',
        border: 'none',
        outline: 'none',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: hovered
          ? 'rgba(120, 120, 128, 0.5)'
          : 'rgba(120, 120, 128, 0.32)',
        color: 'rgba(255, 255, 255, 0.9)',
        cursor: 'pointer',
        backdropFilter: 'blur(8px)',
        WebkitBackdropFilter: 'blur(8px)',
        transition: 'background 0.15s ease'
      }}
    >
      <svg width="11" height="11" viewBox="0 0 12 12" fill="none" aria-hidden="true">
        <path
          d="M9 3L3 9M3 3l6 6"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
        />
      </svg>
    </button>
  )
}

function FolderSvg({ size }: { size: number }): ReactNode {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      style={{ flex: 'none', display: 'block' }}
    >
      <path
        d="M2.5 6.2C2.5 5.09 3.4 4.2 4.5 4.2h4.65c.53 0 1.04.21 1.41.59L12 6.2h7.5c1.1 0 2 .9 2 2v1.6h-19V6.2z"
        fill="#E5A823"
      />
      <rect x="2.5" y="7.5" width="19" height="12.3" rx="2.2" fill="#F8C646" />
    </svg>
  )
}

function ItemArt({
  item,
  thumbnail
}: {
  item: NotchFileResult
  thumbnail: string | null
}): ReactNode {
  if (thumbnail) {
    return (
      <div
        style={{
          flex: 'none',
          width: '18px',
          height: '18px',
          borderRadius: '4px',
          overflow: 'hidden',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center'
        }}
      >
        <img
          src={thumbnail}
          alt=""
          draggable={false}
          style={{
            width: '100%',
            height: '100%',
            objectFit: 'cover',
            pointerEvents: 'none'
          }}
        />
      </div>
    )
  }

  if (item.kind === 'folder') {
    return (
      <div
        style={{
          flex: 'none',
          width: '18px',
          height: '18px',
          borderRadius: '4px',
          overflow: 'hidden',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center'
        }}
      >
        <FolderSvg size={16} />
      </div>
    )
  }

  const probeName =
    item.extension && !item.name.includes('.')
      ? `${item.name}.${item.extension.replace(/^\./, '')}`
      : item.name
  const kind = fileKind(probeName)
  const badge = fileKindBadge(probeName)
  const palette = FILE_KIND_BADGE_STYLES[kind]

  return (
    <div
      style={{
        flex: 'none',
        width: '18px',
        height: '18px',
        borderRadius: '4px',
        overflow: 'hidden',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: palette.background,
        border: `1px solid ${palette.border}`,
        boxSizing: 'border-box'
      }}
    >
      <span
        style={{
          fontSize: badge.length >= 4 ? '5.5px' : '6.5px',
          fontWeight: 700,
          lineHeight: 1,
          letterSpacing: '0.2px',
          color: palette.color,
          textTransform: 'uppercase'
        }}
      >
        {badge}
      </span>
    </div>
  )
}

function SortChevron({ ascending }: { ascending: boolean }): ReactNode {
  return (
    <svg
      width="8"
      height="8"
      viewBox="0 0 8 8"
      style={{ marginLeft: '3px', flex: 'none' }}
      aria-hidden="true"
    >
      <path
        d={ascending ? 'M1.5 5.5 L4 2.5 L6.5 5.5' : 'M1.5 2.5 L4 5.5 L6.5 2.5'}
        stroke="rgba(255,255,255,0.65)"
        strokeWidth="1.4"
        fill="none"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

function HeaderCell({
  label,
  sortKey,
  sort,
  onSort,
  grow,
  minWidth,
  alignRight
}: {
  label: string
  sortKey: GallerySortKey
  sort: GallerySortState | null
  onSort: (key: GallerySortKey) => void
  grow?: boolean
  minWidth?: number
  alignRight?: boolean
}): ReactNode {
  const active = sort?.key === sortKey
  return (
    <button
      type="button"
      onClick={() => onSort(sortKey)}
      onMouseDown={(e) => e.stopPropagation()}
      style={{
        all: 'unset',
        display: 'flex',
        alignItems: 'center',
        justifyContent: alignRight ? 'flex-end' : 'flex-start',
        flex: grow ? 1 : 'none',
        minWidth: minWidth ? `${minWidth}px` : undefined,
        fontSize: '10.5px',
        fontWeight: 500,
        letterSpacing: '0.2px',
        color: active ? 'rgba(255, 255, 255, 0.85)' : 'rgba(255, 255, 255, 0.5)',
        cursor: 'pointer',
        whiteSpace: 'nowrap'
      }}
    >
      {label}
      {active && sort && <SortChevron ascending={sort.ascending} />}
    </button>
  )
}

function GalleryRow({
  row,
  index,
  selected,
  thumbnail,
  onSelect,
  onActivate,
  onToggleExpand,
  onContextMenu
}: {
  row: GalleryRowModel
  index: number
  selected: boolean
  thumbnail: string | null
  onSelect: (e: MouseEvent<HTMLDivElement>, item: NotchFileResult, index: number) => void
  onActivate: (item: NotchFileResult) => void
  onToggleExpand: (item: NotchFileResult) => void
  onContextMenu: (item: NotchFileResult) => void
}): ReactNode {
  const { item, depth, expandedState } = row
  const primary = selected ? '#ffffff' : 'rgba(255, 255, 255, 0.88)'
  const secondary = selected
    ? 'rgba(255, 255, 255, 0.85)'
    : 'rgba(235, 235, 245, 0.62)'

  return (
    <div
      data-file-id={item.id}
      data-file-kind={item.kind ?? 'file'}
      aria-selected={selected}
      title={item.name}
      onClick={(e) => onSelect(e, item, index)}
      onDoubleClick={() => onActivate(item)}
      onContextMenu={(e) => {
        e.preventDefault()
        onContextMenu(item)
      }}
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
        height: '28px',
        margin: '0 5px',
        borderRadius: '6px',
        cursor: 'default',
        padding: '0 11px',
        paddingLeft: `${11 + depth * 14}px`,
        background: selected
          ? SELECTION_BLUE
          : index % 2 === 1
            ? 'rgba(255, 255, 255, 0.055)'
            : 'transparent'
      }}
    >
      {expandedState !== 'none' ? (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation()
            onToggleExpand(item)
          }}
          onDoubleClick={(e) => e.stopPropagation()}
          onMouseDown={(e) => e.stopPropagation()}
          title={expandedState === 'expanded' ? 'Collapse' : 'Expand'}
          aria-label={
            expandedState === 'expanded'
              ? `Collapse ${item.name}`
              : `Expand ${item.name}`
          }
          aria-expanded={expandedState === 'expanded'}
          style={{
            all: 'unset',
            flex: 'none',
            width: '14px',
            height: '14px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            cursor: 'pointer',
            color: selected
              ? 'rgba(255, 255, 255, 0.9)'
              : 'rgba(255, 255, 255, 0.55)'
          }}
        >
          <svg
            width="9"
            height="9"
            viewBox="0 0 10 10"
            aria-hidden="true"
            style={{
              transform: expandedState === 'expanded' ? 'rotate(90deg)' : 'none',
              transition: 'transform 0.15s ease'
            }}
          >
            <path
              d="M3 1.5 L7.5 5 L3 8.5"
              stroke="currentColor"
              strokeWidth="1.6"
              fill="none"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>
      ) : (
        <span style={{ flex: 'none', width: '14px' }} aria-hidden="true" />
      )}
      <ItemArt item={item} thumbnail={thumbnail} />
      <span
        style={{
          flex: 1,
          minWidth: 0,
          fontSize: '13px',
          color: primary,
          whiteSpace: 'nowrap',
          overflow: 'hidden'
        }}
      >
        {middleTruncate(item.name, 24)}
      </span>
      <span
        style={{
          flex: 'none',
          minWidth: '52px',
          textAlign: 'right',
          fontSize: '12px',
          color: secondary,
          fontVariantNumeric: 'tabular-nums'
        }}
      >
        {formatFileSize(item.sizeBytes, item.kind)}
      </span>
      <span
        style={{
          flex: 'none',
          minWidth: '74px',
          textAlign: 'right',
          fontSize: '12px',
          color: secondary,
          fontVariantNumeric: 'tabular-nums'
        }}
      >
        {formatFileModified(item.modified)}
      </span>
    </div>
  )
}

/** VoiceOS Finder-style file & folder preview table inside the expanded notch. */
export function FilesResultsGallery({
  results,
  resultsLabel = null,
  resultsMeta = null,
  turnKey,
  thumbnailUpdates,
  maxListHeight = FILES_LIST_MAX_HEIGHT_PX,
  onDismiss,
  onOpenResult,
  onBrowseFolder,
  onOpenFolder,
  onContextMenu
}: FilesResultsGalleryProps): ReactNode {
  const [navStack, setNavStack] = useState<NavFrame[]>([])
  const [localPayload, setLocalPayload] = useState<GalleryViewPayload | null>(null)
  const [selection, setSelection] = useState<Set<number>>(() => new Set())
  const [sort, setSort] = useState<GallerySortState | null>(null)
  const [expanded, setExpanded] = useState<Map<number, NotchFileResult[] | null>>(
    () => new Map()
  )
  const [error, setError] = useState<string | null>(null)
  const [openHovered, setOpenHovered] = useState(false)
  const [bottomFade, setBottomFade] = useState(false)

  const anchorIndexRef = useRef(-1)
  const browseRevisionRef = useRef(0)
  const openingIdRef = useRef<number | null>(null)
  const listRef = useRef<HTMLDivElement | null>(null)
  const prevRootRef = useRef<{
    turnKey: number | string | undefined
    results: readonly NotchFileResult[]
    meta: NotchFileResultsMeta | null
  }>({
    turnKey,
    results,
    meta: resultsMeta ?? null
  })

  useIsomorphicLayoutEffect(() => {
    const prev = prevRootRef.current
    const isNewRoot =
      turnKey !== prev.turnKey ||
      !isSameRootResultSet(prev.results, prev.meta, results, resultsMeta)
    prevRootRef.current = { turnKey, results, meta: resultsMeta ?? null }
    if (!isNewRoot) return

    browseRevisionRef.current += 1
    setNavStack([])
    setLocalPayload(null)
    setSelection(new Set())
    setSort(null)
    setExpanded(new Map())
    setError(null)
    openingIdRef.current = null
    anchorIndexRef.current = -1
  }, [turnKey, results, resultsMeta])

  const view: GalleryViewPayload = localPayload ?? {
    items: results,
    label: resultsLabel ?? null,
    meta: resultsMeta ?? null
  }

  const rootThumbById = useMemo(() => {
    const map = new Map<number, string>()
    for (const item of results) {
      if (item.thumbnail) map.set(item.id, item.thumbnail)
    }
    return map
  }, [results])

  const resolveThumbnail = useCallback(
    (item: NotchFileResult): string | null =>
      item.thumbnail ??
      thumbnailUpdates?.[item.id] ??
      rootThumbById.get(item.id) ??
      null,
    [thumbnailUpdates, rootThumbById]
  )

  const flatRows = useMemo(() => {
    const out: GalleryRowModel[] = []
    const walk = (list: readonly NotchFileResult[], depth: number): void => {
      for (const item of sortGalleryItems(list, sort)) {
        const expandable = isExpandableFolder(item)
        const children = expandable ? expanded.get(item.id) : undefined
        out.push({
          item,
          depth,
          expandedState: !expandable
            ? 'none'
            : children === undefined
              ? 'collapsed'
              : children === null
                ? 'loading'
                : 'expanded'
        })
        if (children) walk(children, depth + 1)
      }
    }
    walk(view.items, 0)
    return out
  }, [view.items, sort, expanded])

  const visibleItems = useMemo(() => flatRows.map((row) => row.item), [flatRows])

  const updateFade = useCallback(() => {
    const el = listRef.current
    if (!el) return
    setBottomFade(el.scrollTop + el.clientHeight < el.scrollHeight - 4)
  }, [])

  useIsomorphicLayoutEffect(() => {
    updateFade()
    const el = listRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(updateFade)
    observer.observe(el)
    return () => observer.disconnect()
  }, [flatRows, maxListHeight, updateFade])

  const invokeBrowseFolder = useCallback(
    async (id: number): Promise<NotchBrowseFolderResult> => {
      const fn = onBrowseFolder ?? window.kestrel?.browseNotchFolder
      if (typeof fn !== 'function') {
        return { ok: false, message: 'Folder browsing is not available.' }
      }
      try {
        return await fn(id)
      } catch (err) {
        const detail = err instanceof Error ? err.message : String(err)
        return { ok: false, message: `Couldn't open folder: ${detail}` }
      }
    },
    [onBrowseFolder]
  )

  const invokeOpenResult = useCallback(
    async (id: number): Promise<void> => {
      if (openingIdRef.current !== null) return
      const fn = onOpenResult ?? window.kestrel?.openNotchResult
      if (typeof fn !== 'function') return
      openingIdRef.current = id
      setError(null)
      try {
        const outcome = await fn(id)
        if (outcome && !outcome.ok) {
          setError(outcome.message ?? "Couldn't open that file.")
        }
      } catch (err) {
        const detail = err instanceof Error ? err.message : String(err)
        setError(`Couldn't open that file: ${detail}`)
      } finally {
        openingIdRef.current = null
      }
    },
    [onOpenResult]
  )

  const invokeOpenFolder = useCallback(
    async (folderId: number): Promise<void> => {
      const fn = onOpenFolder ?? window.kestrel?.openNotchFolder
      if (typeof fn !== 'function') return
      setError(null)
      try {
        const outcome = await fn(folderId)
        if (outcome && !outcome.ok) {
          setError(outcome.message ?? "Couldn't open that folder.")
        }
      } catch (err) {
        const detail = err instanceof Error ? err.message : String(err)
        setError(`Couldn't open that folder: ${detail}`)
      }
    },
    [onOpenFolder]
  )

  const handleToggleExpand = useCallback(
    (item: NotchFileResult) => {
      const revision = browseRevisionRef.current
      setError(null)
      setExpanded((prev) => {
        const next = new Map(prev)
        if (next.has(item.id)) {
          next.delete(item.id)
          return next
        }
        next.set(item.id, null)
        void invokeBrowseFolder(item.id).then((res) => {
          if (browseRevisionRef.current !== revision) return
          if (!res.ok || !res.results) {
            setExpanded((current) => {
              if (!current.has(item.id)) return current
              const updated = new Map(current)
              updated.delete(item.id)
              return updated
            })
            setError(res.message ?? "Couldn't open that folder.")
            return
          }
          setExpanded((current) => {
            if (!current.has(item.id)) return current
            const updated = new Map(current)
            updated.set(item.id, res.results ?? [])
            return updated
          })
        })
        return next
      })
    },
    [invokeBrowseFolder]
  )

  const browseInto = useCallback(
    (folderId: number) => {
      const revision = ++browseRevisionRef.current
      const snapshot: NavFrame = { ...view, isRoot: localPayload === null }
      setError(null)
      void invokeBrowseFolder(folderId).then((res) => {
        if (browseRevisionRef.current !== revision) return
        if (!res.ok || !res.results) {
          setError(res.message ?? "Couldn't open that folder.")
          return
        }
        setNavStack((stack) => [...stack, snapshot])
        setLocalPayload({
          items: res.results,
          label: res.resultsLabel ?? null,
          meta: res.resultsMeta ?? null
        })
        setSelection(new Set())
        setSort(null)
        setExpanded(new Map())
        anchorIndexRef.current = -1
      })
    },
    [invokeBrowseFolder, localPayload, view]
  )

  const goBack = useCallback(() => {
    browseRevisionRef.current += 1
    setError(null)
    setNavStack((stack) => {
      const previous = stack[stack.length - 1]
      setLocalPayload(!previous || previous.isRoot ? null : previous)
      return stack.slice(0, -1)
    })
    setSelection(new Set())
    setSort(null)
    setExpanded(new Map())
    anchorIndexRef.current = -1
  }, [])

  const handleActivate = useCallback(
    (item: NotchFileResult) => {
      if (isExpandableFolder(item)) {
        browseInto(item.id)
      } else {
        void invokeOpenResult(item.id)
      }
    },
    [browseInto, invokeOpenResult]
  )

  const handleSelect = useCallback(
    (e: MouseEvent<HTMLDivElement>, item: NotchFileResult, index: number) => {
      setSelection((prev) => {
        if (e?.shiftKey && anchorIndexRef.current >= 0) {
          const from = Math.min(anchorIndexRef.current, index)
          const to = Math.max(anchorIndexRef.current, index)
          return new Set(visibleItems.slice(from, to + 1).map((row) => row.id))
        }
        if (e?.metaKey || e?.ctrlKey) {
          const next = new Set(prev)
          if (next.has(item.id)) next.delete(item.id)
          else next.add(item.id)
          anchorIndexRef.current = index
          return next
        }
        anchorIndexRef.current = index
        return new Set([item.id])
      })
    },
    [visibleItems]
  )

  const handleContextMenu = useCallback(
    (item: NotchFileResult) => {
      const fn = onContextMenu ?? window.kestrel?.showNotchResultContextMenu
      fn?.(item.id)
    },
    [onContextMenu]
  )

  const handleSort = useCallback((key: GallerySortKey) => {
    setSort((prev) =>
      prev?.key === key
        ? { key, ascending: !prev.ascending }
        : { key, ascending: true }
    )
  }, [])

  if (results.length === 0 && localPayload === null) {
    return null
  }

  const headerLabel = formatHeaderLabel(view.label, view.meta, view.items.length)
  const folderId = view.meta?.folderId ?? null
  const canOpen = folderId !== null && folderId !== undefined

  return (
    <div
      style={{
        position: 'relative',
        borderRadius: '26px',
        border: '1px solid rgba(255, 255, 255, 0.1)',
        background: 'rgba(30, 30, 32, 0.94)',
        overflow: 'hidden',
        animation: 'agent-fade-in 0.2s ease-out'
      }}
    >
      {onDismiss && <CardCloseButton onClick={onDismiss} />}

      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
          padding: '11px 42px 9px 16px',
          minWidth: 0
        }}
      >
        {navStack.length > 0 && (
          <button
            type="button"
            onClick={goBack}
            onMouseDown={(e) => e.stopPropagation()}
            title="Back"
            aria-label="Back"
            style={{
              all: 'unset',
              flex: 'none',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              width: '18px',
              height: '18px',
              borderRadius: '5px',
              cursor: 'pointer',
              color: 'rgba(255, 255, 255, 0.75)'
            }}
          >
            <svg width="11" height="11" viewBox="0 0 12 12" aria-hidden="true">
              <path
                d="M7.5 1.5 L3 6 L7.5 10.5"
                stroke="currentColor"
                strokeWidth="1.6"
                fill="none"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        )}

        <FolderSvg size={16} />

        <span
          style={{
            fontSize: '12.5px',
            fontWeight: 600,
            color: 'rgba(255, 255, 255, 0.92)',
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            minWidth: 0
          }}
        >
          {headerLabel}
        </span>

        {canOpen && (
          <button
            type="button"
            onClick={() => void invokeOpenFolder(folderId)}
            onMouseDown={(e) => e.stopPropagation()}
            onMouseEnter={() => setOpenHovered(true)}
            onMouseLeave={() => setOpenHovered(false)}
            title="Open folder"
            aria-label="Open folder"
            style={{
              all: 'unset',
              flex: 'none',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              width: '18px',
              height: '18px',
              borderRadius: '5px',
              cursor: 'pointer',
              color: openHovered
                ? 'rgba(255, 255, 255, 0.9)'
                : 'rgba(255, 255, 255, 0.4)',
              background: openHovered ? 'rgba(255, 255, 255, 0.1)' : 'transparent',
              transition: 'color 0.12s ease, background 0.12s ease'
            }}
          >
            <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
              <path
                d="M3 1.5 H8.5 V7 M8.5 1.5 L1.5 8.5"
                stroke="currentColor"
                strokeWidth="1.4"
                fill="none"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        )}

        <span style={{ flex: 1 }} />
      </div>

      <div>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '9px',
            height: '26px',
            padding: '0 16px 0 64px',
            borderBottom: '1px solid rgba(255, 255, 255, 0.08)'
          }}
        >
          <HeaderCell
            label="Name"
            sortKey="name"
            sort={sort}
            onSort={handleSort}
            grow
          />
          <HeaderCell
            label="Size"
            sortKey="size"
            sort={sort}
            onSort={handleSort}
            minWidth={52}
            alignRight
          />
          <HeaderCell
            label="Date Modified"
            sortKey="date"
            sort={sort}
            onSort={handleSort}
            minWidth={74}
            alignRight
          />
        </div>

        <div
          ref={listRef}
          className="voiceos-files-gallery-scroll"
          onScroll={updateFade}
          style={{
            maxHeight: `${Math.max(0, maxListHeight)}px`,
            overflowY: 'auto',
            padding: '0 0 6px',
            WebkitMaskImage: bottomFade
              ? 'linear-gradient(to bottom, black calc(100% - 24px), transparent)'
              : undefined,
            maskImage: bottomFade
              ? 'linear-gradient(to bottom, black calc(100% - 24px), transparent)'
              : undefined
          }}
        >
          {flatRows.length === 0 ? (
            <div
              style={{
                padding: '18px 0',
                textAlign: 'center',
                fontSize: '11.5px',
                color: 'rgba(255, 255, 255, 0.35)'
              }}
            >
              This folder is empty
            </div>
          ) : (
            flatRows.map((row, index) => (
              <GalleryRow
                key={`${row.depth}:${row.item.id}`}
                row={row}
                index={index}
                selected={selection.has(row.item.id)}
                thumbnail={resolveThumbnail(row.item)}
                onSelect={handleSelect}
                onActivate={handleActivate}
                onToggleExpand={handleToggleExpand}
                onContextMenu={handleContextMenu}
              />
            ))
          )}
        </div>
      </div>

      {error && (
        <p
          role="alert"
          style={{
            margin: 0,
            padding: '6px 16px 10px',
            fontSize: '12px',
            lineHeight: 1.4,
            color: '#ffd0cb'
          }}
        >
          {error}
        </p>
      )}
    </div>
  )
}

export default FilesResultsGallery
