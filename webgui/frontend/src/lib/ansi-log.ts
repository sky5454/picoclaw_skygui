import type { CSSProperties } from "react"
import wrapAnsi from "wrap-ansi"

export type AnsiSegment = {
  style: CSSProperties
  text: string
}

type AnsiState = {
  background?: string
  bold?: boolean
  dim?: boolean
  foreground?: string
  italic?: boolean
  strikethrough?: boolean
  underline?: boolean
  underlineColor?: string
}

const ANSI_PATTERN = new RegExp(String.raw`\u001B\[([0-9;]*)m`, "g")

const ANSI_COLORS = [
  "oklch(0.446112 0.0263125 256.8017589)",
  "oklch(0.7106274 0.1661479 22.2162153)",
  "oklch(0.8003488 0.1820604 151.7110404)",
  "oklch(0.8605595 0.1731148 91.9356515)",
  "oklch(0.7137401 0.1433805 254.6240244)",
  "oklch(0.7216854 0.1766884 305.503755)",
  "oklch(0.7971158 0.1338876 211.5301996)",
  "oklch(0.9669556 0.002874 264.5420012)",
]

const ANSI_BRIGHT_COLORS = [
  "oklch(0.5510191 0.0233609 264.3637473)",
  "oklch(0.7191861 0.1689836 13.4279839)",
  "oklch(0.8711632 0.136267 154.4491423)",
  "oklch(0.9052428 0.1656828 98.1108335)",
  "oklch(0.809069 0.0955985 251.8127894)",
  "oklch(0.7477201 0.2069718 322.1604277)",
  "oklch(0.865073 0.1153466 207.0778037)",
  "oklch(1 0 none)",
]

function cloneAnsiState(state: AnsiState): AnsiState {
  return { ...state }
}

function linearizeSrgb(channel: number) {
  const value = Math.min(255, Math.max(0, channel)) / 255
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
}

function srgbChannelsToOklch(red: number, green: number, blue: number) {
  const linearRed = linearizeSrgb(red)
  const linearGreen = linearizeSrgb(green)
  const linearBlue = linearizeSrgb(blue)

  if (linearRed === linearGreen && linearGreen === linearBlue) {
    return `oklch(${Number(Math.cbrt(linearRed).toFixed(8))} 0 none)`
  }

  // CSS Color 4 §19 matrices, with linear sRGB → XYZ → LMS combined.
  const long = Math.cbrt(
    0.412221469471 * linearRed +
      0.536332537262 * linearGreen +
      0.051445993268 * linearBlue,
  )
  const medium = Math.cbrt(
    0.211903495818 * linearRed +
      0.680699550645 * linearGreen +
      0.107396953537 * linearBlue,
  )
  const short = Math.cbrt(
    0.08830245919 * linearRed +
      0.281718839136 * linearGreen +
      0.629978701674 * linearBlue,
  )
  const lightness =
    0.210454268309314 * long +
    0.7936177747023054 * medium -
    0.0040720430116193 * short
  const a =
    1.9779985324311684 * long -
    2.4285922420485799 * medium +
    0.450593709617411 * short
  const b =
    0.0259040424655478 * long +
    0.7827717124575296 * medium -
    0.8086757549230774 * short
  const chroma = Math.hypot(a, b)
  const hue = (Math.atan2(b, a) * 180) / Math.PI
  const hueDegrees = hue < 0 ? hue + 360 : hue
  return `oklch(${lightness.toFixed(8)} ${chroma.toFixed(8)} ${hueDegrees.toFixed(8)})`
}

function ansi256Color(code: number): string {
  if (code < 0 || code > 255) {
    return "inherit"
  }

  if (code < 8) {
    return ANSI_COLORS[code]
  }

  if (code < 16) {
    return ANSI_BRIGHT_COLORS[code - 8]
  }

  if (code < 232) {
    const index = code - 16
    const red = Math.floor(index / 36)
    const green = Math.floor((index % 36) / 6)
    const blue = index % 6
    const scale = [0, 95, 135, 175, 215, 255]
    return srgbChannelsToOklch(scale[red], scale[green], scale[blue])
  }

  const gray = 8 + (code - 232) * 10
  return srgbChannelsToOklch(gray, gray, gray)
}

function codeToColor(code: number): string | undefined {
  if (code >= 30 && code <= 37) {
    return ANSI_COLORS[code - 30]
  }

  if (code >= 40 && code <= 47) {
    return ANSI_COLORS[code - 40]
  }

  if (code >= 90 && code <= 97) {
    return ANSI_BRIGHT_COLORS[code - 90]
  }

  if (code >= 100 && code <= 107) {
    return ANSI_BRIGHT_COLORS[code - 100]
  }

  if (code === 39 || code === 49) {
    return undefined
  }
}

function applyExtendedColor(
  state: AnsiState,
  codes: number[],
  index: number,
  target: "foreground" | "background" | "underlineColor",
): number {
  const mode = codes[index + 1]

  if (mode === 5) {
    const colorCode = codes[index + 2]
    if (colorCode !== undefined) {
      state[target] = ansi256Color(colorCode)
      return index + 2
    }
  }

  if (mode === 2) {
    const red = codes[index + 2]
    const green = codes[index + 3]
    const blue = codes[index + 4]
    if (red !== undefined && green !== undefined && blue !== undefined) {
      state[target] = srgbChannelsToOklch(red, green, blue)
      return index + 4
    }
  }

  return index
}

function styleToCss(style: AnsiState): CSSProperties {
  return {
    backgroundColor: style.background,
    color: style.foreground,
    fontStyle: style.italic ? "italic" : undefined,
    fontWeight: style.bold ? 700 : undefined,
    opacity: style.dim ? 0.7 : undefined,
    textDecorationColor: style.underlineColor,
    textDecorationLine:
      [
        style.underline ? "underline" : "",
        style.strikethrough ? "line-through" : "",
      ]
        .filter(Boolean)
        .join(" ") || undefined,
  }
}

export function parseAnsiSegments(input: string): AnsiSegment[] {
  const segments: AnsiSegment[] = []
  const state: AnsiState = {}
  let lastIndex = 0
  let match: RegExpExecArray | null

  const pushText = (text: string) => {
    if (!text) {
      return
    }

    segments.push({
      style: styleToCss(cloneAnsiState(state)),
      text,
    })
  }

  ANSI_PATTERN.lastIndex = 0

  while ((match = ANSI_PATTERN.exec(input)) !== null) {
    pushText(input.slice(lastIndex, match.index))

    const codes = (match[1] || "0")
      .split(";")
      .map((value) => (value === "" ? 0 : Number.parseInt(value, 10)))
      .filter((value) => Number.isFinite(value))

    for (let index = 0; index < codes.length; index += 1) {
      const code = codes[index]

      if (code === 0) {
        Object.keys(state).forEach((key) => {
          delete state[key as keyof AnsiState]
        })
        continue
      }

      if (code === 1) {
        state.bold = true
        continue
      }

      if (code === 2) {
        state.dim = true
        continue
      }

      if (code === 3) {
        state.italic = true
        continue
      }

      if (code === 4) {
        state.underline = true
        continue
      }

      if (code === 9) {
        state.strikethrough = true
        continue
      }

      if (code === 21 || code === 22) {
        delete state.bold
        delete state.dim
        continue
      }

      if (code === 23) {
        delete state.italic
        continue
      }

      if (code === 24) {
        delete state.underline
        continue
      }

      if (code === 29) {
        delete state.strikethrough
        continue
      }

      if (code === 39) {
        delete state.foreground
        continue
      }

      if (code === 49) {
        delete state.background
        continue
      }

      if (code === 59) {
        delete state.underlineColor
        continue
      }

      if (code === 38) {
        index = applyExtendedColor(state, codes, index, "foreground")
        continue
      }

      if (code === 48) {
        index = applyExtendedColor(state, codes, index, "background")
        continue
      }

      if (code === 58) {
        index = applyExtendedColor(state, codes, index, "underlineColor")
        continue
      }

      if ((code >= 30 && code <= 37) || (code >= 90 && code <= 97)) {
        state.foreground = codeToColor(code)
        continue
      }

      if ((code >= 40 && code <= 47) || (code >= 100 && code <= 107)) {
        state.background = codeToColor(code)
      }
    }

    lastIndex = ANSI_PATTERN.lastIndex
  }

  pushText(input.slice(lastIndex))

  if (segments.length === 0) {
    return [{ style: {}, text: input }]
  }

  return segments
}

export function wrapLogLine(line: string, columns: number): string {
  const normalized = line.replaceAll("\r\n", "\n").replaceAll("\r", "\n")

  if (columns < 20) {
    return normalized
  }

  return wrapAnsi(normalized, columns, {
    hard: true,
    trim: false,
    wordWrap: false,
  })
}
