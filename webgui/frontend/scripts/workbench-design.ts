import { createRequire } from "node:module"
import { dirname } from "node:path"

import { compileReviewColors, readStylesheet } from "picoclaw-review-themes"
import { type Plugin, normalizePath } from "vite"
import { type Component, h } from "vue"
import { renderToString } from "vue/server-renderer"

const load = createRequire(import.meta.url)
const names = [
  "apps",
  "book",
  "check-circle",
  "clock-circle",
  "close",
  "code",
  "down",
  "drag-dot",
  "edit",
  "file",
  "folder-add",
  "folder-delete",
  "fullscreen",
  "fullscreen-exit",
  "lark-color",
  "layout",
  "left",
  "link",
  "list",
  "menu-fold",
  "menu-unfold",
  "message",
  "mind-mapping",
  "moon-fill",
  "more",
  "plus",
  "right",
  "safe",
  "search",
  "send",
  "settings",
  "storage",
  "sun-fill",
  "tool",
  "user-group",
  "voice",
  "wechat",
  "github",
  "language",
  "loading",
  "export",
  "moon",
  "play-arrow",
  "poweroff",
  "sync",
  "sun",
]

export function workbenchTheme(themePackage = "@arco-design/web-vue"): Plugin {
  if (
    !/^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/.test(themePackage)
  ) {
    throw new Error("PICOCLAW_ARCO_THEME must name an installed theme package")
  }
  const entry =
    themePackage === "@arco-design/web-vue" ? "dist/arco.css" : "css/arco.css"
  const filename = normalizePath(load.resolve(`${themePackage}/${entry}`))
  const packageDirectory = dirname(dirname(filename))
  return {
    name: "picoclaw-arco-theme",
    enforce: "pre",
    resolveId(id) {
      if (id === "virtual:picoclaw-arco-theme.css") return filename
    },
    load(id) {
      if (id.split("?", 1)[0] !== filename) return
      this.addWatchFile(filename)
      const css = readStylesheet({ filename, packageDirectory })
      return `@layer theme, base, arco, components, utilities;\n@layer arco {\n${css}\n}`
    },
  }
}

/** Both renderers reference the same Arco artwork; icons add no runtime dependency. */
export function workbenchIcons(): Plugin {
  const icons = load("@arco-design/web-vue/lib/icon") as Record<
    string,
    Component
  >
  return {
    name: "picoclaw-arco-icons",
    async transformIndexHtml(html) {
      const symbols = await Promise.all(
        names.map(async (name) => {
          const componentName =
            "Icon" +
            name.replace(/(?:^|-)([a-z])/g, (_, c: string) => c.toUpperCase())
          const component = icons[componentName]
          if (!component) throw new Error(`Missing Arco icon: ${componentName}`)
          return (await renderToString(h(component)))
            .replace(/^<svg\b/, `<symbol id="pc-icon-${name}"`)
            .replace(/<\/svg>$/, "</symbol>")
        }),
      )
      const sprite = compileReviewColors(
        `<svg xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false" width="0" height="0" style="position:absolute;pointer-events:none">${symbols.join("")}</svg>`,
      )
      return html.replace("<body>", `<body>\n    ${sprite}`)
    },
  }
}
