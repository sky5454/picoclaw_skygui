const fs = require("node:fs")
const path = require("node:path")

const gitkeepPath = path.resolve(__dirname, "../dist/.gitkeep")
const gitkeepContents =
  "# Keep the embedded frontend dist directory in version control.\n"

fs.mkdirSync(path.dirname(gitkeepPath), { recursive: true })
fs.writeFileSync(gitkeepPath, gitkeepContents)
