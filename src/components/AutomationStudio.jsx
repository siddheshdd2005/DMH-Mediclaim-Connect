import React, { useState, useEffect } from 'react';
import { useDashboard, formatAsianDateTime, formatAsianTime } from '../context/DashboardContext';
import confetti from 'canvas-confetti';
import { subscriptionDisplay } from '../data/bridgeStatus';
import {
  Zap,
  RefreshCw,
  Trash2,
  Network,
  Smartphone,
  Server,
  Mail,
  FlaskConical,
  MessageSquare,
  FileImage,
  Activity,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Search,
  X
} from 'lucide-react';

export function AutomationStudio() {
  const { addToast } = useDashboard();
  const [engineStatus, setEngineStatus] = useState(null);
  const [logs, setLogs] = useState([]);
  const [activeFilter, setActiveFilter] = useState('ALL');
  const [selectedTrace, setSelectedTrace] = useState(null);
  const [isRunningTest, setIsRunningTest] = useState(false);
  const [activeTestId, setActiveTestId] = useState(null);

  // Fetch status and logs
  const fetchStatusAndLogs = async () => {
    try {
      const [statusRes, logsRes] = await Promise.all([
        fetch('/api/automation/status'),
        fetch('/api/automation/logs?limit=50')
      ]);
      setEngineStatus(statusRes.ok ? await statusRes.json() : null);
      if (logsRes.ok) setLogs(await logsRes.json());
    } catch (e) {
      console.warn('Could not fetch automation status/logs:', e);
    }
  };

  useEffect(() => {
    fetchStatusAndLogs();
    const interval = setInterval(fetchStatusAndLogs, 5000);
    return () => clearInterval(interval);
  }, []);

  // Run 1-Click Interactive Test in Sandbox
  const runTest = async (testId, testName) => {
    setIsRunningTest(true);
    setActiveTestId(testId);

    try {
      const res = await fetch(`/api/automation/test/${testId}`, { method: 'POST' });
      const data = await res.json();

      if (data.success) {
        addToast('Test Successful', `${testName} completed in native engine!`, 'success');
        confetti({ particleCount: 25, spread: 40 });
        await fetchStatusAndLogs();
      } else {
        addToast('Test Warning', data.error || 'Test returned an issue', 'danger');
      }
    } catch (err) {
      addToast('Test Failed', err.message, 'danger');
    } finally {
      setIsRunningTest(false);
      setActiveTestId(null);
    }
  };

  // Clear trace logs
  const clearLogs = async () => {
    await fetch('/api/automation/logs', { method: 'DELETE' });
    setLogs(previous => previous.filter(log => log.pipeline === 'conversation_resolved'));
    setSelectedTrace(null);
    addToast('Logs Cleared', 'Diagnostic logs have been cleared.', 'info');
  };

  const filteredLogs = logs.filter(log => {
    if (activeFilter === 'ALL') return true;
    if (activeFilter === 'INBOUND') return log.pipeline === 'whatsapp_inbound';
    if (activeFilter === 'OUTBOUND') return log.pipeline === 'outlook_outbound';
    if (activeFilter === 'SUBSCRIPTION') return log.pipeline === 'graph_subscription';
    if (activeFilter === 'RESOLVED') return log.pipeline === 'conversation_resolved';
    if (activeFilter === 'ERRORS') return log.status === 'ERROR';
    return true;
  });

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem', animation: 'fadeIn 0.25s ease-out' }}>
      {/* ── Top Header ── */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem' }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
            <h2 style={{ fontSize: '1.4rem', fontWeight: 800, color: 'var(--text-main)', letterSpacing: '-0.02em', margin: 0, display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Zap size={22} color="#f59e0b" /> Automation Engine & Diagnostics
            </h2>
            <span style={{
              background: '#dcfce7',
              color: '#166534',
              border: '1px solid #bbf7d0',
              padding: '0.2rem 0.6rem',
              borderRadius: '999px',
              fontSize: '0.75rem',
              fontWeight: 700,
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.35rem'
            }}>
              <span style={{ width: '8px', height: '8px', borderRadius: '50%', background: '#22c55e', animation: 'pulse 2s infinite' }} />
              {engineStatus?.liveMessaging === false ? 'Local preview' : engineStatus?.healthy ? 'Bridge API online' : 'Status unavailable'}
            </span>
          </div>
          <p style={{ margin: '0.25rem 0 0 0', fontSize: '0.85rem', color: 'var(--text-muted)' }}>
            Delivery traces and integration diagnostics
          </p>
        </div>

        <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
          <button
            onClick={fetchStatusAndLogs}
            style={{
              padding: '0.5rem 0.85rem',
              borderRadius: '8px',
              border: '1px solid var(--border-light)',
              background: 'white',
              fontSize: '0.8rem',
              fontWeight: 600,
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: '0.35rem'
            }}
          >
            <RefreshCw size={13} /> Refresh
          </button>
          <button
            onClick={clearLogs}
            style={{
              padding: '0.5rem 0.85rem',
              borderRadius: '8px',
              border: '1px solid #fecaca',
              background: '#fff1f2',
              color: '#b91c1c',
              fontSize: '0.8rem',
              fontWeight: 600,
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: '0.35rem'
            }}
          >
            <Trash2 size={13} /> Clear Diagnostic Logs
          </button>
        </div>
      </div>

      {/* ── 1. Visual Topology Architecture ── */}
      <div className="card" style={{ padding: '1.25rem' }}>
        <h3 style={{ fontSize: '0.95rem', fontWeight: 700, color: 'var(--text-main)', marginBottom: '1rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          <Network size={16} color="var(--dmh-teal)" /> Live Pipeline Architecture
        </h3>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '1rem' }}>
          {/* Node 1: Meta WhatsApp */}
          <div style={{
            background: '#f8fafc',
            border: '1px solid var(--border-light)',
            borderRadius: '10px',
            padding: '1rem',
            position: 'relative'
          }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '0.5rem' }}>
              <Smartphone size={22} color="#16a34a" />
              <span style={{ background: '#dcfce7', color: '#166534', fontSize: '0.7rem', fontWeight: 700, padding: '0.15rem 0.45rem', borderRadius: '4px' }}>
                {engineStatus?.liveMessaging === false ? 'Preview only' : engineStatus ? (engineStatus.whatsapp?.configured ? 'Configured' : 'Not configured') : 'Status unavailable'}
              </span>
            </div>
            <div style={{ fontWeight: 700, fontSize: '0.95rem', color: 'var(--text-main)' }}>Meta WhatsApp Cloud API</div>
            <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '0.2rem' }}>Patient Inbound & Delivery</div>
            <div style={{ marginTop: '0.75rem', fontSize: '0.75rem', background: 'white', padding: '0.4rem 0.6rem', borderRadius: '6px', border: '1px solid var(--border-light)', fontFamily: 'monospace' }}>
              Webhook: /api/webhooks/whatsapp
            </div>
          </div>

          {/* Node 2: DMH Native Server */}
          <div style={{
            background: 'linear-gradient(135deg, #f0fdfa 0%, #ccfbf1 100%)',
            border: '1px solid #99f6e4',
            borderRadius: '10px',
            padding: '1rem',
            position: 'relative'
          }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '0.5rem' }}>
              <Server size={22} color="#0d9488" />
              <span style={{ background: '#0d9488', color: 'white', fontSize: '0.7rem', fontWeight: 700, padding: '0.15rem 0.45rem', borderRadius: '4px' }}>
                {engineStatus?.healthy ? 'Online' : 'Status unavailable'}
              </span>
            </div>
            <div style={{ fontWeight: 700, fontSize: '0.95rem', color: '#0f766e' }}>Bridge service</div>
            <div style={{ fontSize: '0.75rem', color: '#115e59', marginTop: '0.2rem' }}>Routes messages and publishes dashboard updates</div>
            <div style={{ marginTop: '0.75rem', fontSize: '0.75rem', background: 'white', padding: '0.4rem 0.6rem', borderRadius: '6px', border: '1px solid #99f6e4', color: '#0f766e' }}>
              Outlook Sent Items polling and subscription watchdog
            </div>
          </div>

          {/* Node 3: Microsoft 365 */}
          <div style={{
            background: '#f8fafc',
            border: '1px solid var(--border-light)',
            borderRadius: '10px',
            padding: '1rem',
            position: 'relative'
          }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '0.5rem' }}>
              <Mail size={22} color="#0078D4" />
              <span style={{ background: '#e0e7ff', color: '#3730a3', fontSize: '0.7rem', fontWeight: 700, padding: '0.15rem 0.45rem', borderRadius: '4px' }}>
                {engineStatus?.liveMessaging === false ? 'Preview only' : engineStatus ? subscriptionDisplay(engineStatus.outlook?.subscription).label : 'Status unavailable'}
              </span>
            </div>
            <div style={{ fontWeight: 700, fontSize: '0.95rem', color: 'var(--text-main)' }}>Microsoft 365 Outlook</div>
            <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '0.2rem' }}>{engineStatus?.outlook?.mailbox || 'Configured mailbox unavailable'}</div>
            <div style={{ marginTop: '0.75rem', fontSize: '0.75rem', background: 'white', padding: '0.4rem 0.6rem', borderRadius: '6px', border: '1px solid var(--border-light)', fontFamily: 'monospace' }}>
              Webhook: /api/webhooks/outlook
            </div>
          </div>
        </div>
      </div>

      {/* ── 2. Interactive Test Sandbox (1-Click Diagnostics) ── */}
      {engineStatus?.liveMessaging === false && <div className="card" style={{ padding: '1.25rem' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
          <h3 style={{ fontSize: '0.95rem', fontWeight: 700, color: 'var(--text-main)', margin: 0, display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <FlaskConical size={16} color="var(--dmh-teal)" /> Inbound delivery tests
          </h3>
          <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
            Run with synthetic records in the local preview.
          </span>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '0.75rem' }}>
          <button
            disabled={isRunningTest}
            onClick={() => runTest('inbound_text', 'Patient Text Message')}
            style={{
              padding: '0.85rem',
              borderRadius: '8px',
              border: '1px solid #bbf7d0',
              background: activeTestId === 'inbound_text' ? '#bbf7d0' : '#f0fdf4',
              color: '#166534',
              cursor: 'pointer',
              textAlign: 'left',
              transition: 'all 0.15s'
            }}
          >
            <div style={{ fontWeight: 700, fontSize: '0.85rem', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
              <MessageSquare size={14} /> Inbound Patient Text
            </div>
            <div style={{ fontSize: '0.75rem', color: '#15803d', marginTop: '0.25rem' }}>
              Simulates Meta WhatsApp webhook with inquiry
            </div>
          </button>

          <button
            disabled={isRunningTest}
            onClick={() => runTest('inbound_ecg', 'Diagnostic ECG Image')}
            style={{
              padding: '0.85rem',
              borderRadius: '8px',
              border: '1px solid #fed7aa',
              background: activeTestId === 'inbound_ecg' ? '#fed7aa' : '#fff7ed',
              color: '#9a3412',
              cursor: 'pointer',
              textAlign: 'left',
              transition: 'all 0.15s'
            }}
          >
            <div style={{ fontWeight: 700, fontSize: '0.85rem', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
              <FileImage size={14} /> Inbound ECG Image
            </div>
            <div style={{ fontSize: '0.75rem', color: '#c2410c', marginTop: '0.25rem' }}>
              Tests diagnostic media vault download pipeline
            </div>
          </button>


        </div>
      </div>}

      {/* ── 3. Live Execution Trace Stream & Payloads ── */}
      <div style={{ display: 'grid', gridTemplateColumns: selectedTrace ? '1fr 1fr' : '1fr', gap: '1.5rem' }}>
        {/* Left: Trace Log List */}
        <div className="card" style={{ padding: '1.25rem' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem', flexWrap: 'wrap', gap: '0.5rem' }}>
            <h3 style={{ fontSize: '0.95rem', fontWeight: 700, color: 'var(--text-main)', margin: 0, display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <Activity size={16} color="var(--dmh-teal)" /> Live Execution Trace Log ({filteredLogs.length})
            </h3>

            {/* Filter Pills */}
            <div style={{ display: 'flex', gap: '0.35rem' }}>
              {['ALL', 'INBOUND', 'OUTBOUND', 'SUBSCRIPTION', 'RESOLVED', 'ERRORS'].map(filter => (
                <button
                  key={filter}
                  onClick={() => setActiveFilter(filter)}
                  style={{
                    padding: '0.25rem 0.55rem',
                    borderRadius: '6px',
                    fontSize: '0.7rem',
                    fontWeight: 700,
                    cursor: 'pointer',
                    border: '1px solid',
                    borderColor: activeFilter === filter ? 'var(--dmh-teal)' : 'var(--border-light)',
                    background: activeFilter === filter ? 'var(--dmh-teal)' : 'white',
                    color: activeFilter === filter ? 'white' : 'var(--text-muted)'
                  }}
                >
                  {filter}
                </button>
              ))}
            </div>
          </div>

          {filteredLogs.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '2.5rem 1rem', color: 'var(--text-muted)' }}>
              <div style={{ display: 'flex', justifyContent: 'center', marginBottom: '0.5rem' }}>
                <Zap size={32} color="var(--text-muted)" />
              </div>
              <div style={{ fontWeight: 600 }}>No execution traces recorded yet</div>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', maxHeight: '500px', overflowY: 'auto' }}>
              {filteredLogs.map(log => {
                const isSelected = selectedTrace?.id === log.id;
                const resolution = log.pipeline === 'conversation_resolved' ? log.responsePayload : null;
                const statusColor = log.status === 'SUCCESS' ? '#22c55e' : log.status === 'WARNING' ? '#eab308' : '#ef4444';
                const statusBg = log.status === 'SUCCESS' ? '#f0fdf4' : log.status === 'WARNING' ? '#fefce8' : '#fef2f2';

                return (
                  <div
                    key={log.id}
                    onClick={() => setSelectedTrace(log)}
                    style={{
                      padding: '0.75rem',
                      borderRadius: '8px',
                      border: `1px solid ${isSelected ? 'var(--dmh-teal)' : 'var(--border-light)'}`,
                      background: isSelected ? '#f0fdfa' : 'white',
                      cursor: 'pointer',
                      transition: 'all 0.1s',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '0.35rem'
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                        <span style={{
                          fontSize: '0.65rem',
                          fontWeight: 800,
                          padding: '0.15rem 0.45rem',
                          borderRadius: '4px',
                          background: statusBg,
                          color: statusColor,
                          border: `1px solid ${statusColor}33`
                        }}>
                          {log.status}
                        </span>
                        <span style={{ fontWeight: 700, fontSize: '0.82rem', color: 'var(--text-main)' }}>
                          {log.title}
                        </span>
                      </div>
                      <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)', fontFamily: 'monospace' }}>
                        {log.durationMs}ms
                      </span>
                    </div>

                    {resolution ? (
                      <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                        <div>{resolution.staffName}{resolution.staffEmployeeId && ` (${resolution.staffEmployeeId})`}</div>
                        <div>{resolution.name} ({resolution.phone}) • {formatAsianDateTime(log.timestamp)}</div>
                      </div>
                    ) : (
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                        <span>Pipeline: <strong style={{ color: 'var(--text-main)' }}>{log.pipeline}</strong> • Steps: {log.steps?.length || 1}</span>
                        <span>{formatAsianTime(log.timestamp)}</span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Right: Selected Trace Detail Inspector */}
        {selectedTrace && (
          <div className="card" style={{ padding: '1.25rem', display: 'flex', flexDirection: 'column', gap: '1rem', maxHeight: '560px', overflowY: 'auto' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', borderBottom: '1px solid var(--border-light)', paddingBottom: '0.75rem' }}>
              <div>
                <h3 style={{ fontSize: '0.95rem', fontWeight: 800, color: 'var(--text-main)', margin: 0, display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <Search size={16} color="var(--dmh-teal)" /> Trace Inspector: {selectedTrace.title}
                </h3>
                <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)', fontFamily: 'monospace' }}>
                  ID: {selectedTrace.id} • Latency: {selectedTrace.durationMs}ms
                </span>
              </div>
              <button
                onClick={() => setSelectedTrace(null)}
                style={{ background: 'none', border: 'none', cursor: 'pointer', display: 'flex', alignItems: 'center', color: 'var(--text-muted)' }}
              >
                <X size={16} />
              </button>
            </div>

            {/* Step-by-Step Breakdown */}
            <div>
              <div style={{ fontSize: '0.78rem', fontWeight: 700, color: 'var(--text-main)', marginBottom: '0.5rem' }}>
                Pipeline Execution Steps:
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
                {selectedTrace.steps?.map((step, idx) => (
                  <div
                    key={idx}
                    style={{
                      background: '#f8fafc',
                      border: '1px solid var(--border-light)',
                      borderRadius: '6px',
                      padding: '0.5rem 0.65rem',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      fontSize: '0.75rem'
                    }}
                  >
                    <span style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontWeight: 600 }}>
                      <span>
                        {step.status === 'OK' ? (
                          <CheckCircle2 size={13} color="#22c55e" />
                        ) : step.status === 'WARNING' ? (
                          <AlertTriangle size={13} color="#f59e0b" />
                        ) : (
                          <XCircle size={13} color="#ef4444" />
                        )}
                      </span>
                      {step.name}
                    </span>
                    <span style={{ fontFamily: 'monospace', color: 'var(--text-muted)' }}>
                      +{step.durationMs}ms
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {/* Payload Viewer */}
            <div>
              <div style={{ fontSize: '0.78rem', fontWeight: 700, color: 'var(--text-main)', marginBottom: '0.35rem' }}>
                Payloads & Metadata:
              </div>
              <pre style={{
                background: '#0f172a',
                color: '#38bdf8',
                padding: '0.85rem',
                borderRadius: '8px',
                fontSize: '0.72rem',
                fontFamily: 'Consolas, Monaco, monospace',
                maxHeight: '220px',
                overflowY: 'auto',
                margin: 0
              }}>
                {JSON.stringify(
                  {
                    request: selectedTrace.requestPayload,
                    response: selectedTrace.responsePayload,
                    error: selectedTrace.error
                  },
                  null,
                  2
                )}
              </pre>
            </div>
          </div>
        )}
      </div>


    </div>
  );
}
