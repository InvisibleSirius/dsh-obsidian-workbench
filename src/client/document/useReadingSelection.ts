import { useCallback, useEffect, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent, RefObject } from 'react'
import type { NoteRawData } from '../api.js'
import type { ToolbarRect } from './AiSelectionToolbar.js'
import { chooseSelectionAnchor, isNonZeroSelectionRect } from './selectionGeometry.js'

export type ReadingSelectionPhase = 'idle' | 'selecting' | 'committed'
export type ReadingSelectionSource = 'pointer' | 'keyboard'

export interface ReadingSelectionSnapshot {
  text: string
  startContainer: Node
  startOffset: number
  endContainer: Node
  endOffset: number
  anchorRect: ToolbarRect
  source: ReadingSelectionSource
  line: number
  direction: 'forward' | 'backward'
}

export interface ReadingSelectionController {
  clear(): void
  dismiss(): void
}

export interface ReadingSelectionOptions {
  raw: NoteRawData | null
  canvasRef: RefObject<HTMLElement | null>
  onChange(snapshot: ReadingSelectionSnapshot | null): void
  onController?(controller: ReadingSelectionController | null): void
}

export interface ReadingSelectionBindings {
  phase: ReadingSelectionPhase
  snapshot: ReadingSelectionSnapshot | null
  onPointerDown(event: ReactPointerEvent<HTMLElement>): void
  onPointerUp(event: ReactPointerEvent<HTMLElement>): void
  onScroll(): void
  clear(): void
}

type Point = { clientX: number; clientY: number }
type SelectionSource = ReadingSelectionSource | 'reposition'

const COORDINATE_EPSILON = 1.5
const KEYBOARD_SELECTION_THROTTLE_MS = 40
const POINTER_SELECTION_SETTLE_MS = 120
const DISMISS_SELECTION_SUPPRESS_MS = 500

function compareBoundaryPoints(aNode: Node, aOffset: number, bNode: Node, bOffset: number): number {
  if (aNode === bNode) return aOffset - bOffset
  try {
    const a = document.createRange()
    a.setStart(aNode, aOffset)
    a.collapse(true)
    const b = document.createRange()
    b.setStart(bNode, bOffset)
    b.collapse(true)
    return a.compareBoundaryPoints(Range.START_TO_START, b)
  } catch {
    const position = aNode.compareDocumentPosition(bNode)
    if (position & Node.DOCUMENT_POSITION_FOLLOWING) return -1
    if (position & Node.DOCUMENT_POSITION_PRECEDING) return 1
    return 0
  }
}

function isForwardSelection(selection: Selection): boolean {
  return compareBoundaryPoints(
    selection.anchorNode as Node,
    selection.anchorOffset,
    selection.focusNode as Node,
    selection.focusOffset,
  ) <= 0
}

function focusEndpointRect(selection: Selection): DOMRect | DOMRectReadOnly | null {
  if (!selection.focusNode) return null
  try {
    const focus = document.createRange()
    focus.setStart(selection.focusNode, selection.focusOffset)
    focus.collapse(true)
    return [...focus.getClientRects()].find(isNonZeroSelectionRect) ?? null
  } catch {
    return null
  }
}

function anchorForSelection(
  selection: Selection,
  range: Range,
  source: SelectionSource,
  pointer: Point | undefined,
  direction: 'forward' | 'backward',
): ToolbarRect | null {
  return chooseSelectionAnchor([...range.getClientRects()], {
    source: source === 'reposition' ? 'keyboard' : source,
    pointer,
    direction,
    focusRect: focusEndpointRect(selection),
  })
}

function selectionLine(raw: NoteRawData, text: string): number {
  const index = raw.content.indexOf(text)
  if (index < 0) return 1
  return raw.content.slice(0, index).split('\n').length
}

/**
 * Read the browser-owned selection without mutating it. The selection remains
 * native; this function only snapshots the smallest set of owned values.
 */
export function readReadingSelection(
  raw: NoteRawData | null,
  canvas: HTMLElement | null,
  source: SelectionSource,
  pointer?: Point,
): ReadingSelectionSnapshot | null {
  if (!raw || !canvas) return null
  const selection = window.getSelection()
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed || !selection.anchorNode || !selection.focusNode) return null
  const range = selection.getRangeAt(0)
  if (!canvas.contains(range.commonAncestorContainer)) return null
  const text = selection.toString()
  const trimmed = text.trim()
  if (!trimmed) return null
  const visibleText = raw.content.includes(text) ? text : raw.content.includes(trimmed) ? trimmed : trimmed
  const direction = isForwardSelection(selection) ? 'forward' : 'backward'
  const anchorRect = anchorForSelection(selection, range, source === 'reposition' ? 'keyboard' : source, pointer, direction)
  if (!anchorRect) return null
  return {
    text: visibleText,
    startContainer: range.startContainer,
    startOffset: range.startOffset,
    endContainer: range.endContainer,
    endOffset: range.endOffset,
    anchorRect,
    source: source === 'reposition' ? 'keyboard' : source,
    line: selectionLine(raw, visibleText),
    direction,
  }
}

function sameNativeRange(a: ReadingSelectionSnapshot, b: ReadingSelectionSnapshot): boolean {
  return a.text === b.text
    && a.startContainer === b.startContainer
    && a.startOffset === b.startOffset
    && a.endContainer === b.endContainer
    && a.endOffset === b.endOffset
    && a.direction === b.direction
}

function sameSnapshot(a: ReadingSelectionSnapshot | null, b: ReadingSelectionSnapshot | null): boolean {
  if (!a || !b) return a === b
  return a.text === b.text
    && a.startContainer === b.startContainer
    && a.startOffset === b.startOffset
    && a.endContainer === b.endContainer
    && a.endOffset === b.endOffset
    && a.source === b.source
    && a.direction === b.direction
    && Math.abs(a.anchorRect.top - b.anchorRect.top) < COORDINATE_EPSILON
    && Math.abs(a.anchorRect.left - b.anchorRect.left) < COORDINATE_EPSILON
    && Math.abs(a.anchorRect.height - b.anchorRect.height) < COORDINATE_EPSILON
}

export function useReadingSelection(options: ReadingSelectionOptions): ReadingSelectionBindings {
  const { raw, canvasRef, onChange, onController } = options
  const [phase, setPhase] = useState<ReadingSelectionPhase>('idle')
  const [snapshot, setSnapshot] = useState<ReadingSelectionSnapshot | null>(null)
  const phaseRef = useRef<ReadingSelectionPhase>('idle')
  const snapshotRef = useRef<ReadingSelectionSnapshot | null>(null)
  const dismissedSelectionRef = useRef<ReadingSelectionSnapshot | null>(null)
  const suppressRecaptureUntilRef = useRef(0)
  const pointerRef = useRef<Point | undefined>(undefined)
  const pointerCommitAtRef = useRef(0)
  const frameRef = useRef<number | null>(null)
  const keyboardTimerRef = useRef<number | null>(null)

  const setCurrentPhase = useCallback((next: ReadingSelectionPhase): void => {
    phaseRef.current = next
    setPhase(next)
  }, [])

  const clear = useCallback((): void => {
    if (frameRef.current !== null) cancelAnimationFrame(frameRef.current)
    frameRef.current = null
    pointerRef.current = undefined
    const hadSelection = phaseRef.current !== 'idle' || snapshotRef.current !== null
    if (snapshotRef.current) dismissedSelectionRef.current = snapshotRef.current
    if (hadSelection) suppressRecaptureUntilRef.current = performance.now() + DISMISS_SELECTION_SUPPRESS_MS
    snapshotRef.current = null
    if (hadSelection) {
      setCurrentPhase('idle')
      setSnapshot(null)
      onChange(null)
    }
  }, [onChange, setCurrentPhase])

  // Toolbar dismissal must not synchronously feed the still-native selection
  // back through the parent. The next pointer gesture explicitly re-arms it.
  const dismiss = useCallback((): void => {
    if (frameRef.current !== null) cancelAnimationFrame(frameRef.current)
    frameRef.current = null
    pointerRef.current = undefined
    if (snapshotRef.current) dismissedSelectionRef.current = snapshotRef.current
    suppressRecaptureUntilRef.current = performance.now() + DISMISS_SELECTION_SUPPRESS_MS
    snapshotRef.current = null
    phaseRef.current = 'idle'
  }, [])

  const commit = useCallback((next: ReadingSelectionSnapshot | null): void => {
    if (!next) {
      clear()
      return
    }
    if (performance.now() < suppressRecaptureUntilRef.current) return
    if (dismissedSelectionRef.current) return
    const current = snapshotRef.current
    if (current && sameNativeRange(current, next)) {
      const stable = current.source === next.source ? next : { ...next, source: current.source }
      if (!sameSnapshot(current, stable)) {
        snapshotRef.current = stable
        setSnapshot(stable)
        onChange(stable)
      }
      setCurrentPhase('committed')
      return
    }
    snapshotRef.current = next
    setSnapshot(next)
    setCurrentPhase('committed')
    onChange(next)
  }, [clear, onChange, setCurrentPhase])

  const readFinal = useCallback((source: ReadingSelectionSource, pointer?: Point): void => {
    const next = readReadingSelection(raw, canvasRef.current, source, pointer)
    if (!next && source === 'keyboard' && snapshotRef.current?.source === 'pointer') return
    commit(next)
  }, [canvasRef, commit, raw])

  const finishPointerSelection = useCallback((event?: PointerEvent | ReactPointerEvent<HTMLElement>): void => {
    if (phaseRef.current !== 'selecting') return
    if (event) pointerRef.current = { clientX: event.clientX, clientY: event.clientY }
    if (frameRef.current !== null) cancelAnimationFrame(frameRef.current)
    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = null
      pointerCommitAtRef.current = performance.now()
      readFinal('pointer', pointerRef.current)
    })
  }, [readFinal])

  const onPointerDown = useCallback((event: ReactPointerEvent<HTMLElement>): void => {
    pointerRef.current = { clientX: event.clientX, clientY: event.clientY }
    if (frameRef.current !== null) cancelAnimationFrame(frameRef.current)
    frameRef.current = null
    dismissedSelectionRef.current = null
    suppressRecaptureUntilRef.current = 0
    snapshotRef.current = null
    setSnapshot(null)
    onChange(null)
    setCurrentPhase('selecting')
  }, [onChange, setCurrentPhase])

  const onPointerUp = useCallback((event: ReactPointerEvent<HTMLElement>): void => {
    finishPointerSelection(event)
  }, [finishPointerSelection])

  const reposition = useCallback((): void => {
    if (phaseRef.current !== 'committed' || !snapshotRef.current) return
    const current = snapshotRef.current
    const next = readReadingSelection(raw, canvasRef.current, 'reposition')
    if (!next) {
      if (current.source === 'pointer') return
      clear()
      return
    }
    next.source = current.source
    next.direction = current.direction
    next.line = current.line
    if (!sameSnapshot(current, next)) {
      snapshotRef.current = next
      setSnapshot(next)
      onChange(next)
    }
  }, [canvasRef, clear, onChange, raw])

  const onScroll = useCallback((): void => {
    reposition()
  }, [reposition])

  useEffect(() => {
    const onWindowPointerUp = (event: PointerEvent): void => finishPointerSelection(event)
    if (phase === 'selecting') window.addEventListener('pointerup', onWindowPointerUp, true)
    return () => window.removeEventListener('pointerup', onWindowPointerUp, true)
  }, [finishPointerSelection, phase])

  useEffect(() => {
    const onSelectionChange = (): void => {
      if (phaseRef.current === 'selecting') return
      if (keyboardTimerRef.current !== null) return
      keyboardTimerRef.current = window.setTimeout(() => {
        keyboardTimerRef.current = null
        if (snapshotRef.current?.source === 'pointer' && performance.now() - pointerCommitAtRef.current < POINTER_SELECTION_SETTLE_MS) return
        const selection = window.getSelection()
        if (!selection || selection.isCollapsed) {
          if (phaseRef.current === 'committed' && snapshotRef.current?.source !== 'pointer') clear()
          return
        }
        readFinal('keyboard')
      }, KEYBOARD_SELECTION_THROTTLE_MS)
    }
    document.addEventListener('selectionchange', onSelectionChange, true)
    return () => {
      document.removeEventListener('selectionchange', onSelectionChange, true)
      if (keyboardTimerRef.current !== null) window.clearTimeout(keyboardTimerRef.current)
      keyboardTimerRef.current = null
    }
  }, [clear, readFinal])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const onResize = (): void => reposition()
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [canvasRef, reposition])

  useEffect(() => {
    dismissedSelectionRef.current = null
    suppressRecaptureUntilRef.current = 0
    clear()
  }, [clear, raw?.contentHash, raw?.vaultId, raw?.relPath])

  useEffect(() => {
    onController?.({ clear, dismiss })
    return () => onController?.(null)
  }, [clear, dismiss, onController])

  return { phase, snapshot, onPointerDown, onPointerUp, onScroll, clear }
}
