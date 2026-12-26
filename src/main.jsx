import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';

const PrintPage = React.lazy(() => import('./components/AttachmentPrintPage'));

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    {window.location.pathname === '/attachment-print' ? (
      <React.Suspense fallback={<p role="status">Opening attachment…</p>}>
        <PrintPage />
      </React.Suspense>
    ) : <App />}
  </React.StrictMode>
);
