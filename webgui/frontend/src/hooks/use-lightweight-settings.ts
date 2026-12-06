import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useState } from "react"

import {
  type LightweightSettings,
  getLightweightSettings,
  setLightweightSettings,
} from "@/api/system"

const key = ["system", "lightweight"]

export function useLightweightSettings() {
  const client = useQueryClient()
  const query = useQuery({ queryKey: key, queryFn: getLightweightSettings })
  const [draft, setDraft] = useState<Partial<LightweightSettings>>({})
  const saved = query.data
  const enabled = draft.enabled ?? saved?.enabled ?? false
  const minutes = draft.delay_minutes ?? saved?.delay_minutes ?? 1
  return {
    enabled,
    minutes,
    available: !!saved,
    error: query.isError,
    dirty:
      !!saved && (saved.enabled !== enabled || saved.delay_minutes !== minutes),
    change: (patch: Partial<LightweightSettings>) =>
      setDraft((old) => ({ ...old, ...patch })),
    reset: () => setDraft({}),
    save: async () => {
      const updated = await setLightweightSettings({
        enabled,
        delay_minutes: minutes,
      })
      client.setQueryData(key, updated)
      setDraft({})
    },
  }
}
