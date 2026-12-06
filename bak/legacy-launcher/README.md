# Former bundled PicoClaw launcher

This archive preserves the former Web frontend, Go dashboard backend, and launcher packaging from core commit `691840c7`. The paths under this directory mirror their former positions in the core repository. The original root Makefile, GoReleaser configuration, and CI jobs can be inspected at that commit.

The archive is excluded from core Go commands by its module boundary. To reproduce an old launcher build, check out the original revision separately and follow its build instructions. [Former launcher instructions](web/README.md)

The maintained desktop and browser workbench has its own frontend, backend, installation, and update workflow. It connects to the core over private IPC. [PicoClaw WebGUI](https://github.com/sky5454/picoclaw_skygui/tree/webgui/webgui)
