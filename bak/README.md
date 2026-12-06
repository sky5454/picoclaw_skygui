# 历史客户端归档

[Flutter 客户端](flutter/README_zh.md)保留了 Dart 界面、Android/iOS 原生集成、Flutter 桌面和浏览器项目、资源、测试以及原来的多语言说明和截图。

- [构建说明](flutter/docs/BUILD_GUIDE.md)和[核心程序获取工具](flutter/docs/FETCH_CORE_LOCAL.md)记录了旧客户端的构建和打包过程。[CI 笔记](flutter/docs/CI_BINARIES.md)中的 `fetch_core_binaries.yml` 在本分支的归档前版本中已经缺失。
- [历史 GitHub Actions](flutter/.github/workflows)和 [NSIS 脚本](flutter/.github/picoclaw_installer_fixed.nsi)保留了旧版构建、签名、发布和 APK 上传配置，归档里的工作流不会由 GitHub Actions 自动执行。

当前维护的桌面与浏览器工作台位于 [`webgui/`](../webgui/README.md)。
