import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { once } from "node:events"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { setTimeout as sleep } from "node:timers/promises"

const [chrome, base, passwordFile, phase] = process.argv.slice(2)
assert.ok(chrome && base && passwordFile && ["first", "restart"].includes(phase))
const password = (await readFile(passwordFile, "utf8")).trim()
const profile = await mkdtemp(join(tmpdir(), "picoclaw-chrome-"))
const browser = spawn(
  chrome,
  [
    "--headless=new",
    "--no-sandbox",
    "--disable-dev-shm-usage",
    "--disable-background-networking",
    "--no-first-run",
    "--remote-debugging-address=127.0.0.1",
    "--remote-debugging-port=0",
    "--remote-allow-origins=*",
    "--window-size=1280,800",
    `--user-data-dir=${profile}`,
    "about:blank",
  ],
  { stdio: "ignore" },
)
const stopped = once(browser, "exit").catch(() => {})
let socket

async function waitFor(label, probe) {
  const deadline = Date.now() + 20_000
  let lastError
  while (Date.now() < deadline) {
    try {
      const result = await probe()
      if (result) return result
    } catch (error) {
      lastError = error
    }
    if (browser.exitCode !== null) throw new Error("Chrome exited before " + label)
    await sleep(150)
  }
  throw new Error("Timed out waiting for " + label, { cause: lastError })
}

try {
  const target = await waitFor("Chrome DevTools", async () => {
    const portFile = await readFile(join(profile, "DevToolsActivePort"), "utf8")
    const port = Number(portFile.split("\n")[0])
    if (!port) return null
    const response = await fetch(`http://127.0.0.1:${port}/json/list`, {
      signal: AbortSignal.timeout(2_000),
    })
    const tabs = await response.json()
    return tabs.find((item) => item.type === "page")
  })
  socket = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true })
    socket.addEventListener("error", reject, { once: true })
  })
  const pending = new Map()
  let nextId = 0
  socket.addEventListener("message", (event) => {
    const { id, result, error } = JSON.parse(event.data)
    pending.get(id)?.(result, error)
  })

  function cdp(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++nextId
      const timer = setTimeout(() => {
        pending.delete(id)
        reject(new Error("DevTools timeout for " + method))
      }, 5_000)
      pending.set(id, (result, error) => {
        clearTimeout(timer)
        pending.delete(id)
        if (error) reject(new Error(method + ": " + error.message))
        else resolve(result)
      })
      socket.send(JSON.stringify({ id, method, params }))
    })
  }

  async function evaluate(expression) {
    const reply = await cdp("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    })
    if (reply.exceptionDetails) throw new Error(reply.exceptionDetails.text)
    return reply.result.value
  }

  await cdp("Page.navigate", { url: base + "/" })
  await waitFor("rendered login form", () => evaluate(
    'location.pathname === "/launcher-login" && !!document.querySelector("#launcher-password")',
  ))

  async function submitLogin(value) {
    await evaluate('document.querySelector("#launcher-password").focus(); document.activeElement.select()')
    await cdp("Input.insertText", { text: value })
    await evaluate('document.querySelector("#launcher-password").form.requestSubmit()')
  }
  if (phase === "first") {
    await submitLogin("wrong-smoke-password")
    await waitFor("visible invalid-password response", () => evaluate(
      'location.pathname === "/launcher-login" && !!document.querySelector("form [role=alert]")',
    ))
  }
  await submitLogin(password)
  await waitFor("rendered authenticated workbench", () => evaluate(
    'location.pathname === "/" && !!document.querySelector(".pc-chat-workspace")',
  ))
  const { cookies } = await cdp("Network.getCookies", { urls: [base + "/"] })
  assert.ok(cookies.some((entry) =>
    entry.name === "picoclaw_launcher_auth" && entry.httpOnly && entry.sameSite === "Lax"),
  "login should set an HttpOnly SameSite=Lax cookie")
  const session = await evaluate('fetch("/api/auth/status").then((r) => r.json())')
  assert.equal(session.authenticated, true)
  assert.equal(session.initialized, true)
  if (phase === "first") {
    const status = await evaluate(`fetch("/api/config", {
      method: "PATCH", headers: {"Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest"},
      body: JSON.stringify({agents: {defaults: {max_tokens: 32123}}})
    }).then((r) => r.status)`)
    assert.equal(status, 200, "authenticated config update")
  }
  const settings = await evaluate('fetch("/api/config").then(async (r) => ({status:r.status, body: await r.json()}))')
  assert.equal(settings.status, 200)
  assert.equal(settings.body.agents.defaults.max_tokens, 32123)
  assert.ok(!settings.body.agents.defaults.model_name, "fixture would start a model")
  console.log(`PASS: Chrome ${phase} login, workbench rendering and config API`)
} finally {
  socket?.close()
  browser.kill()
  await Promise.race([stopped, sleep(3_000)])
  if (browser.exitCode === null && browser.signalCode === null) browser.kill("SIGKILL")
  await rm(profile, { recursive: true, force: true, maxRetries: 3 })
}
