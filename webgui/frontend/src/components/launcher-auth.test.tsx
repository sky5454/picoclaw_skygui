import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { setAppearance } from "@/hooks/use-theme"
import i18n from "@/i18n"
import { Route as LoginRoute } from "@/routes/launcher-login"
import { Route as SetupRoute } from "@/routes/launcher-setup"

const mocks = vi.hoisted(() => ({
  status: vi.fn(),
  login: vi.fn(),
  setup: vi.fn(),
}))

vi.mock("@/api/launcher-auth", () => ({
  getLauncherAuthStatus: mocks.status,
  postLauncherDashboardLogin: mocks.login,
  postLauncherDashboardSetup: mocks.setup,
}))

const LoginPage = LoginRoute.options.component!
const SetupPage = SetupRoute.options.component!

beforeEach(async () => {
  await i18n.changeLanguage("en")
  mocks.status.mockResolvedValue({ initialized: true, authenticated: false })
  setAppearance("system")
})

afterEach(() => {
  vi.clearAllMocks()
  setAppearance("system")
})

describe("Launcher authentication screens", () => {
  it.each([
    { component: LoginPage, heading: "Sign in" },
    { component: SetupPage, heading: "Set dashboard password" },
  ])(
    "uses the shared branding and preference controls on $heading",
    async ({ component: Page, heading }) => {
      render(<Page />)
      expect(
        screen.getByRole("heading", { level: 1, name: heading }),
      ).toBeInTheDocument()
      expect(screen.getByRole("img", { name: "PicoClaw" })).toHaveAttribute(
        "src",
        "/picoclaw-wordmark.png",
      )
      expect(
        screen
          .getByRole("banner")
          .querySelector('img[src="/picoclaw-mascot.webp"]'),
      ).toHaveAttribute("alt", "")
      const toolbar = screen.getByRole("toolbar", { name: "Workbench actions" })
      const language = within(toolbar).getByRole("button", { name: "Language" })
      const appearance = within(toolbar).getByRole("button", {
        name: "Switch to dark mode",
      })
      expect(language).toHaveClass(
        "arco-btn-outline",
        "arco-btn-shape-circle",
        "arco-btn-size-medium",
      )
      expect(appearance).toHaveClass(
        "arco-btn-outline",
        "arco-btn-shape-circle",
        "arco-btn-size-medium",
      )
      expect(within(toolbar).getAllByRole("button")).toHaveLength(2)

      language.focus()
      fireEvent.keyDown(language, { key: "ArrowRight" })
      expect(appearance).toHaveFocus()
      fireEvent.click(appearance)
      expect(document.body).toHaveAttribute("arco-theme", "dark")
      expect(
        await screen.findByRole("button", { name: "Switch to light mode" }),
      ).toBe(appearance)
      const followSystem = within(toolbar).getByRole("button", {
        name: "Follow system appearance",
      })
      expect(followSystem).toHaveClass("arco-btn-text")
      expect(screen.queryByRole("menu")).toBeNull()
      fireEvent.click(followSystem)
      expect(document.body).not.toHaveAttribute("arco-theme")
      await waitFor(() => expect(followSystem).not.toBeInTheDocument())
      expect(appearance).toHaveFocus()

      fireEvent.keyDown(language, { key: "ArrowDown" })
      const czech = await screen.findByRole("menuitemradio", {
        name: "Čeština",
      })
      fireEvent.click(czech)
      expect(
        await screen.findByRole("toolbar", { name: "Akce pracoviště" }),
      ).toBeInTheDocument()
    },
  )

  it("submits the login form to the existing API and reports invalid credentials", async () => {
    mocks.login.mockResolvedValue({ ok: false, status: 401, error: "" })
    render(<LoginPage />)

    const password = screen.getByLabelText("Password")
    expect(password).toHaveAttribute("autocomplete", "current-password")
    fireEvent.change(password, { target: { value: "example-password" } })
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }))
    expect(mocks.login).toHaveBeenCalledWith("example-password")
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /invalid|incorrect/i,
    )
  })

  it("validates the setup confirmation before submitting to the existing API", async () => {
    mocks.setup.mockResolvedValue({ ok: false, error: "Setup rejected" })
    render(<SetupPage />)

    const password = screen.getByLabelText("Password", { exact: true })
    const confirmation = screen.getByLabelText("Confirm password")
    expect(password).toHaveAttribute("autocomplete", "new-password")
    expect(confirmation).toHaveAttribute("autocomplete", "new-password")
    fireEvent.change(password, { target: { value: "example-password" } })
    fireEvent.change(confirmation, { target: { value: "mismatch-password" } })
    const submit = screen.getByRole("button", {
      name: /set password|save password/i,
    })
    fireEvent.click(submit)
    expect(mocks.setup).not.toHaveBeenCalled()
    expect(await screen.findByRole("alert")).toHaveTextContent(/match/i)
    fireEvent.change(confirmation, { target: { value: "example-password" } })
    fireEvent.click(submit)
    expect(mocks.setup).toHaveBeenCalledWith(
      "example-password",
      "example-password",
    )
    expect(await screen.findByRole("alert")).toHaveTextContent("Setup rejected")
  })
})
