# Former bundled PicoClaw launcher

This archive preserves the Web frontend, Go dashboard backend, and launcher packaging from PicoClaw commit `5351ae8b`. Paths mirror their former positions in the repository. The mixed build and release files in this directory are original copies, including the jobs and commands that previously built and released the launcher.

The nested Go module keeps the archive outside the active core build, test, lint, and dependency graph. GitHub Actions workflows here are historical copies. To reproduce an old launcher build, check out the original revision separately and follow the [former launcher instructions](web/README.md).

The maintained desktop and browser workbench is available in the [workbench integration tracker](https://github.com/afjcjsbx/picoclaw/issues/942).
