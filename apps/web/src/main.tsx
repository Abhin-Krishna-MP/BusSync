import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { ErrorBoundary } from './components/error-boundary';
import { IdentityProvider } from './features/identity/session';
import { AppRouter } from './router';
import '@busync/design-tokens/tokens.css';
import './styles/fonts.css';
import './styles/global.css';
import './styles/auth.css';

const root = document.getElementById('root');
if (!root) throw new Error('Missing Busync root element');

createRoot(root).render(
  <StrictMode>
    <ErrorBoundary>
      <IdentityProvider>
        <AppRouter />
      </IdentityProvider>
    </ErrorBoundary>
  </StrictMode>,
);

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js').catch(() => undefined);
  });
}
