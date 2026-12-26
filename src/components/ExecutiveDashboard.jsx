import React, { useEffect, useMemo, useState } from 'react';
import { conversationPhone, hospitalDate, matchesHospitalRange } from '../data/hospitalDates';
import { subscriptionDisplay } from '../data/bridgeStatus';
import { formatAsianDateTime, useDashboard } from '../context/DashboardContext';
import { useAuth } from '../context/AuthContext';
import {
  ArrowDownLeft,
  ArrowUpRight,
  AlertTriangle,
  Clock,
  CheckCircle2,
  Timer,
  Activity,
  Paperclip,
  ShieldCheck,
  Inbox,
  AlertCircle
} from 'lucide-react';

function BridgeHealthRow({ label, status, tone = '' }) {
  return (
    <div className="health-item">
      <span className={`health-dot ${tone}`} aria-hidden="true" />
      <span className="health-label">{label}</span>
      <span className="health-status">{status}</span>
    </div>
  );
}

export function ExecutiveDashboard() {
  const { conversations, messages, resolutions, mediaItems, config } = useDashboard();
  const [range, setRange] = useState('today');
  const [date, setDate] = useState(() => hospitalDate(Date.now()));
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);
  const { isAdmin } = useAuth();
  const [bridgeStatus, setBridgeStatus] = useState(null);

  useEffect(() => {
    if (!isAdmin) return;
    const controller = new AbortController();
    const refresh = async () => {
      try {
        const response = await fetch('/api/automation/status', { signal: controller.signal, cache: 'no-store' });
        if (!response.ok) throw new Error('Bridge status unavailable');
        const status = await response.json();
        if (!controller.signal.aborted) setBridgeStatus(status);
      } catch {
        if (!controller.signal.aborted) setBridgeStatus(null);
      }
    };
    refresh();
    const timer = setInterval(refresh, 30000);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, [isAdmin]);

  const graphStatus = bridgeStatus && subscriptionDisplay(bridgeStatus.outlook?.subscription);
  const preview = bridgeStatus?.liveMessaging === false;
  const storage = bridgeStatus?.storage;
  const usedStorage = storage?.usedBytes == null ? 'Status unavailable' : (storage.usedBytes / 1e9).toFixed(2) + ' GB used';

  const stats = useMemo(() => {
    const inRange = item => matchesHospitalRange(item, range, date, now);
    const rangedMessages = messages.filter(inRange);
    const activePhones = new Set(rangedMessages.map(message => conversationPhone(message.phone)));
    const cohort = range === 'all' ? conversations : conversations.filter(conv => activePhones.has(conversationPhone(conv.phone)));
    const responseTimes = cohort.map(conv => conv.responseTimeMin).filter(minutes => minutes > 0);
    const overdue = cohort.filter(conv => conv.status?.includes('Overdue'));
    return {
      received: rangedMessages.filter(message => /inbound/i.test(message.direction)).length,
      replied: rangedMessages.filter(message => /outbound/i.test(message.direction)).length,
      overdue: overdue.length,
      overdueConvs: overdue.sort((a, b) => new Date(a.lastInbound) - new Date(b.lastInbound)).slice(0, 5),
      pending: cohort.filter(conv => conv.status?.includes('Pending')).length,
      resolved: cohort.filter(conv => conv.status?.includes('Resolved')).length,
      responseTime: responseTimes.length ? Math.round(responseTimes.reduce((sum, minutes) => sum + minutes, 0) / responseTimes.length) : 0,
      compliance: cohort.length ? Math.round((cohort.length - overdue.length) / cohort.length * 100) : 100,
      media: mediaItems.filter(inRange).length,
      recent: [...rangedMessages, ...resolutions.filter(inRange).map(item => ({ ...item, kind: 'resolution' }))]
        .sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp)).slice(0, 8)
    };
  }, [conversations, messages, resolutions, mediaItems, range, date, now]);
  const { recent: recentActivity, overdue: overdueCount, overdueConvs } = stats;

  return (
    <div>
      {/* Section Header */}
      <div className="section-header">
        <h2>Overview</h2>
        <div className="accent-bar"></div>
        <div className="date-filter" role="group" aria-label="Overview date range">
          {[['today', 'Today'], ['7days', 'Past 7 Days'], ['all', 'All Time'], ['date', 'Specific date']].map(([id, label]) => (
            <button type="button" key={id} className={`btn btn-sm ${range === id ? 'btn-primary' : 'btn-secondary'}`}
              aria-pressed={range === id} onClick={() => setRange(id)}>{label}</button>
          ))}
          {range === 'date' && <input type="date" className="form-input" aria-label="Overview date"
            value={date} onChange={event => setDate(event.target.value)} />}
        </div>

      </div>

      {/* KPI Grid */}
      <div className="kpi-grid" style={{ marginBottom: '1.5rem' }}>
        <div className="kpi-card teal">
          <div className="kpi-icon"><ArrowDownLeft size={22} /></div>
          <div className="kpi-value">{stats.received}</div>
          <div className="kpi-label">Received</div>
        </div>
        <div className="kpi-card green">
          <div className="kpi-icon"><ArrowUpRight size={22} /></div>
          <div className="kpi-value">{stats.replied}</div>
          <div className="kpi-label">Replied</div>
        </div>
        <div className="kpi-card red">
          <div className="kpi-icon"><AlertTriangle size={22} /></div>
          <div className="kpi-value" style={overdueCount > 0 ? { color: 'var(--dmh-red)' } : {}}>{overdueCount}</div>
          <div className="kpi-label">Overdue</div>
          {overdueCount > 0 && (
            <div className="kpi-trend down" style={{ display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
              <AlertTriangle size={11} /> Needs Attention
            </div>
          )}
        </div>
        <div className="kpi-card amber">
          <div className="kpi-icon"><Clock size={22} /></div>
          <div className="kpi-value">{stats.pending}</div>
          <div className="kpi-label">Waiting for Reply</div>
        </div>
        {isAdmin && <>
        <div className="kpi-card green">
          <div className="kpi-icon"><CheckCircle2 size={22} /></div>
          <div className="kpi-value">{stats.resolved}</div>
          <div className="kpi-label">Resolved</div>
        </div>
        <div className="kpi-card slate">
          <div className="kpi-icon"><Timer size={22} /></div>
          <div className="kpi-value">{stats.responseTime}<span style={{ fontSize: '0.9rem', fontWeight: 500 }}>m</span></div>
          <div className="kpi-label">Avg Response Time</div>
        </div>
        <div className="kpi-card teal">
          <div className="kpi-icon"><Activity size={22} /></div>
          <div className="kpi-value">{stats.compliance}%</div>
          <div className="kpi-label">SLA Compliance</div>
        </div>
        <div className="kpi-card slate">
          <div className="kpi-icon"><Paperclip size={22} /></div>
          <div className="kpi-value">{stats.media}</div>
          <div className="kpi-label">Media Files</div>
        </div>
        </>}
      </div>

      {/* Two Column Layout: System Health + Overdue Radar */}
      <div className={isAdmin ? 'grid-2' : undefined} style={{ marginBottom: '1.5rem' }}>
        {/* System Health Panel */}
        {isAdmin && <div className="dmh-card">
          <div className="dmh-card-header">
            <h3 style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Activity size={18} color="var(--dmh-teal)" /> DMH Bridge System Health
            </h3>
            <span className={`status-badge ${bridgeStatus?.healthy ? 'active' : 'pending'}`}>
              {preview ? 'Local preview' : bridgeStatus?.healthy ? 'API online' : 'Status unavailable'}
            </span>
          </div>
          <div className="dmh-card-body">
            <div className="system-health">
              <BridgeHealthRow label="Meta Cloud API"
                status={preview ? 'Preview only' : bridgeStatus ? (bridgeStatus.whatsapp?.configured ? 'Configured' : 'Not configured') : 'Status unavailable'}
                tone={!preview && bridgeStatus?.whatsapp?.configured ? 'online' : 'warning'} />
              <BridgeHealthRow label="Outlook webhook"
                status={preview ? 'Preview only' : graphStatus?.label || 'Status unavailable'}
                tone={!preview && graphStatus?.active ? 'online' : 'warning'} />
              {!preview && graphStatus?.date && <BridgeHealthRow label="Subscription expiry" status={graphStatus.date}
                tone={graphStatus.active ? 'online' : 'warning'} />}
              <BridgeHealthRow label="Project storage" status={usedStorage} tone={storage?.alert ? 'warning' : ''} />
              {storage?.alert && <div className="login-error" role="alert">Project storage has reached 45 GB.</div>}
              <BridgeHealthRow label="SLA threshold" status={config.slaResponseMinutes + ' min'} />
            </div>
          </div>
        </div>}

        {/* Overdue Radar */}
        <div className="dmh-card" style={overdueCount > 0 ? { borderColor: 'rgba(211,47,47,0.3)' } : {}}>
          <div className="dmh-card-header">
            <h3 style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <AlertCircle size={18} color="var(--dmh-red)" /> Overdue Conversations
            </h3>
            {overdueCount > 0 && (
              <span className="status-badge overdue" style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                <AlertTriangle size={12} /> {overdueCount} Overdue
              </span>
            )}
            {overdueCount === 0 && (
              <span className="status-badge active" style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                <CheckCircle2 size={12} /> All Clear
              </span>
            )}
          </div>
          <div className="dmh-card-body">
            {overdueConvs.length === 0 ? (
              <div className="empty-state" style={{ padding: '2rem 1rem' }}>
                <div className="empty-icon" style={{ display: 'flex', justifyContent: 'center' }}>
                  <ShieldCheck size={36} color="var(--dmh-teal)" />
                </div>
                <h3>No overdue conversations</h3>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                {overdueConvs.map(conv => {
                  const waitMin = conv.lastInbound ? Math.round((Date.now() - new Date(conv.lastInbound).getTime()) / 60000) : 0;
                  return (
                    <div key={conv.phone} className="overdue-pulse" style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '0.75rem',
                      padding: '0.7rem 0.85rem',
                      background: '#FEF2F2',
                      borderRadius: 'var(--radius-md)',
                      border: '1px solid #FECACA',
                    }}>
                      <div className="conv-avatar red" style={{ width: 36, height: 36, fontSize: '0.75rem' }}>
                        {conv.name.split(' ').map(w => w[0]).join('').slice(0, 2)}
                      </div>
                      <div style={{ flex: 1 }}>
                        <div style={{ fontWeight: 600, fontSize: '0.82rem', color: 'var(--dmh-charcoal)' }}>{conv.name}</div>
                        <div style={{ fontSize: '0.72rem', color: 'var(--dmh-red)' }}>Waiting {waitMin} min • {conv.phone}</div>
                      </div>
                      <span className="status-badge overdue" style={{ fontSize: '0.68rem', display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                        <Clock size={11} /> {waitMin}m
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Recent Activity Feed */}
      <div className="dmh-card">
        <div className="dmh-card-header">
          <h3 style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Activity size={18} color="var(--dmh-teal)" /> Recent Activity
          </h3>
          <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>Last {recentActivity.length} entries</span>
        </div>
        <div className="dmh-card-body" style={{ padding: 0 }}>
          {recentActivity.length === 0 ? (
            <div className="empty-state" style={{ padding: '2.5rem 1rem' }}>
              <div className="empty-icon" style={{ display: 'flex', justifyContent: 'center' }}>
                <Inbox size={36} color="var(--text-muted)" />
              </div>
              <h3>No activity in this date range</h3>
              <p>Patient messages, staff replies, and resolutions will appear here.</p>
            </div>
          ) : (
            <table className="dmh-table">
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Activity</th>
                  <th>Patient</th>
                  <th>Details</th>
                  <th>Media</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {recentActivity.map(msg => {
                  const resolved = msg.kind === 'resolution';
                  const inbound = msg.direction?.includes('Inbound');
                  return (
                    <tr key={msg.id}>
                      <td style={{ fontFamily: 'JetBrains Mono', fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                        {resolved ? formatAsianDateTime(msg.timestamp) : msg.time}
                      </td>
                      <td>
                        <span className={`status-badge ${resolved || inbound ? 'active' : 'system'}`} style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                          {resolved ? 'Resolved' : inbound ? <><ArrowDownLeft size={12} /> In</> : <><ArrowUpRight size={12} /> Out</>}
                        </span>
                      </td>
                      <td>
                        <div style={{ fontWeight: 600, fontSize: '0.82rem' }}>{msg.name}</div>
                        <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>{msg.phone}</div>
                      </td>
                      <td style={{ maxWidth: 250, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: resolved ? 'normal' : 'nowrap', overflowWrap: 'anywhere', fontSize: '0.8rem' }}>
                        {resolved ? <>{msg.staffName}{msg.staffEmployeeId && ` (${msg.staffEmployeeId})`}</> : msg.messageText}
                      </td>
                      <td>
                        <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>{msg.mediaType}</span>
                      </td>
                      <td>
                        {!resolved && <span className={`status-badge ${msg.deliveryStatus === 'delivered' ? 'active' : 'pending'}`}>
                          {msg.deliveryStatus}
                        </span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
