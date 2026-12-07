<script setup lang="ts">
import Button from "@arco-design/web-vue/es/button"
import Dropdown, { Doption } from "@arco-design/web-vue/es/dropdown"
import Tooltip from "@arco-design/web-vue/es/tooltip"
import { nextTick, ref, useId, useTemplateRef, watch } from "vue"

import type { ToolbarMenuItem } from "./shell-types"

const props = defineProps<{
  label: string
  icon: string
  items: readonly ToolbarMenuItem[]
  choiceGroup?: {
    label: string
    items: readonly {
      value: string
      label: string
      checked: boolean
      swatch?: string
    }[]
  }
  tour?: string
  tourGateway?: boolean
}>()
const emit = defineEmits<{ select: [value: string] }>()
const host = useTemplateRef<HTMLLIElement>("host")
const menuId = `pc-toolbar-menu-${useId()}`
const visible = ref(false)
let enterAt: "first" | "last" | undefined

function getTrigger() {
  return host.value?.querySelector<HTMLButtonElement>(
    "button.pc-toolbar-button",
  )
}

function menuItems() {
  return Array.from(
    host.value?.querySelectorAll<HTMLElement>(
      '[role^="menuitem"]:not([aria-disabled="true"])',
    ) ?? [],
  ).filter((item) => getComputedStyle(item).display !== "none")
}

watch(visible, async (open) => {
  if (!open) {
    enterAt = undefined
    return
  }
  await nextTick()
  if (!visible.value) return
  const menu = host.value?.querySelector(".arco-dropdown-list")
  menu?.setAttribute("role", "menu")
  menu?.setAttribute("id", menuId)
  menu?.setAttribute("aria-label", props.label)
  if (enterAt) {
    const items = menuItems()
    const target = enterAt === "first" ? items[0] : items.at(-1)
    target?.focus()
    enterAt = undefined
  }
})

function handleKeydown(event: KeyboardEvent) {
  const key = event.key
  const atTrigger = event.target === getTrigger()
  if (atTrigger && !visible.value) {
    if (key === "Enter" || key === " ") {
      enterAt = "first"
    } else if (key === "ArrowDown" || key === "ArrowUp") {
      event.preventDefault()
      enterAt = key === "ArrowDown" ? "first" : "last"
      visible.value = true
    }
    return
  }
  if (!visible.value) return
  if (key === "Escape" || key === "Tab") {
    visible.value = false
    getTrigger()?.focus()
    if (key === "Escape") {
      event.preventDefault()
      event.stopPropagation()
    }
    return
  }
  const items = menuItems()
  const current = items.findIndex((item) => item === event.target)
  if (!atTrigger && (key === "Enter" || key === " ")) {
    event.preventDefault()
    items[current]?.click()
    return
  }
  const next =
    key === "Home"
      ? 0
      : key === "End"
        ? items.length - 1
        : key === "ArrowDown"
          ? (current + 1) % items.length
          : key === "ArrowUp"
            ? current < 0
              ? items.length - 1
              : (current - 1 + items.length) % items.length
            : undefined
  if (next === undefined || !items.length) return
  event.preventDefault()
  items[next]?.focus()
}

function select(value: unknown, event: Event) {
  if (typeof value !== "string") return
  if (props.choiceGroup?.items.some((item) => item.value === value)) {
    if (event.currentTarget instanceof HTMLElement) event.currentTarget.focus()
  } else {
    visible.value = false
    getTrigger()?.focus()
  }
  emit("select", value)
}
</script>

<template>
  <li
    ref="host"
    class="pc-toolbar-item pc-toolbar-menu"
    @keydown="handleKeydown"
  >
    <Dropdown
      v-model:popup-visible="visible"
      :popup-container="host ?? undefined"
      :hide-on-select="false"
      position="br"
      @select="select"
    >
      <Tooltip :content="label" :disabled="visible" position="bottom">
        <Button
          class="pc-toolbar-button"
          type="outline"
          shape="circle"
          size="medium"
          :data-tour="tour"
          :data-tour-gateway="tourGateway || undefined"
          :aria-label="label"
          aria-haspopup="menu"
          :aria-expanded="visible"
          :aria-controls="visible ? menuId : undefined"
        >
          <template #icon>
            <svg class="pc-icon" aria-hidden="true">
              <use :href="'#pc-icon-' + icon" />
            </svg>
          </template>
        </Button>
      </Tooltip>
      <template #content>
        <Doption
          v-for="item in items"
          :key="item.value"
          :value="item.value"
          :lang="item.language"
          :disabled="item.disabled"
          :title="item.description"
          :aria-description="item.description"
          :aria-disabled="item.disabled || undefined"
          :aria-checked="item.checked"
          :role="
            item.checked === undefined
              ? 'menuitem'
              : (item.checkedRole ?? 'menuitemradio')
          "
          tabindex="-1"
        >
          <template v-if="item.icon || item.checked !== undefined" #icon>
            <svg
              v-if="item.icon || item.checked"
              class="pc-icon"
              aria-hidden="true"
            >
              <use :href="'#pc-icon-' + (item.icon || 'check-circle')" />
            </svg>
            <span
              v-else
              class="pc-toolbar-option-placeholder"
              aria-hidden="true"
            ></span>
          </template>
          {{ item.label }}
          <template v-if="item.annotation" #suffix>
            <span class="pc-toolbar-menu-annotation">{{
              item.annotation
            }}</span>
          </template>
        </Doption>
        <li v-if="choiceGroup" role="presentation">
          <div class="arco-dropdown-group-title" aria-hidden="true">
            {{ choiceGroup.label }}
          </div>
          <ul
            role="group"
            :aria-label="choiceGroup.label"
            class="m-0 list-none p-0"
          >
            <Doption
              v-for="item in choiceGroup.items"
              :key="item.value"
              :value="item.value"
              role="menuitemradio"
              :aria-checked="item.checked"
              tabindex="-1"
            >
              <template #icon>
                <svg v-if="item.checked" class="pc-icon" aria-hidden="true">
                  <use href="#pc-icon-check-circle" />
                </svg>
                <span
                  v-else
                  class="pc-toolbar-option-placeholder"
                  aria-hidden="true"
                ></span>
              </template>
              <span
                v-if="item.swatch"
                class="pc-toolbar-theme-swatch"
                :data-theme-option="item.swatch"
                aria-hidden="true"
              ></span>
              {{ item.label }}
            </Doption>
          </ul>
        </li>
      </template>
    </Dropdown>
  </li>
</template>
