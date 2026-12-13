import { useEffect, useState } from 'react'
import { Topbar } from './components/layout/Topbar'
import { authEvents } from './auth'
import { flushSync } from 'react-dom'
import { Route, Routes } from 'react-router'
import DashboardPage from './pages/DashboardPage'
import ExplorerPage from './pages/ExplorerPage'
import EditorPage from './pages/EditorPage'
import { Toaster } from './components/ui/sonner'
import { LeaveGuardProvider } from './navigation/LeaveGuardProvider'
import { PropertiesProvider } from './properties/PropertiesProvider'
import { PropertiesSidebar } from './properties/PropertiesSidebar'

function App() {
  const [authenticationLost, setAuthenticationLost] =
    useState(false)

  useEffect(() => {
    const handleAuthenticationLost = () => {
      flushSync(() => {
        setAuthenticationLost(true)
      })
    }

    authEvents.addEventListener(
      'authenticationLost',
      handleAuthenticationLost,
    )

    return () => {
      authEvents.removeEventListener(
        'authenticationLost',
        handleAuthenticationLost,
      )
    }
  }, [])

  if (authenticationLost) {
    return (
      <div className="flex h-dvh items-center justify-center">
        <p>Redirecting to login...</p>
      </div>
    )
  }

  return (
    <LeaveGuardProvider>
      <PropertiesProvider>
        <div className="flex h-dvh w-full flex-col overflow-hidden">
          <Topbar />

          <Toaster position="bottom-right" richColors />

          <div className="flex min-h-0 flex-1">
            <main className="min-h-0 min-w-0 flex-1">
              <Routes>
                <Route path="/" element={<DashboardPage />} />
                <Route path="/files" element={<ExplorerPage />} />
                <Route path="/files/:id" element={<ExplorerPage />} />
                <Route path="/editor/:id" element={<EditorPage />} />
              </Routes>
            </main>
            <PropertiesSidebar />
          </div>
        </div>
      </PropertiesProvider>
    </LeaveGuardProvider>
  )
}

export default App