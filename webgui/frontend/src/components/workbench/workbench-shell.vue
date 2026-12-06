<script setup lang="ts">
import ConfigProvider from "@arco-design/web-vue/es/config-provider"
import enUS from "@arco-design/web-vue/es/locale/lang/en-us"
import zhCN from "@arco-design/web-vue/es/locale/lang/zh-cn"
import { onMounted, useTemplateRef } from "vue"
import type { ShellPortals, ShellState, WorkbenchScope } from "./shell-types"
import WorkbenchToolbar from "./workbench-toolbar.vue"

const props = defineProps<{
  shell: ShellState
  ready: (targets: ShellPortals) => void
}>()
const navigation = useTemplateRef<HTMLElement>("navigation")
const main = useTemplateRef<HTMLElement>("main")
const navigationToggle = useTemplateRef<HTMLButtonElement>("navigationToggle")
const modes: { scope: WorkbenchScope; icon: string }[] = [
  { scope: "workspace", icon: "message" },
  { scope: "model", icon: "storage" },
  { scope: "tools", icon: "code" },
  { scope: "channels", icon: "user-group" },
  { scope: "general", icon: "settings" },
]
onMounted(() => {
  if (navigation.value && main.value) {
    props.ready({
      navigation: navigation.value,
      main: main.value,
    })
  }
})
function dismissOverlay(event: KeyboardEvent) {
  if (event.defaultPrevented || !props.shell.overlay || !props.shell.open)
    return
  event.preventDefault()
  props.shell.dismiss()
  navigationToggle.value?.focus()
}
</script>

<template>
  <ConfigProvider
    size="medium"
    :locale="shell.language.startsWith('zh') ? zhCN : enUS"
  >
    <div
      class="pc-workbench"
      :data-nav-open="shell.open"
      :data-scope="shell.scope"
      @keydown.esc="dismissOverlay"
    >
      <a class="pc-skip" href="#pc-route-content">{{ shell.labels.skip }}</a>
      <header class="pc-appbar">
        <button
          type="button"
          class="pc-brand"
          :aria-label="shell.labels.workspace"
          @click="shell.navigate('workspace')"
        >
          <img class="pc-mascot" src="/picoclaw-mascot.webp" alt="" />
          <span class="pc-wordmark"
            ><img src="/picoclaw-wordmark.png" alt="PicoClaw"
          /></span>
        </button>
        <nav class="pc-location" :aria-label="shell.labels.location">
          <button
            ref="navigationToggle"
            type="button"
            class="pc-reveal-nav"
            aria-controls="pc-navigation"
            :aria-expanded="shell.open"
            :title="shell.labels.toggle"
            :aria-label="shell.labels.toggle"
            @click="shell.toggle()"
          >
            <svg class="pc-icon" aria-hidden="true">
              <use
                :href="
                  shell.open ? '#pc-icon-menu-fold' : '#pc-icon-menu-unfold'
                "
              />
            </svg>
          </button>
          <ol class="pc-location-path">
            <li
              v-if="shell.page !== shell.labels[shell.scope]"
              class="pc-location-parent"
            >
              <span>{{ shell.labels[shell.scope] }}</span>
              <span aria-hidden="true">/</span>
            </li>
            <li aria-current="page" :title="shell.page">{{ shell.page }}</li>
          </ol>
        </nav>
        <WorkbenchToolbar
          :preferences="shell.preferences"
          :workspace="shell.toolbar"
        />
      </header>
      <div class="pc-shell-body">
        <nav class="pc-rail" :aria-label="shell.labels.navigation">
          <button
            v-for="mode in modes"
            :key="mode.scope"
            type="button"
            :class="[
              'pc-mode',
              { 'pc-mode-first-config': mode.scope === 'model' },
            ]"
            :data-scope-link="mode.scope"
            :data-tour="mode.scope === 'model' ? 'models-nav' : undefined"
            :title="shell.labels[mode.scope]"
            :aria-label="shell.labels[mode.scope]"
            :aria-current="shell.scope === mode.scope ? 'page' : undefined"
            @click="shell.navigate(mode.scope)"
          >
            <svg class="pc-icon" aria-hidden="true" focusable="false">
              <use :href="'#pc-icon-' + mode.icon" />
            </svg>
          </button>
        </nav>
        <div
          v-if="shell.open"
          class="pc-nav-scrim"
          aria-hidden="true"
          @click="shell.dismiss()"
        ></div>
        <aside
          id="pc-navigation"
          ref="navigation"
          class="pc-nav-slot"
          :aria-label="shell.labels[shell.scope]"
          :inert="!shell.open"
        ></aside>
        <div class="pc-document" :inert="shell.overlay && shell.open">
          <main
            id="pc-route-content"
            ref="main"
            class="pc-main-slot"
            tabindex="-1"
          ></main>
        </div>
      </div>
    </div>
  </ConfigProvider>
</template>
