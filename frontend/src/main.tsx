import { StrictMode, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App.tsx';
import { initAuth } from './auth.ts';
import { createBrowserRouter, RouterProvider } from 'react-router';
import { ThemeProvider } from './theme/ThemeProvider.tsx';
import { initializeFileTypes } from './lib/fileTypes';

const router = createBrowserRouter([{ path: "*", element: <App /> }]);

const root = createRoot(document.getElementById('root')!);

function render(content: ReactNode) {
    root.render(
        <StrictMode>
            <ThemeProvider>{content}</ThemeProvider>
        </StrictMode>,
    );
}

render(null);

initAuth()
    .then(async (authenticated) => {
        if (!authenticated) {
            throw new Error('Authentication failed');
        }

        await initializeFileTypes();

        render(<RouterProvider router={router} />);
    })
    .catch((error: unknown) => {
        console.error('Application initialization failed', error);

        render(<div>Application initialization failed.</div>);
    });
