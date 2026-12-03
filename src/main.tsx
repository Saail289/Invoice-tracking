import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import { App } from './ui/App';
import { ServiceProvider } from './ui/api';
import { ToastProvider } from './ui/components/common';
import { InvoiceTrackerService } from './data/service';
import { LocalSession, LocalStorageAdapter } from './data/storage';
import { buildSeedDatabase } from './data/seed';

// Composition root: the only place that chooses the storage implementation.
// To move to a real backend, replace LocalStorageAdapter/LocalSession (or the service) here.
async function start() {
  const root = createRoot(document.getElementById('root')!);
  try {
    const service = await InvoiceTrackerService.open(new LocalStorageAdapter(), new LocalSession(), { seed: buildSeedDatabase });
    root.render(
      <StrictMode>
        <ServiceProvider service={service}>
          <ToastProvider>
            <App />
          </ToastProvider>
        </ServiceProvider>
      </StrictMode>,
    );
  } catch (e) {
    root.render(<pre style={{ padding: 24, color: '#b91c1c' }}>Failed to start: {String(e)}</pre>);
  }
}

void start();
