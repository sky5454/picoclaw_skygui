import { fireEvent, render, screen } from "@testing-library/react"
import { expect, it, vi } from "vitest"

import type { ModelInfo } from "@/api/models"

import { ModelSelector } from "./model-selector"

function model(index: number, name: string): ModelInfo {
  return {
    index,
    model_name: name,
    model: name,
    api_key: "",
    enabled: true,
    available: true,
    status: "available",
    is_default: index === 0,
    is_virtual: false,
  }
}

it("retains model combobox keyboard selection with the chat-only control style", async () => {
  const change = vi.fn()
  const scale =
    "long-local-model-name-that-needs-to-be-ellipsized-in-small-windows"
  const scroll = Object.getOwnPropertyDescriptor(
    HTMLElement.prototype,
    "scrollIntoView",
  )
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
    value: vi.fn(),
    configurable: true,
  })
  const view = render(
    <ModelSelector
      defaultModelName="qwen4-basalt"
      apiKeyModels={[]}
      oauthModels={[]}
      localModels={[model(0, "qwen4-basalt"), model(1, scale)]}
      onValueChange={change}
    />,
  )
  try {
    const combo = screen.getByRole("combobox")
    expect(combo).toHaveClass("pc-chat-model-selector")
    expect(combo).toHaveAttribute("title", "qwen4-basalt")
    combo.focus()
    fireEvent.keyDown(combo, { key: "ArrowDown" })
    const option = await screen.findByRole("option", { name: scale })
    fireEvent.keyDown(option, { key: "Enter" })
    expect(change).toHaveBeenCalledExactlyOnceWith(scale)
  } finally {
    view.unmount()
    if (scroll)
      Object.defineProperty(HTMLElement.prototype, "scrollIntoView", scroll)
    else Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView")
  }
})

it("retains the current model label when its options are unavailable", () => {
  render(
    <ModelSelector
      defaultModelName="qwen4-basalt"
      apiKeyModels={[]}
      oauthModels={[]}
      localModels={[]}
      disabled
      onValueChange={() => {}}
    />,
  )
  const combo = screen.getByRole("combobox")
  expect(combo).toBeDisabled()
  expect(combo).toHaveTextContent("qwen4-basalt")
})
