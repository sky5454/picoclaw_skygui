import { atom } from "jotai"

import type { WebSnapshot } from "@/components/chat/session-overview-data"

export type InspectorView =
  | { kind: "conversation"; id: string; title: string; grouped: boolean }
  | { kind: "agent" }
  | { kind: "web"; snapshot: WebSnapshot }

type ContextView = InspectorView | { kind: "file"; path: string }

export const openContextSessionsAtom = atom<ReadonlySet<string>>(new Set<string>())
export const contextViewsAtom = atom<Record<string, ContextView | undefined>>({})
