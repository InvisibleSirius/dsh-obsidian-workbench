export interface SelectionRectLike {
  top: number
  left: number
  right: number
  bottom: number
  width: number
  height: number
}

export interface SelectionPointer {
  clientX: number
  clientY: number
}

export interface SelectionAnchorGeometry {
  top: number
  left: number
  height: number
}

export type SelectionDirection = 'forward' | 'backward'

export function isNonZeroSelectionRect(rect: SelectionRectLike): boolean {
  return rect.width > 0 && rect.height > 0
}

function distanceToRect(rect: SelectionRectLike, point: SelectionPointer): number {
  const dx = point.clientX < rect.left ? rect.left - point.clientX : point.clientX > rect.right ? point.clientX - rect.right : 0
  const dy = point.clientY < rect.top ? rect.top - point.clientY : point.clientY > rect.bottom ? point.clientY - rect.bottom : 0
  return dx * dx + dy * dy
}

export function nearestSelectionRect(rects: SelectionRectLike[], point: SelectionPointer): SelectionRectLike | null {
  const visible = rects.filter(isNonZeroSelectionRect)
  if (!visible.length) return null
  return visible.reduce((nearest, rect) => distanceToRect(rect, point) < distanceToRect(nearest, point) ? rect : nearest)
}

function clampX(rect: SelectionRectLike, x: number): number {
  return Math.min(Math.max(x, rect.left), rect.right)
}

/**
 * Choose the toolbar anchor from line fragments rather than the range's large
 * bounding box. Pointer drags use the nearest fragment; keyboard selections
 * use the focus endpoint and fall back to the visible focus-side fragment.
 */
export function chooseSelectionAnchor(
  rects: SelectionRectLike[],
  options: { source: 'pointer' | 'keyboard'; pointer?: SelectionPointer; direction: SelectionDirection; focusRect?: SelectionRectLike | null },
): SelectionAnchorGeometry | null {
  const visible = rects.filter(isNonZeroSelectionRect)
  if (!visible.length) return null
  if (options.source === 'pointer' && options.pointer) {
    const nearest = nearestSelectionRect(visible, options.pointer)
    if (!nearest) return null
    return { top: nearest.top, left: clampX(nearest, options.pointer.clientX), height: Math.max(1, nearest.height) }
  }
  if (options.focusRect && isNonZeroSelectionRect(options.focusRect)) {
    return {
      top: options.focusRect.top,
      left: options.direction === 'forward' ? options.focusRect.right : options.focusRect.left,
      height: Math.max(1, options.focusRect.height),
    }
  }
  const fallback = options.direction === 'forward' ? visible[visible.length - 1] : visible[0]
  return {
    top: fallback.top,
    left: options.direction === 'forward' ? fallback.right : fallback.left,
    height: Math.max(1, fallback.height),
  }
}

export function coordinateChanged(a: SelectionAnchorGeometry, b: SelectionAnchorGeometry, epsilon = 1.5): boolean {
  return Math.abs(a.top - b.top) >= epsilon || Math.abs(a.left - b.left) >= epsilon || Math.abs(a.height - b.height) >= epsilon
}
