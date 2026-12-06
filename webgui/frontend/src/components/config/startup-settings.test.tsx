import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { DevicesSection } from "@/components/config/config-sections"
import { EMPTY_FORM } from "@/components/config/form-model"

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))

const launchLabel = "pages.config.autostart_label"
const silentLabel = "pages.config.silent_start_label"
const launchHint = "pages.config.autostart_hint"
const settings = {
  form: EMPTY_FORM,
  onFieldChange: vi.fn(),
  autoStartEnabled: false,
  autoStartHint: launchHint,
  autoStartDisabled: false,
  autoStartSilent: true,
  autoStartFeedback: "",
  autoStartUpdateAvailable: false,
  autoStartUpdateRequested: false,
  onAutoStartChange: vi.fn(),
  onAutoStartSilentChange: vi.fn(),
  onAutoStartUpdateChange: vi.fn(),
}

describe("desktop startup settings", () => {
  it("exposes two independent labeled switches with their descriptions", () => {
    const onAutoStartChange = vi.fn()
    const onAutoStartSilentChange = vi.fn()
    render(
      <DevicesSection
        {...settings}
        onAutoStartChange={onAutoStartChange}
        onAutoStartSilentChange={onAutoStartSilentChange}
      />,
    )
    const launch = screen.getByRole("switch", { name: launchLabel })
    const silent = screen.getByRole("switch", { name: silentLabel })
    expect(launch).toHaveAccessibleDescription(launchHint)
    expect(silent).toHaveAccessibleDescription("pages.config.silent_start_hint")
    expect(launch).not.toBeChecked()
    expect(silent).toBeChecked()
    fireEvent.click(silent)
    expect(onAutoStartSilentChange).toHaveBeenCalledWith(false)
    expect(onAutoStartChange).not.toHaveBeenCalled()
    fireEvent.click(launch)
    expect(onAutoStartChange).toHaveBeenCalledWith(true)
  })

  it("disables unavailable controls and announces startup errors", () => {
    render(
      <DevicesSection
        {...settings}
        autoStartDisabled
        autoStartFeedback="pages.config.autostart_load_error"
      />,
    )
    expect(screen.getByRole("switch", { name: launchLabel })).toBeDisabled()
    expect(screen.getByRole("switch", { name: silentLabel })).toBeDisabled()
    expect(screen.getByRole("status")).toHaveTextContent(
      "pages.config.autostart_load_error",
    )
  })
})
