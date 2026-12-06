import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { RouterProvider, createRouter } from "@tanstack/react-router"
import { StrictMode } from "react"
import ReactDOM from "react-dom/client"

import { AppProviders } from "./app-providers"
import "virtual:picoclaw-arco-theme.css"
import "./components/workbench/workbench.css"
import { protectUnsentWorkbenchWork } from "./features/chat/desktop-workbench"
import { initializeAppearance } from "./hooks/use-theme"
import "./i18n"
import "./index.css"
import { initializeDesktop } from "./lib/desktop"
import { routeTree } from "./routeTree.gen"

initializeDesktop()
protectUnsentWorkbenchWork()
const queryClient = new QueryClient()

const router = createRouter({
  routeTree,
  context: {
    queryClient,
  },
})

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router
  }
}

initializeAppearance()
const rootElement = document.getElementById("root")!
if (!rootElement.innerHTML) {
  const root = ReactDOM.createRoot(rootElement)
  root.render(
    <StrictMode>
      <AppProviders>
        <QueryClientProvider client={queryClient}>
          <RouterProvider router={router} />
        </QueryClientProvider>
      </AppProviders>
    </StrictMode>,
  )
}
