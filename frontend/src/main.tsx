import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App.tsx';
import { initAuth } from './auth.ts';
import { BrowserRouter } from 'react-router';
import { ThemeProvider } from './theme/ThemeProvider.tsx';
import { initializeFileTypes } from './lib/fileTypes';

const root = createRoot(document.getElementById('root')!);

initAuth()
    .then(async (authenticated) => {
        if (!authenticated) {
            throw new Error('Authentication failed');
        }

        await initializeFileTypes();

        root.render(
            <StrictMode>
                <ThemeProvider>
                    <BrowserRouter>
                        <App />
                    </BrowserRouter>
                </ThemeProvider>
            </StrictMode>,
        );
    })
    .catch((error: unknown) => {
        console.error('Application initialization failed', error);

        root.render(
            <div>Application initialization failed.</div>,
        );
    });