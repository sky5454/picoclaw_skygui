import {
  IconArchive,
  IconArrowBackUp,
  IconCopy,
  IconDots,
  IconExternalLink,
  IconGitFork,
  IconLayoutSidebarRight,
  IconPencil,
  IconPin,
  IconPinnedOff,
  IconTrash,
} from "@tabler/icons-react"
import { useSetAtom } from "jotai"
import { useId, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import {
  type SessionPresentation,
  deleteSession,
  forkSession,
  updateSessionPresentation,
} from "@/api/sessions"
import { DeleteSessionDialog } from "@/components/chat/delete-session-dialog"
import { removeConversationViewsAtom } from "@/components/chat/session-inspector-state"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuPortal,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { clearConversationWork } from "@/features/chat/conversation-work"
import { loadSessionMessages } from "@/features/chat/history"
import { copyText } from "@/lib/clipboard"
import {
  getChatState,
  sessionHistoryRevisionAtom,
  sessionTitlesAtom,
} from "@/store/chat"

interface ChatTitleActionsProps {
  id: string
  title: string
  presentation: SessionPresentation
  persisted: boolean
  canCopy: boolean
  canFork: boolean
  working: boolean
  onUpdated: (value: SessionPresentation) => void
  onOpenRight: () => Promise<void>
  onSwitch: (id: string) => Promise<void>
  onNew: () => Promise<string | undefined>
}

async function readTranscript(
  id: string,
  user: string,
  assistant: string,
  attachment: string,
) {
  const pages: string[][] = []
  let before: number | undefined
  do {
    const page = await loadSessionMessages(id, before)
    pages.push(
      page.messages
        .filter(
          ({ kind, content, attachments }) =>
            (!kind || kind === "normal") &&
            (content.trim() || attachments?.length),
        )
        .map(({ role, content, attachments }) =>
          [
            `**${role === "user" ? user : assistant}**`,
            content,
            ...(attachments?.map((item) => item.filename ?? attachment) ?? []),
          ]
            .filter(Boolean)
            .join("\n\n"),
        ),
    )
    before = page.start
  } while (before > 0)
  return pages.reverse().flat().join("\n\n")
}

export function ChatTitleActions({
  id,
  title,
  presentation,
  persisted,
  canCopy,
  canFork,
  working,
  onUpdated,
  onOpenRight,
  onSwitch,
  onNew,
}: ChatTitleActionsProps) {
  const { t } = useTranslation()
  const trigger = useRef<HTMLButtonElement>(null)
  const submenuTrigger = useRef<HTMLDivElement>(null)
  const nameId = useId()
  const [renaming, setRenaming] = useState(false)
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const [busy, setBusy] = useState(false)
  const [name, setName] = useState("")
  const [menuOpen, setMenuOpen] = useState(false)
  const [submenuOpen, setSubmenuOpen] = useState(false)
  const leavingMenuByTab = useRef(false)
  const refresh = useSetAtom(sessionHistoryRevisionAtom)
  const setSessionTitles = useSetAtom(sessionTitlesAtom)
  const removeViews = useSetAtom(removeConversationViewsAtom)
  const disabled = !persisted || busy

  const isCurrent = () => getChatState().activeSessionId === id

  const run = async (action: () => Promise<void>) => {
    setBusy(true)
    try {
      await action()
    } catch {
      toast.error(t("chatActions.failed"))
    } finally {
      setBusy(false)
    }
  }

  const update = async (patch: SessionPresentation) => {
    const next = await updateSessionPresentation(id, patch)
    const name = next.title
    if (name) setSessionTitles((titles) => ({ ...titles, [id]: name }))
    onUpdated(next)
    refresh((revision) => revision + 1)
  }

  return (
    <>
      <DropdownMenu
        open={menuOpen}
        onOpenChange={(open) => {
          setMenuOpen(open)
          if (!open) setSubmenuOpen(false)
        }}
        modal={false}
      >
        <DropdownMenuTrigger asChild>
          <Button
            ref={trigger}
            type="button"
            variant="ghost"
            size="icon"
            aria-label={t("chatActions.menu")}
            title={t("chatActions.menu")}
            disabled={!persisted}
            className="text-muted-foreground hover:text-foreground data-[state=open]:bg-accent h-8 w-8 rounded-md"
          >
            <IconDots aria-hidden="true" className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          className="min-w-44 motion-reduce:animate-none"
          onCloseAutoFocus={(event) => {
            if (renaming || confirmingDelete || leavingMenuByTab.current) {
              event.preventDefault()
            }
            leavingMenuByTab.current = false
          }}
          onKeyDownCapture={(event) => {
            if (event.key !== "Tab") return
            event.stopPropagation()
            leavingMenuByTab.current = true
            trigger.current?.focus()
            setMenuOpen(false)
            setSubmenuOpen(false)
          }}
        >
          <DropdownMenuItem
            disabled={disabled}
            onSelect={() => {
              setName(title)
              setRenaming(true)
            }}
          >
            <IconPencil aria-hidden="true" />
            {t("chatActions.rename")}
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={disabled || presentation.archived}
            onSelect={() =>
              void run(() => update({ pinned: !presentation.pinned }))
            }
          >
            {presentation.pinned ? (
              <IconPinnedOff aria-hidden="true" />
            ) : (
              <IconPin aria-hidden="true" />
            )}
            {t(presentation.pinned ? "chatActions.unpin" : "chatActions.pin")}
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={disabled || working || !canFork}
            onSelect={() =>
              void run(async () => {
                const fork = await forkSession(id)
                refresh((revision) => revision + 1)
                if (isCurrent()) await onSwitch(fork.id)
              })
            }
          >
            <IconGitFork aria-hidden="true" />
            {t("chatActions.fork")}
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={disabled || !canCopy}
            onSelect={() =>
              void run(async () => {
                const transcript = await readTranscript(
                  id,
                  t("chat.you", { defaultValue: "You" }),
                  t("chat.assistant", { defaultValue: "Assistant" }),
                  t("sessionInspector.attachment"),
                )
                if (
                  !transcript ||
                  !(await copyText(`# ${title}\n\n${transcript}`))
                )
                  throw new Error("Transcript unavailable")
                toast.success(t("chatActions.copied"))
              })
            }
          >
            <IconCopy aria-hidden="true" />
            {t("chatActions.copy")}
          </DropdownMenuItem>
          <DropdownMenuSub open={submenuOpen} onOpenChange={setSubmenuOpen}>
            <DropdownMenuSubTrigger
              ref={submenuTrigger}
              disabled={disabled || working}
            >
              <IconExternalLink aria-hidden="true" />
              {t("chatActions.openIn")}
            </DropdownMenuSubTrigger>
            <DropdownMenuPortal>
              <DropdownMenuSubContent
                className="motion-reduce:animate-none"
                onEscapeKeyDown={(event) => {
                  event.preventDefault()
                  setSubmenuOpen(false)
                  submenuTrigger.current?.focus()
                }}
              >
                <DropdownMenuItem onSelect={() => void run(onOpenRight)}>
                  <IconLayoutSidebarRight aria-hidden="true" />
                  {t("chatActions.rightPane")}
                </DropdownMenuItem>
              </DropdownMenuSubContent>
            </DropdownMenuPortal>
          </DropdownMenuSub>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            disabled={disabled || working}
            onSelect={() =>
              void run(async () => {
                await update({ archived: !presentation.archived })
                if (!presentation.archived && isCurrent()) await onNew()
              })
            }
          >
            {presentation.archived ? (
              <IconArrowBackUp aria-hidden="true" />
            ) : (
              <IconArchive aria-hidden="true" />
            )}
            {t(
              presentation.archived
                ? "chatActions.restore"
                : "chatActions.archive",
            )}
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={disabled || working}
            variant="destructive"
            onSelect={() => setConfirmingDelete(true)}
          >
            <IconTrash aria-hidden="true" />
            {t("chatActions.delete")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={renaming} onOpenChange={setRenaming}>
        <DialogContent
          aria-describedby={undefined}
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            trigger.current?.focus()
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("chatActions.renameTitle")}</DialogTitle>
          </DialogHeader>
          <form
            className="grid gap-4"
            onSubmit={(event) => {
              event.preventDefault()
              if (!name.trim() || busy) return
              void run(async () => {
                await update({ title: name.trim() })
                setRenaming(false)
              })
            }}
          >
            <div className="grid gap-2">
              <Label htmlFor={nameId}>{t("chatActions.name")}</Label>
              <Input
                id={nameId}
                name="title"
                value={name}
                onChange={(event) => setName(event.target.value)}
                maxLength={120}
                required
              />
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setRenaming(false)}
              >
                {t("common.cancel")}
              </Button>
              <Button type="submit" disabled={busy || !name.trim()}>
                {t("common.save", { defaultValue: "Save" })}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <DeleteSessionDialog
        session={confirmingDelete ? { id, title } : null}
        onClose={() => {
          setConfirmingDelete(false)
          requestAnimationFrame(() => trigger.current?.focus())
        }}
        onDelete={async (sessionId) => {
          try {
            await deleteSession(sessionId)
            return true
          } catch {
            toast.error(t("chat.deleteSessionFailed"))
            return false
          }
        }}
        onDeleted={(sessionId) => {
          clearConversationWork(sessionId)
          removeViews(sessionId)
          refresh((revision) => revision + 1)
          if (isCurrent()) void onNew()
        }}
      />
    </>
  )
}
