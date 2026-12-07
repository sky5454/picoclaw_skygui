import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useTranslation } from "react-i18next"

import { getLocalModelStatus, startLocalModel } from "@/api/models"
import { Button } from "@/components/ui/button"

const statusKey = ["local-model-status"] as const

export function LocalModelControl() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const start = useMutation({
    mutationFn: startLocalModel,
    onMutate: () => queryClient.cancelQueries({ queryKey: statusKey }),
    onSuccess: (status) => queryClient.setQueryData(statusKey, status),
  })
  const statusQuery = useQuery({
    queryKey: statusKey,
    queryFn: ({ signal }) => getLocalModelStatus(signal),
    enabled: !start.isPending,
    retry: 1,
    refetchInterval: ({ state }) => {
      if (!state.data || state.data.state === "unconfigured") return false
      return state.data.state === "starting" ? 2000 : 15000
    },
  })
  const status = statusQuery.data
  if (!status && statusQuery.isError) {
    return (
      <p role="status" className="text-muted-foreground mt-4 text-sm">
        {t("models.localService.statusUnavailable")}
      </p>
    )
  }
  if (!status || status.state === "unconfigured") return null

  const state = start.isPending ? "starting" : status.state
  const startDisabled = state === "starting" || state === "ready"
  const label = statusQuery.isError
    ? t("models.localService.statusUnavailable")
    : t(`models.localService.${state}`)
  const detail = start.isError
    ? t("models.localService.startRequestFailed")
    : state === "error"
      ? status.message || status.error
      : undefined

  return (
    <div className="bg-muted/30 mt-4 flex flex-col gap-3 rounded-xl border px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <p className="text-sm font-medium">{t("models.localService.title")}</p>
        <div role="status" aria-atomic="true">
          <p className="text-muted-foreground mt-1 text-sm">{label}</p>
          {detail && <p className="mt-1 text-sm wrap-anywhere">{detail}</p>}
        </div>
      </div>
      {status.canStart && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="self-start aria-disabled:cursor-not-allowed aria-disabled:opacity-50 sm:self-auto"
          aria-disabled={startDisabled}
          onClick={() => {
            if (!startDisabled) start.mutate()
          }}
        >
          {t("models.localService.start")}
        </Button>
      )}
    </div>
  )
}
