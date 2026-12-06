# Arco 离线主题 · Arco offline themes

本机评审用两个回环地址。仓库根目录运行 `node tools/serve-design-preview.cjs`，在 [5178](http://127.0.0.1:5178/) 查看并自动刷新交互稿。运行 `pnpm --dir webgui/frontend dev --port 5179 --strictPort`，在 [5179](http://127.0.0.1:5179/) 查看连接本机 Launcher 的正式前端。正式构建时，在 `webgui/frontend` 安装 Arco Design Lab 导出的主题包，将 `PICOCLAW_ARCO_THEME` 设置为实际包名（例如 PowerShell 中 `$env:PICOCLAW_ARCO_THEME = "@arco-themes/vue-example"`），再运行 `pnpm --dir webgui/frontend build`。构建读取该包的 `css/arco.css`。省略该变量时使用默认的 Arco Vue 主题。顶栏按钮单击切换日夜，「更多」中可恢复跟随系统。夜间主题变量通过 `body[arco-theme="dark"]` 生效。[Arco 暗黑模式](https://arco.design/vue/docs/dark)

Local review uses two loopback addresses. Run `node tools/serve-design-preview.cjs` from the repository root for the auto-refreshing prototype on [5178](http://127.0.0.1:5178/). Run `pnpm --dir webgui/frontend dev --port 5179 --strictPort` for the real frontend backed by the local Launcher on [5179](http://127.0.0.1:5179/). To select a production theme, install an Arco Design Lab package in `webgui/frontend`, set `PICOCLAW_ARCO_THEME` to its installed package name (for example, `$env:PICOCLAW_ARCO_THEME = "@arco-themes/vue-example"` in PowerShell), and run `pnpm --dir webgui/frontend build`. The build reads `css/arco.css` from the selected package and uses the default Arco Vue theme when the variable is unset. The toolbar button switches between light and dark. Follow system appearance is available in More. Theme packages supply their dark tokens under `body[arco-theme="dark"]`. [Arco dark mode](https://arco.design/vue/docs/dark)

在仓库根目录运行以下命令，用工具自带的 Arco Vue 2.59.0 默认样式生成一份离线审稿页。也可以传入已经应用社区主题的文件来恢复默认样式。

From the repository root, run these commands to generate an offline review page with the tool's default Arco Vue 2.59.0 styles. You can also pass a page already using a community theme to restore its default styles.

```sh
npm ci --prefix webgui/themes
node webgui/themes/apply-arco-theme.cjs --input docs/design/four-column-day.html --output ./four-column-day-default.html
```

将社区主题安装到作者自己的 npm 项目，再用 `--package-root` 指向该项目或其 `node_modules`。将示例包名替换为实际发布的包名。用 Arco Vue 2.59.0 生成预编译主题并提供 `css/arco.css`。构建会把 Arco 输入色转换为完整的 OKLCH 色值。页面直接使用 `var(--primary-6)`、`var(--color-text-1)` 和 `var(--color-bg-2)`。工具只替换页面的 `<style id="arco-theme">`，其后的应用样式仍可使用这些变量。

Install a community theme in your own npm project and point `--package-root` to that project or its `node_modules`. Substitute the published name for the example package. Compile the theme against Arco Vue 2.59.0 and provide `css/arco.css`. Theme compilation converts Arco inputs to complete OKLCH colors. Use `var(--primary-6)`, `var(--color-text-1)`, and `var(--color-bg-2)` directly in app CSS. The tool replaces only `<style id="arco-theme">`, so the app stylesheet that follows can continue using these tokens.

```sh
node webgui/themes/apply-arco-theme.cjs --input docs/design/four-column-day.html --package @arco-themes/vue-example --package-root "/path/to/author-project" --output ./four-column-day-community.html
```

正式构建与离线审稿工具均把主题包内的相对图片和字体嵌入为 `data:` URL，保留 SVG 文件片段、已有的 `data:` URL 及当前页片段。路径相对于主题 CSS，查询参数不参与本地查找。发布主题时请打包 `@import`、使用自包含 SVG，并将资源留在包内。远程 URL、绝对路径和包外资源会报错。安装完成后可离线生成。

Both the production build and the offline review tool embed relative images and fonts as `data:` URLs and preserves SVG asset fragments, existing `data:` URLs, and same-document fragments. Paths resolve from the theme stylesheet. Queries do not affect local lookup. Bundle `@import` rules, use self-contained SVGs, and keep assets inside the published package. Remote URLs, absolute paths, and out-of-package assets produce errors. Builds can run offline after installation.
