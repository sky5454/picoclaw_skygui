# Arco theme packages · Arco 主题包

The sun/moon button changes appearance. **More actions → Daytime theme** selects the palette and component styles used in light mode. New profiles follow system appearance and use **Coral Harbor**, a PicoClaw theme with deep teal navigation, warm paper surfaces and coral action buttons. Liquid Glass, Arco Default and DigitForce are also available. Existing saved choices are respected. Dark mode always uses the original Arco dark stylesheet. You can select a day theme while dark and see it the next time you switch to light. The browser or desktop WebView remembers both preferences locally.

顶栏太阳／月亮按钮切换日夜，「更多 → 日间主题」选择白天的配色和组件样式。新用户跟随系统明暗，日间默认使用 PicoClaw 原创的**珊瑚港**，搭配深海蓝导航、暖白阅读区和珊瑚色操作键。也可选液态玻璃、Arco 默认或 DigitForce，已有选择会保留。夜间固定使用原来的 Arco 黑色。在夜间也可以预选日间主题，下次切回日间就会生效。浏览器和桌面 WebView 各自在本地记住选择。

DigitForce is a community Vue 3 theme by Saber-Kurama, distributed as `@arco-themes/vue-digitforce@0.1.23` (MIT in the package manifest). PicoClaw compiles it to OKLCH and bundles the stylesheet for offline use. Icons continue to use the Arco Vue artwork included in the application. [Theme store entry](https://arco.design/themes/design/2295) · [Vue theme catalog](https://arco.design/themes/?tag=published&depLibrary=%40arco-design%2Fweb-vue) · [Arco IconBox](https://arco.design/iconbox/lib/89/0)

DigitForce 由商店用户 Saber-Kurama 发布，Vue 3 主题包为 `@arco-themes/vue-digitforce@0.1.23`，包清单标注 MIT。PicoClaw 在构建时将其转换为 OKLCH 并随程序分发，运行时可离线使用。图标沿用应用内置的 Arco Vue 官方图标。

To replace the bundled day theme, install the desired Design Lab Vue package under `webgui/frontend`, set `PICOCLAW_ARCO_THEME` to its npm package name and run `pnpm --dir webgui/frontend build`. The build reads its `css/arco.css`; the original Arco package supplies the base and fixed dark theme. To preview the connected frontend locally, run `pnpm --dir webgui/frontend dev --port 5179 --strictPort` with the Web backend on port 18800. For the standalone design prototype run `node tools/serve-design-preview.cjs` on port 5178.

如需替换随程序分发的日间主题，在 `webgui/frontend` 安装 Design Lab 的 Vue 主题包，将 `PICOCLAW_ARCO_THEME` 设为包名，然后运行 `pnpm --dir webgui/frontend build`。构建读取该包的 `css/arco.css`，基础样式和固定夜间主题来自原版 Arco。启动 18800 端口的 Web 后端，再运行 `pnpm --dir webgui/frontend dev --port 5179 --strictPort` 可预览正式前端。静态交互稿仍可通过 `node tools/serve-design-preview.cjs` 在 5178 端口查看。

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
