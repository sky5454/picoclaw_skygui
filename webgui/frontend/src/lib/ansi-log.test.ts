import { describe, expect, it } from "vitest"

import { parseAnsiSegments } from "./ansi-log"

const absoluteOklch = /^oklch\([\d.]+ [\d.]+ (?:[\d.]+|none)\)$/

describe("ANSI log colors", () => {
  it("emits absolute OKLCH for every indexed color", () => {
    const line = Array.from(
      { length: 256 },
      (_, index) => `\x1b[38;5;${index}m+`,
    ).join("")
    const segments = parseAnsiSegments(line)

    expect(segments).toHaveLength(256)
    segments.forEach(({ style }) => expect(style.color).toMatch(absoluteOklch))
    expect(segments[16].style.color).toBe("oklch(0 0 none)")
    expect(segments[231].style.color).toBe("oklch(1 0 none)")
    expect(segments[232].style.color).toBe("oklch(0.13440923 0 none)")
    expect(segments[196].style.color).toBe(
      "oklch(0.62795536 0.25768330 29.23388028)",
    )
  })

  it("preserves true-color foreground, background and underline independently", () => {
    const [colored, reset] = parseAnsiSegments(
      "\x1b[38;2;230;45;147;48;2;128;128;128;58;2;0;0;255;4mtest\x1b[39;49;59;24mreset",
    )

    expect(colored.text).toBe("test")
    expect(colored.style.color).toMatch(absoluteOklch)
    const [lightness, chroma, hue] = colored.style
      .color!.slice(6, -1)
      .split(" ")
      .map(Number)
    expect(lightness).toBeCloseTo(0.623266, 6)
    expect(chroma).toBeCloseTo(0.23151, 6)
    expect(hue).toBeCloseTo(353.00242, 5)
    expect(colored.style.backgroundColor).toBe("oklch(0.59987081 0 none)")
    expect(colored.style.textDecorationColor).toMatch(absoluteOklch)
    expect(colored.style.textDecorationLine).toBe("underline")
    expect(reset.text).toBe("reset")
    expect(reset.style.color).toBeUndefined()
    expect(reset.style.backgroundColor).toBeUndefined()
    expect(reset.style.textDecorationColor).toBeUndefined()
    expect(reset.style.textDecorationLine).toBeUndefined()
  })
})
