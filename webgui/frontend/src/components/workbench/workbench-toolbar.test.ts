import { fireEvent, screen, waitFor, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { type App, createApp, shallowReactive } from "vue"

import { desktop } from "@/lib/desktop"

import type { ToolbarPreferences, ToolbarWorkspace } from "./shell-types"
import WorkbenchToolbar from "./workbench-toolbar.vue"

vi.mock("@/lib/desktop", () => ({ desktop: vi.fn() }))

let app: App | undefined
let fixture: HTMLElement | undefined

function renderToolbar({ restartRequired = false } = {}) {
  const preferences = shallowReactive<ToolbarPreferences>({
    language: "en",
    theme: "light",
    themePack: "studio",
    appearance: "system",
    labels: {
      toolbar: "Workbench actions",
      language: "Language",
      switchToLight: "Switch to light mode",
      switchToDark: "Switch to dark mode",
      followSystem: "Follow system appearance",
      dayTheme: "Daytime theme",
      dayThemeDefault: "Arco Default",
      dayThemeStudio: "DigitForce",
      dayThemeHarbor: "Coral Harbor",
      dayThemeGlass: "Liquid Glass",
    },
    setLanguage: vi.fn(),
    setAppearance: vi.fn(),
    setThemePack: vi.fn((pack) => {
      preferences.themePack = pack
    }),
  })
  const gateway = {
    label: "Stop gateway",
    detail: "Gateway running",
    stateLabel: "Running",
    attention: false,
    icon: "poweroff" as const,
    disabled: false,
    running: true,
    restartLabel: "Restart gateway",
    restartDetail: "Configuration changed",
    restartRequired,
    restartDisabled: false,
    start: vi.fn(async () => undefined),
    stop: vi.fn(async () => undefined),
    restart: vi.fn(async () => undefined),
  }
  const state = shallowReactive<ToolbarWorkspace>({
    labels: {
      search: "Search",
      fullscreen: "Enter full screen",
      exitFullscreen: "Exit full screen",
      docs: "Documentation",
      github: "GitHub",
      more: "More actions",
      cancel: "Cancel",
      stopTitle: "Stop the gateway?",
      stopDescription: "Active chat will be disconnected.",
      stopConfirm: "Confirm stop",
      logout: "Sign out",
      logoutDescription: "Sign out of the dashboard.",
      logoutConfirm: "Confirm sign out",
      logoutPending: "Signing out…",
      logoutFailed: "Sign out failed. Try again.",
    },
    gateway,
    openSearch: vi.fn(),
    logout: vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true),
  })
  fixture = document.createElement("div")
  document.body.append(fixture)
  app = createApp(WorkbenchToolbar, { preferences, workspace: state })
  app.mount(fixture)
  return { state, gateway, preferences }
}

afterEach(() => {
  app?.unmount()
  fixture?.remove()
  app = undefined
  fixture = undefined
  vi.mocked(desktop).mockReset()
})

describe("Workbench Arco toolbar", () => {
  it("offers language and sign out directly and keeps More focused on secondary actions", async () => {
    const { state, preferences } = renderToolbar()
    const toolbar = screen.getByRole("toolbar", { name: "Workbench actions" })
    expect(
      within(toolbar)
        .getAllByRole("button")
        .map((button) => button.getAttribute("aria-label")),
    ).toEqual([
      "Search",
      "Language",
      "Switch to dark mode",
      "More actions",
      "Sign out",
    ])
    fireEvent.click(within(toolbar).getByRole("button", { name: "Search" }))
    expect(state.openSearch).toHaveBeenCalledOnce()

    const language = within(toolbar).getByRole("button", { name: "Language" })
    expect(language).toHaveClass("arco-btn")
    fireEvent.keyDown(language, { key: "ArrowDown" })
    const languageList = await screen.findByRole("menu", { name: "Language" })
    expect(
      within(languageList)
        .getAllByRole("menuitemradio")
        .map((option) => option.textContent?.trim()),
    ).toEqual(["简体中文", "English", "Čeština"])
    expect(
      within(languageList).getByRole("menuitemradio", {
        name: "English",
        checked: true,
      }),
    ).toBeInTheDocument()
    fireEvent.click(
      within(languageList).getByRole("menuitemradio", { name: "Čeština" }),
    )
    expect(preferences.setLanguage).toHaveBeenCalledWith("cs")
    expect(language).toHaveFocus()

    const more = within(toolbar).getByRole("button", { name: "More actions" })
    expect(more).toHaveAttribute("data-tour", "docs-button")
    fireEvent.keyDown(more, { key: "ArrowDown" })
    const moreList = await screen.findByRole("menu", { name: "More actions" })
    expect(
      within(moreList).getByRole("menuitem", { name: "Documentation" }),
    ).toBeInTheDocument()
    expect(
      within(moreList).getByRole("menuitem", { name: "GitHub" }),
    ).toBeInTheDocument()
    expect(
      within(moreList).queryByRole("menuitem", {
        name: /config|sign out|language/i,
      }),
    ).toBeNull()
    const dayTheme = within(moreList).getByRole("group", {
      name: "Daytime theme",
    })
    const digitForce = within(dayTheme).getByRole("menuitemradio", {
      name: "DigitForce",
      checked: true,
    })
    fireEvent.keyDown(digitForce, { key: "ArrowUp" })
    const arco = within(dayTheme).getByRole("menuitemradio", {
      name: "Arco Default",
    })
    expect(arco).toHaveFocus()
    fireEvent.keyDown(arco, { key: "Enter" })
    expect(preferences.setThemePack).toHaveBeenCalledWith("default")
    expect(preferences.setAppearance).not.toHaveBeenCalled()
    await waitFor(() => expect(arco).toHaveAttribute("aria-checked", "true"))
    fireEvent.keyDown(arco, { key: "End" })
    const glass = within(dayTheme).getByRole("menuitemradio", {
      name: "Liquid Glass",
    })
    expect(glass).toHaveFocus()
    expect(glass.querySelector('[data-theme-option="glass"]')).toHaveAttribute(
      "aria-hidden",
      "true",
    )
    fireEvent.keyDown(glass, { key: "Enter" })
    expect(preferences.setThemePack).toHaveBeenCalledWith("glass")
    await waitFor(() => expect(glass).toHaveAttribute("aria-checked", "true"))
    fireEvent.keyDown(glass, { key: "ArrowUp" })
    const harbor = within(dayTheme).getByRole("menuitemradio", {
      name: "Coral Harbor",
    })
    expect(harbor).toHaveFocus()
    expect(harbor.querySelector('[data-theme-option="harbor"]')).toHaveAttribute(
      "aria-hidden",
      "true",
    )
    fireEvent.keyDown(harbor, { key: " " })
    expect(preferences.setThemePack).toHaveBeenCalledWith("harbor")
    await waitFor(() => expect(harbor).toHaveAttribute("aria-checked", "true"))
    expect(arco).toHaveAttribute("aria-checked", "false")
    expect(glass).toHaveAttribute("aria-checked", "false")
    fireEvent.keyDown(harbor, { key: "Escape" })
    expect(more).toHaveFocus()
  })

  it("opens documentation through the desktop and reports the native full screen state", async () => {
    const openExternal = vi.fn(async () => undefined)
    const fullscreen = vi.fn(async (toggle?: boolean) => Boolean(toggle))
    vi.mocked(desktop).mockReturnValue({
      pickFiles: vi.fn(),
      pickDirectory: vi.fn(),
      saveFile: vi.fn(),
      copyText: vi.fn(),
      openExternal,
      fullscreen,
      setWorkbenchBusy: vi.fn(),
    })
    renderToolbar()
    const more = screen.getByRole("button", { name: "More actions" })
    fireEvent.keyDown(more, { key: "ArrowDown" })
    fireEvent.click(await screen.findByRole("menuitem", { name: "Documentation" }))
    expect(openExternal).toHaveBeenCalledWith("https://afjcjsbx.github.io/picoclaw/")

    fireEvent.keyDown(more, { key: "ArrowDown" })
    fireEvent.click(await screen.findByRole("menuitem", { name: "Enter full screen" }))
    expect(fullscreen).toHaveBeenCalledWith(true)

    fireEvent.keyDown(more, { key: "ArrowDown" })
    expect(await screen.findByRole("menuitem", { name: "Exit full screen" })).toBeVisible()
  })

  it("switches to the opposite resolved theme and lets More restore or freeze the system preference", async () => {
    const { preferences } = renderToolbar()
    const toDark = screen.getByRole("button", { name: "Switch to dark mode" })
    fireEvent.click(toDark)
    expect(preferences.setAppearance).toHaveBeenLastCalledWith("dark")
    expect(screen.queryByRole("menu")).toBeNull()

    preferences.theme = "dark"
    const toLight = await screen.findByRole("button", {
      name: "Switch to light mode",
    })
    fireEvent.click(toLight)
    expect(preferences.setAppearance).toHaveBeenLastCalledWith("light")

    const more = screen.getByRole("button", { name: "More actions" })
    fireEvent.keyDown(more, { key: "ArrowDown" })
    const following = await screen.findByRole("menuitemcheckbox", {
      name: "Follow system appearance",
      checked: true,
    })
    following.focus()
    fireEvent.keyDown(following, { key: "Enter" })
    expect(preferences.setAppearance).toHaveBeenLastCalledWith("dark")
    expect(more).toHaveFocus()

    preferences.appearance = "dark"
    await waitFor(() => expect(more).toHaveAttribute("aria-expanded", "false"))
    fireEvent.keyDown(more, { key: "ArrowDown" })
    const frozen = await screen.findByRole("menuitemcheckbox", {
      name: "Follow system appearance",
      checked: false,
    })
    frozen.focus()
    fireEvent.keyDown(frozen, { key: " " })
    expect(preferences.setAppearance).toHaveBeenLastCalledWith("system")
  })

  it("shares gateway options with the bridge and confirms stop", async () => {
    const { state, gateway } = renderToolbar({ restartRequired: true })
    const toolbar = screen.getByRole("toolbar", { name: "Workbench actions" })
    const more = within(toolbar).getByRole("button", { name: "More actions" })
    const restart = within(toolbar).getByRole("button", {
      name: "Restart gateway",
    })
    expect(restart).toHaveAccessibleDescription("Configuration changed")
    fireEvent.click(restart)
    expect(gateway.restart).toHaveBeenCalledOnce()

    expect(
      within(toolbar).queryByRole("button", { name: "Stop gateway" }),
    ).toBeNull()
    fireEvent.keyDown(more, { key: "ArrowDown" })
    const ordinaryStop = await screen.findByRole("menuitem", {
      name: /Stop gateway.*Running/,
    })
    fireEvent.click(ordinaryStop)
    const stopDialog = await screen.findByRole("dialog", {
      name: "Stop the gateway?",
    })
    expect(gateway.stop).not.toHaveBeenCalled()
    fireEvent.click(
      within(stopDialog).getByRole("button", { name: "Confirm stop" }),
    )
    await waitFor(() => expect(gateway.stop).toHaveBeenCalledOnce())

    state.gateway = {
      ...gateway,
      label: "Start gateway",
      icon: "play-arrow",
      running: false,
      disabled: true,
      attention: true,
      detail: "Credentials required",
    }
    const disabledStart = await within(toolbar).findByRole("button", {
      name: "Start gateway",
    })
    expect(disabledStart).toHaveAccessibleDescription("Credentials required")
    fireEvent.click(disabledStart)
    expect(gateway.start).not.toHaveBeenCalled()

    state.gateway = { ...state.gateway, disabled: false }
    await waitFor(() =>
      expect(disabledStart).not.toHaveAttribute("aria-disabled"),
    )
    fireEvent.click(disabledStart)
    expect(gateway.start).toHaveBeenCalledOnce()
  })

  it("keeps the native confirmation open and offers retry when logout fails", async () => {
    const { state } = renderToolbar()
    const signOut = screen.getByRole("button", { name: "Sign out" })
    expect(signOut).toHaveClass("arco-btn")
    signOut.focus()
    fireEvent.click(signOut)
    const canceledDialog = await screen.findByRole("dialog", {
      name: "Sign out",
    })
    fireEvent.click(
      within(canceledDialog).getByRole("button", { name: "Cancel" }),
    )
    await waitFor(() => expect(signOut).toHaveFocus())
    expect(state.logout).not.toHaveBeenCalled()

    fireEvent.click(signOut)
    const dialog = await screen.findByRole("dialog", { name: "Sign out" })
    expect(state.logout).not.toHaveBeenCalled()

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Confirm sign out" }),
    )
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "Sign out failed",
    )
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Confirm sign out" }),
    )
    await waitFor(() => expect(state.logout).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(dialog).not.toBeVisible())
  })
})
