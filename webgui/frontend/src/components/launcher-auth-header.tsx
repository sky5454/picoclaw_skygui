import { useLayoutEffect, useRef, useState } from "react"
import { createApp, shallowReactive } from "vue"

import { useWorkbenchPreferences } from "@/components/workbench-preferences"
import LauncherToolbar from "@/components/workbench/launcher-toolbar.vue"

export function LauncherAuthHeader() {
  const preferences = useWorkbenchPreferences()
  const parent = useRef<HTMLDivElement>(null)
  const [state] = useState(() => shallowReactive({ preferences }))

  useLayoutEffect(() => {
    Object.assign(state, { preferences })
  }, [preferences, state])
  useLayoutEffect(() => {
    if (!parent.current) return
    const app = createApp(LauncherToolbar, { state })
    app.mount(parent.current)
    return () => app.unmount()
  }, [state])

  return (
    <header className="pc-appbar h-14 shrink-0">
      <div className="flex shrink-0 items-center gap-1.5">
        <img
          className="pc-mascot"
          src="/picoclaw-mascot.webp"
          width={400}
          height={349}
          alt=""
        />
        <span className="pc-wordmark">
          <img
            src="/picoclaw-wordmark.png"
            width={345}
            height={43}
            alt="PicoClaw"
          />
        </span>
      </div>
      <div ref={parent} />
    </header>
  )
}
