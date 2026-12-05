import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { initAuth } from './auth.ts';
import { BrowserRouter } from 'react-router';
import { ThemeProvider } from './theme/ThemeProvider.tsx';

const root = createRoot(document.getElementById('root')!);

initAuth()
  .then((authenticated) => {
    if (!authenticated) {
      throw new Error('Authentication failed');
    }

    root.render(
      <StrictMode>
        <ThemeProvider>
          <BrowserRouter>
            <App />
          </BrowserRouter>
        </ThemeProvider>
      </StrictMode>,
    )
  })
  .catch((error: unknown) => {
    console.error('Authentication initialization failed', error);

    root.render(
      <div>Authentication initialization failed.</div>
    )
  })