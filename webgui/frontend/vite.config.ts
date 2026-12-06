import path from "path"

import tailwindcss from "@tailwindcss/vite"
import { tanstackRouter } from "@tanstack/router-plugin/vite"
import react from "@vitejs/plugin-react"
import vue from "@vitejs/plugin-vue"
import { compileStylesheet } from "picoclaw-review-themes"
import { defineConfig } from "vite"

import { workbenchIcons, workbenchTheme } from "./scripts/workbench-design.ts"

const launcher = new URL(
  process.env.PICOCLAW_DEV_BACKEND || "http://127.0.0.1:18800",
)
if (
  launcher.protocol !== "http:" ||
  !["localhost", "127.0.0.1", "[::1]"].includes(launcher.hostname)
) {
  throw new Error("The development Launcher must use a local loopback address")
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    tanstackRouter({
      target: "react",
      autoCodeSplitting: true,
    }),
    react(),
    vue(),
    workbenchTheme(process.env.PICOCLAW_ARCO_THEME),
    tailwindcss(),
    workbenchIcons(),
  ],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
    },
  },
  build: {
    cssMinify: false,
    chunkSizeWarningLimit: 2048,
  },
  css: {
    postcss: {
      plugins: [
        {
          postcssPlugin: "picoclaw-oklch",
          OnceExit(root, { postcss }) {
            const original = root.toString()
            const normalized = compileStylesheet(original)
            if (normalized !== original) {
              const replacement = postcss.parse(normalized, {
                from: root.source?.input.file,
              })
              root.removeAll()
              root.append(replacement.nodes)
            }
          },
        },
      ],
    },
  },
  server: {
    host: "127.0.0.1",
    proxy: {
      "/api": {
        target: launcher.origin,
        changeOrigin: false,
      },
      "/pico/media": {
        target: launcher.origin,
        changeOrigin: true,
      },
      "/pico/ws": {
        target: launcher.origin.replace(/^http:/, "ws:"),
        ws: true,
      },
    },
  },
})
