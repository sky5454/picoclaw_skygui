<script setup lang="ts">
import Button from "@arco-design/web-vue/es/button"
import Modal from "@arco-design/web-vue/es/modal"
import Tooltip from "@arco-design/web-vue/es/tooltip"
import { toast } from "sonner"
import {
  computed,
  onMounted,
  onUnmounted,
  onUpdated,
  ref,
  useId,
  useTemplateRef,
} from "vue"
import i18n from "@/i18n"
import { desktop } from "@/lib/desktop"
import type {
  ToolbarMenuItem,
  ToolbarPreferences,
  ToolbarWorkspace,
} from "./shell-types"
import ToolbarMenu from "./workbench-toolbar-menu.vue"

const props = defineProps<{
  preferences: ToolbarPreferences
  workspace?: ToolbarWorkspace
}>()
const toolbar = useTemplateRef<HTMLUListElement>("toolbar")
const appearanceControl = useTemplateRef<HTMLLIElement>("appearanceControl")
const modalDescription =
  useTemplateRef<HTMLParagraphElement>("modalDescription")
const modalTitleId = `pc-toolbar-title-${useId()}`
const modalDescriptionId = `${modalTitleId}-description`
const focusedControl = ref<HTMLButtonElement>()
const nativeFocusGroup =
  typeof HTMLElement !== "undefined" && "focusGroup" in HTMLElement.prototype
const dialog = ref<"stop" | "logout">()
const dialogVisible = ref(false)
const confirming = ref(false)
const logoutError = ref(false)
const fullscreen = ref(false)
const canFullscreen = ref(false)
let lastDialogTrigger: HTMLElement | undefined
let inertBackground: HTMLElement | undefined
let resizeObserver: ResizeObserver | undefined

const DOCS = "https://afjcjsbx.github.io/picoclaw/"
const GITHUB = "https://github.com/afjcjsbx/picoclaw"
const languages = [
  { value: "zh", label: "简体中文" },
  { value: "en", label: "English" },
  { value: "cs", label: "Čeština" },
] as const
const languageItems = computed(() =>
  languages.map(({ label, value }) => ({
    value: `language:${value}`,
    label,
    language: value,
    checked: props.preferences.language.toLowerCase().startsWith(value),
  })),
)
const followsSystem = computed(() => props.preferences.appearance === "system")
const nextTheme = computed(() =>
  props.preferences.theme === "dark" ? "light" : "dark",
)
const switchThemeLabel = computed(() =>
  nextTheme.value === "dark"
    ? props.preferences.labels.switchToDark
    : props.preferences.labels.switchToLight,
)
const dayThemeItems = computed(() => {
  const { dayThemeDefault, dayThemeStudio, dayThemeHarbor, dayThemeGlass } =
    props.preferences.labels
  return [
    { pack: "default", label: dayThemeDefault },
    { pack: "studio", label: dayThemeStudio },
    { pack: "harbor", label: dayThemeHarbor },
    { pack: "glass", label: dayThemeGlass },
  ].map(({ pack, label }) => ({
    value: `day-theme:${pack}`,
    label,
    swatch: pack,
    checked: props.preferences.themePack === pack,
  }))
})
const moreItems = computed<ToolbarMenuItem[]>(() => {
  const workspace = props.workspace
  if (!workspace) return []
  return [
    {
      value: "gateway",
      label: workspace.gateway.label,
      annotation: workspace.gateway.stateLabel,
      description: workspace.gateway.detail,
      icon: workspace.gateway.icon,
      disabled: workspace.gateway.disabled,
    },
    ...(workspace.gateway.restartRequired
      ? [
          {
            value: "restart",
            label: workspace.gateway.restartLabel,
            description: workspace.gateway.restartDetail,
            icon: "sync",
            disabled: workspace.gateway.restartDisabled,
          },
        ]
      : []),
    ...(canFullscreen.value
      ? [
          {
            value: "fullscreen",
            label: fullscreen.value
              ? workspace.labels.exitFullscreen
              : workspace.labels.fullscreen,
            icon: fullscreen.value ? "fullscreen-exit" : "fullscreen",
          },
        ]
      : []),
    {
      value: "follow-system",
      label: props.preferences.labels.followSystem,
      checked: followsSystem.value,
      checkedRole: "menuitemcheckbox",
    },
    { value: "docs", label: workspace.labels.docs, icon: "book" },
    { value: "github", label: workspace.labels.github, icon: "github" },
  ]
})

function controls() {
  return Array.from(
    toolbar.value?.querySelectorAll<HTMLButtonElement>(".pc-toolbar-button") ??
      [],
  ).filter(
    (button) =>
      !button.disabled &&
      getComputedStyle(button.closest("li") ?? button).display !== "none",
  )
}

function updateTabStops() {
  if (nativeFocusGroup) return
  const buttons = controls()
  const active = focusedControl.value
  const current = active && buttons.includes(active) ? active : buttons[0]
  for (const button of buttons) button.tabIndex = button === current ? 0 : -1
}

function handleFocus(event: FocusEvent) {
  if (
    event.target instanceof HTMLButtonElement &&
    event.target.matches(".pc-toolbar-button")
  ) {
    focusedControl.value = event.target
    updateTabStops()
  }
}

function handleArrows(event: KeyboardEvent) {
  if (
    nativeFocusGroup ||
    event.defaultPrevented ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey
  )
    return
  const buttons = controls()
  const index = buttons.findIndex((button) => button === event.target)
  if (index < 0) return
  const next =
    event.key === "ArrowLeft"
      ? (index + buttons.length - 1) % buttons.length
      : event.key === "ArrowRight"
        ? (index + 1) % buttons.length
        : event.key === "Home"
          ? 0
          : event.key === "End"
            ? buttons.length - 1
            : undefined
  if (next === undefined) return
  event.preventDefault()
  buttons[next].focus()
}

function updateFullscreen() {
  const app = desktop()
  if (app) {
    void app.fullscreen().then(
      (active) => {
        fullscreen.value = active
      },
      () => undefined,
    )
  } else {
    fullscreen.value = Boolean(document.fullscreenElement)
  }
}

onMounted(() => {
  updateTabStops()
  if (
    !nativeFocusGroup &&
    toolbar.value &&
    typeof ResizeObserver !== "undefined"
  ) {
    resizeObserver = new ResizeObserver(updateTabStops)
    resizeObserver.observe(toolbar.value)
  }
  if (props.workspace) {
    canFullscreen.value =
      Boolean(desktop()) ||
      (document.fullscreenEnabled &&
        typeof document.documentElement.requestFullscreen === "function")
    updateFullscreen()
    document.addEventListener("fullscreenchange", updateFullscreen)
  }
})
onUpdated(updateTabStops)
onUnmounted(() => {
  resizeObserver?.disconnect()
  document.removeEventListener("fullscreenchange", updateFullscreen)
  restoreBackground()
})

async function toggleFullscreen() {
  try {
    const app = desktop()
    if (app) fullscreen.value = await app.fullscreen(true)
    else if (document.fullscreenElement) await document.exitFullscreen()
    else await document.documentElement.requestFullscreen()
  } catch {
    updateFullscreen()
    toast.error(i18n.t("desktopActions.fullscreenFailed"))
  }
}

function openExternal(url: string) {
  const app = desktop()
  if (app) {
    void app.openExternal(url).catch(() => {
      toast.error(i18n.t("desktopActions.openExternalFailed"))
    })
  } else {
    window.open(url, "_blank", "noopener,noreferrer")
  }
}

function openDialog(value: "stop" | "logout") {
  lastDialogTrigger =
    document.activeElement instanceof HTMLElement
      ? document.activeElement
      : undefined
  const background = toolbar.value?.closest<HTMLElement>("#root")
  if (background && !background.inert) {
    background.inert = true
    inertBackground = background
  }
  logoutError.value = false
  dialog.value = value
  dialogVisible.value = true
}

function focusCancel() {
  modalDescription.value
    ?.closest(".arco-modal")
    ?.querySelector<HTMLButtonElement>(".arco-modal-footer .arco-btn")
    ?.focus()
}

function restoreBackground() {
  if (inertBackground) inertBackground.inert = false
  inertBackground = undefined
}

function handleDialogKeydown(event: KeyboardEvent) {
  if (event.key !== "Tab" || !(event.currentTarget instanceof HTMLElement))
    return
  const controls = Array.from(
    event.currentTarget.querySelectorAll<HTMLButtonElement>(
      "button:not(:disabled)",
    ),
  )
  const current = controls.findIndex((control) => control === event.target)
  if (
    !controls.length ||
    current < 0 ||
    (event.shiftKey ? current === 0 : current === controls.length - 1)
  ) {
    event.preventDefault()
    const target =
      (event.shiftKey ? controls.at(-1) : controls[0]) ?? event.currentTarget
    target.focus()
  }
}

function closeDialog() {
  restoreBackground()
  dialog.value = undefined
  lastDialogTrigger?.focus()
  lastDialogTrigger = undefined
}

async function confirmDialog() {
  const workspace = props.workspace
  if (!workspace || confirming.value) return false
  if (dialog.value === "stop") {
    if (!workspace.gateway.disabled && workspace.gateway.running)
      void workspace.gateway.stop()
    return true
  }
  logoutError.value = false
  confirming.value = true
  try {
    const success = await workspace.logout()
    logoutError.value = !success
    return success
  } catch {
    logoutError.value = true
    return false
  } finally {
    confirming.value = false
  }
}

function toggleGateway() {
  const gateway = props.workspace?.gateway
  if (!gateway || gateway.disabled) return
  if (gateway.running) openDialog("stop")
  else void gateway.start()
}

function restartGateway() {
  const gateway = props.workspace?.gateway
  if (gateway?.restartRequired && !gateway.restartDisabled)
    void gateway.restart()
}

function restoreSystemAppearance() {
  appearanceControl.value?.querySelector("button")?.focus()
  props.preferences.setAppearance("system")
}

function select(value: string) {
  switch (value) {
    case "language:zh":
      props.preferences.setLanguage("zh")
      break
    case "language:en":
      props.preferences.setLanguage("en")
      break
    case "language:cs":
      props.preferences.setLanguage("cs")
      break
    case "follow-system":
      props.preferences.setAppearance(
        followsSystem.value ? props.preferences.theme : "system",
      )
      break
    case "day-theme:default":
      props.preferences.setThemePack("default")
      break
    case "day-theme:studio":
      props.preferences.setThemePack("studio")
      break
    case "day-theme:harbor":
      props.preferences.setThemePack("harbor")
      break
    case "day-theme:glass":
      props.preferences.setThemePack("glass")
      break
    case "gateway":
      toggleGateway()
      break
    case "fullscreen":
      void toggleFullscreen()
      break
    case "docs":
      openExternal(DOCS)
      break
    case "github":
      openExternal(GITHUB)
      break
    case "restart":
      restartGateway()
      break
  }
}
</script>

<template>
  <ul
    ref="toolbar"
    class="pc-toolbar"
    role="toolbar"
    :aria-label="preferences.labels.toolbar"
    :focusgroup="nativeFocusGroup ? 'toolbar wrap' : undefined"
    @focusin="handleFocus"
    @keydown="handleArrows"
  >
    <li v-if="workspace" class="pc-toolbar-item">
      <Tooltip :content="workspace.labels.search" position="bottom">
        <Button
          class="pc-toolbar-button"
          type="outline"
          shape="circle"
          size="medium"
          :aria-label="workspace.labels.search"
          aria-keyshortcuts="Control+K Meta+K"
          @click="workspace.openSearch"
        >
          <template #icon
            ><svg class="pc-icon" aria-hidden="true">
              <use href="#pc-icon-search" /></svg
          ></template>
        </Button>
      </Tooltip>
    </li>

    <li v-if="!workspace && !followsSystem" class="pc-toolbar-item">
      <Button
        class="pc-toolbar-button"
        type="text"
        size="medium"
        @click="restoreSystemAppearance"
      >
        {{ preferences.labels.followSystem }}
      </Button>
    </li>

    <ToolbarMenu
      :label="preferences.labels.language"
      icon="language"
      :items="languageItems"
      @select="select"
    />
    <li ref="appearanceControl" class="pc-toolbar-item">
      <Tooltip :content="switchThemeLabel" position="bottom">
        <Button
          class="pc-toolbar-button"
          type="outline"
          shape="circle"
          size="medium"
          :aria-label="switchThemeLabel"
          @click="preferences.setAppearance(nextTheme)"
        >
          <template #icon>
            <svg class="pc-icon" aria-hidden="true">
              <use
                :href="
                  nextTheme === 'dark'
                    ? '#pc-icon-moon-fill'
                    : '#pc-icon-sun-fill'
                "
              />
            </svg>
          </template>
        </Button>
      </Tooltip>
    </li>

    <template v-if="workspace">
      <li
        v-if="workspace.gateway.attention"
        class="pc-toolbar-item pc-toolbar-gateway-attention"
      >
        <Tooltip :content="workspace.gateway.detail" position="bottom">
          <Button
            class="pc-toolbar-button"
            type="outline"
            shape="circle"
            size="medium"
            data-tour="gateway-button"
            :data-gateway-state="workspace.gateway.icon"
            :aria-disabled="workspace.gateway.disabled || undefined"
            :aria-label="workspace.gateway.label"
            :aria-description="
              workspace.gateway.detail === workspace.gateway.label
                ? undefined
                : workspace.gateway.detail
            "
            @click="toggleGateway"
          >
            <template #icon
              ><svg class="pc-icon" aria-hidden="true">
                <use :href="'#pc-icon-' + workspace.gateway.icon" /></svg
            ></template>
          </Button>
        </Tooltip>
      </li>

      <li
        v-if="workspace.gateway.restartRequired"
        class="pc-toolbar-item pc-toolbar-restart"
      >
        <Tooltip :content="workspace.gateway.restartDetail" position="bottom">
          <Button
            class="pc-toolbar-button"
            type="outline"
            shape="circle"
            size="medium"
            :aria-disabled="workspace.gateway.restartDisabled || undefined"
            :aria-label="workspace.gateway.restartLabel"
            :aria-description="workspace.gateway.restartDetail"
            @click="restartGateway"
          >
            <template #icon
              ><svg class="pc-icon" aria-hidden="true">
                <use href="#pc-icon-sync" /></svg
            ></template>
          </Button>
        </Tooltip>
      </li>

      <ToolbarMenu
        :label="workspace.labels.more"
        icon="more"
        :items="moreItems"
        :choice-group="{
          label: preferences.labels.dayTheme,
          items: dayThemeItems,
        }"
        tour="docs-button"
        :tour-gateway="!workspace.gateway.attention"
        @select="select"
      />

      <li class="pc-toolbar-item">
        <Tooltip :content="workspace.labels.logout" position="bottom">
          <Button
            class="pc-toolbar-button"
            type="outline"
            shape="circle"
            size="medium"
            :aria-label="workspace.labels.logout"
            aria-haspopup="dialog"
            @click="openDialog('logout')"
          >
            <template #icon>
              <svg class="pc-icon" aria-hidden="true">
                <use href="#pc-icon-export" />
              </svg>
            </template>
          </Button>
        </Tooltip>
      </li>
    </template>
  </ul>

  <Modal
    v-if="workspace"
    v-model:visible="dialogVisible"
    role="dialog"
    aria-modal="true"
    :aria-labelledby="modalTitleId"
    :aria-describedby="modalDescriptionId"
    tabindex="-1"
    :cancel-text="workspace.labels.cancel"
    :ok-text="
      dialog === 'stop'
        ? workspace.labels.stopConfirm
        : confirming
          ? workspace.labels.logoutPending
          : workspace.labels.logoutConfirm
    "
    :ok-button-props="{ status: 'danger' }"
    :cancel-button-props="{ disabled: confirming }"
    :mask-closable="false"
    :closable="false"
    :esc-to-close="!confirming"
    :on-before-ok="confirmDialog"
    @open="focusCancel"
    @close="closeDialog"
    @keydown="handleDialogKeydown"
  >
    <template #title>
      <span :id="modalTitleId">{{
        dialog === "stop" ? workspace.labels.stopTitle : workspace.labels.logout
      }}</span>
    </template>
    <p :id="modalDescriptionId" ref="modalDescription">
      {{
        dialog === "stop"
          ? workspace.labels.stopDescription
          : workspace.labels.logoutDescription
      }}
    </p>
    <p v-if="logoutError" class="pc-toolbar-error" role="alert">
      {{ workspace.labels.logoutFailed }}
    </p>
  </Modal>
</template>
