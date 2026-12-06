<script setup lang="ts">
import ConfigProvider from "@arco-design/web-vue/es/config-provider"
import enUS from "@arco-design/web-vue/es/locale/lang/en-us"
import zhCN from "@arco-design/web-vue/es/locale/lang/zh-cn"
import type { ToolbarPreferences } from "./shell-types"
import WorkbenchToolbar from "./workbench-toolbar.vue"

defineProps<{ state: { preferences: ToolbarPreferences } }>()
</script>

<template>
  <ConfigProvider
    size="medium"
    :locale="state.preferences.language.startsWith('zh') ? zhCN : enUS"
  >
    <WorkbenchToolbar :preferences="state.preferences" />
  </ConfigProvider>
</template>
