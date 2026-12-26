import React from 'react';
import { useDashboard } from '../context/DashboardContext';
import {
  CheckCircle2,
  AlertOctagon,
  AlertTriangle,
  Info
} from 'lucide-react';

export function ToastContainer() {
  const { toasts } = useDashboard();

  const renderIcon = (type) => {
    switch (type) {
      case 'success':
        return <CheckCircle2 size={18} color="#16a34a" />;
      case 'danger':
        return <AlertOctagon size={18} color="#dc2626" />;
      case 'warning':
        return <AlertTriangle size={18} color="#d97706" />;
      default:
        return <Info size={18} color="#0284c7" />;
    }
  };

  if (toasts.length === 0) return null;

  return (
    <div className="toast-stack">
      {toasts.map(toast => {
        // Strip any leading emoji from toast.title if present
        const cleanTitle = (toast.title || '').replace(/^[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\s]+/u, '');
        return (
          <div key={toast.id} className={`toast ${toast.type}`}>
            <span className="toast-icon" style={{ display: 'flex', alignItems: 'center' }}>
              {renderIcon(toast.type)}
            </span>
            <div className="toast-body">
              <div className="toast-title">{cleanTitle || toast.title}</div>
              <div className="toast-message">{toast.message}</div>
              <div className="toast-time">{toast.time}</div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
