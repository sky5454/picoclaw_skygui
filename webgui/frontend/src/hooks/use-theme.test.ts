import { expect, it } from "vitest"

import { initializeAppearance, setAppearance, setThemePack } from "./use-theme"

const themePackKey = "picoclaw.webgui.themePack"

it("restores the day theme at startup, syncs storage, and preserves it in dark mode", () => {
  const dayStylesheet = document.createElement("link")
  dayStylesheet.id = "pc-day-stylesheet"
  document.head.append(dayStylesheet)
  localStorage.setItem(themePackKey, "default")
  initializeAppearance()
  expect(document.body.dataset.themePack).toBe("default")
  expect(dayStylesheet.media).toBe("not all")

  setAppearance("dark")
  setThemePack("studio")
  expect(document.body.dataset.themePack).toBe("studio")
  expect(localStorage.getItem(themePackKey)).toBe("studio")
  expect(document.body).toHaveAttribute("arco-theme", "dark")
  expect(dayStylesheet.media).toBe("not all")

  localStorage.setItem(themePackKey, "default")
  window.dispatchEvent(new StorageEvent("storage", { key: themePackKey }))
  expect(document.body.dataset.themePack).toBe("default")
  expect(dayStylesheet.media).toBe("not all")
  expect(document.body).toHaveAttribute("arco-theme", "dark")

  setAppearance("light")
  expect(document.body).not.toHaveAttribute("arco-theme")
  expect(document.body.dataset.themePack).toBe("default")

  localStorage.setItem(themePackKey, "studio")
  window.dispatchEvent(new StorageEvent("storage", { key: themePackKey }))
  expect(document.body.dataset.themePack).toBe("studio")
  expect(dayStylesheet.media).toBe("all")

  localStorage.removeItem(themePackKey)
  window.dispatchEvent(new StorageEvent("storage", { key: null }))
  expect(document.body.dataset.themePack).toBe("harbor")
  expect(dayStylesheet.media).toBe("not all")
  setThemePack("harbor")
  expect(localStorage.getItem(themePackKey)).toBe("harbor")

  setAppearance("dark")
  setThemePack("glass")
  expect(localStorage.getItem(themePackKey)).toBe("glass")
  expect(document.body).toHaveAttribute("arco-theme", "dark")
  expect(dayStylesheet.media).toBe("not all")

  setThemePack("harbor")
  localStorage.setItem(themePackKey, "glass")
  window.dispatchEvent(new StorageEvent("storage", { key: themePackKey }))
  expect(document.body.dataset.themePack).toBe("glass")
  expect(document.body).toHaveAttribute("arco-theme", "dark")
  setAppearance("light")
  expect(document.body.dataset.themePack).toBe("glass")
  expect(document.body).not.toHaveAttribute("arco-theme")
  dayStylesheet.remove()
})
