declare module "*.vue" {
  import type { DefineComponent } from "vue"
  const component: DefineComponent
  export default component
}

declare module "virtual:picoclaw-arco-theme.css"
declare module "virtual:picoclaw-day-theme.css?url" {
  const href: string
  export default href
}

declare const __PICOCLAW_DAY_THEME_NAME__: string
