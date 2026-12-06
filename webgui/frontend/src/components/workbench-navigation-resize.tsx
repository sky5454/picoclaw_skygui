import { type RefObject, useEffect, useRef, useState } from "react"
import { useTranslation } from "react-i18next"

interface SizeLimits {
  min: number
  max: number
  width: number
}

export function NavigationResizeHandle({
  navigationId,
  navigationRef,
  onCollapse,
  onResize,
}: {
  navigationId: string
  navigationRef: RefObject<HTMLElement | null>
  onCollapse: () => void
  onResize: (width: number) => void
}) {
  const { t } = useTranslation()
  const minProbeRef = useRef<HTMLSpanElement>(null)
  const maxProbeRef = useRef<HTMLSpanElement>(null)
  const dragRef = useRef<{
    pointerId: number
    startX: number
    width: number
  } | null>(null)
  const [limits, setLimits] = useState<SizeLimits>({ min: 0, max: 0, width: 0 })

  useEffect(() => {
    const nav = navigationRef.current
    const minProbe = minProbeRef.current
    const maxProbe = maxProbeRef.current
    if (!nav || !minProbe || !maxProbe) return

    const readSizes = () => {
      const min = minProbe.getBoundingClientRect().width
      const max = Math.max(min, maxProbe.getBoundingClientRect().width)
      const width = nav.getBoundingClientRect().width
      setLimits((previous) =>
        previous.min === min && previous.max === max && previous.width === width
          ? previous
          : { min, max, width },
      )
    }
    readSizes()
    const observer = new ResizeObserver(readSizes)
    observer.observe(nav)
    observer.observe(minProbe)
    observer.observe(maxProbe)
    return () => observer.disconnect()
  }, [navigationRef])

  const resize = (width: number) =>
    onResize(Math.min(limits.max, Math.max(limits.min, width)))

  return (
    <>
      <span
        className="pc-navigation-size-probe pc-navigation-min"
        ref={minProbeRef}
        aria-hidden="true"
      />
      <span
        className="pc-navigation-size-probe pc-navigation-max"
        ref={maxProbeRef}
        aria-hidden="true"
      />
      <div
        role="separator"
        tabIndex={0}
        aria-controls={navigationId}
        aria-orientation="vertical"
        aria-label={t("chat.resizeSidebar", { defaultValue: "Resize sidebar" })}
        aria-valuemin={Math.round(limits.min)}
        aria-valuemax={Math.round(limits.max)}
        aria-valuenow={Math.round(
          Math.min(limits.max, Math.max(limits.min, limits.width)),
        )}
        className="pc-navigation-resize"
        onPointerDown={(event) => {
          if (event.button !== 0) return
          event.currentTarget.setPointerCapture(event.pointerId)
          dragRef.current = {
            pointerId: event.pointerId,
            startX: event.clientX,
            width: limits.width,
          }
        }}
        onPointerMove={(event) => {
          const drag = dragRef.current
          if (!drag || drag.pointerId !== event.pointerId) return
          resize(drag.width + event.clientX - drag.startX)
        }}
        onPointerUp={() => {
          dragRef.current = null
        }}
        onPointerCancel={() => {
          dragRef.current = null
        }}
        onLostPointerCapture={() => {
          dragRef.current = null
        }}
        onKeyDown={(event) => {
          const step = (limits.max - limits.min) / 20
          switch (event.key) {
            case "ArrowLeft":
              resize(limits.width - step)
              break
            case "ArrowRight":
              resize(limits.width + step)
              break
            case "Home":
              resize(limits.min)
              break
            case "End":
              resize(limits.max)
              break
            case "Enter":
              onCollapse()
              break
            default:
              return
          }
          event.preventDefault()
        }}
      />
    </>
  )
}
