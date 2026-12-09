import { useLayoutEffect, useRef } from 'react'

/**
 * Keeps the chat at the newest entry while the viewer is at the bottom, and
 * leaves it alone once they scroll up to read. Returns the scroll pane's ref
 * and its scroll handler.
 */
export function useStickToBottom(count: number) {
  const scroller = useRef<HTMLDivElement>(null)
  const atBottom = useRef(true)
  const onScroll = () => {
    const pane = scroller.current
    if (pane) atBottom.current = pane.scrollTop + pane.clientHeight >= pane.scrollHeight - 80
  }
  useLayoutEffect(() => {
    const pane = scroller.current
    if (count > 0 && atBottom.current && pane) pane.scrollTop = pane.scrollHeight
  }, [count])
  return { scroller, onScroll }
}
