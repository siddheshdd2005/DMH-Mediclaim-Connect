import React, { useState, useRef, useEffect, useMemo } from 'react';
import { matchesHospitalRange } from '../data/hospitalDates';
import { useDashboard } from '../context/DashboardContext';
import { StaffResolutionReport } from './StaffResolutionReport';
import {
  ArcElement, BarController, BarElement, CategoryScale, Chart,
  DoughnutController, Legend, LinearScale, Tooltip
} from 'chart.js';
import {
  BarChart3,
  ArrowDownLeft,
  ArrowUpRight,
  Clock,
  CheckCircle2,
  BarChart2,
  Timer
} from 'lucide-react';

Chart.register(ArcElement, BarController, BarElement, CategoryScale, DoughnutController, Legend, LinearScale, Tooltip);

export default function AnalyticsStudio() {
  const { messages, conversations, overdueCount, pendingCount, resolvedCount, activeCount } = useDashboard();
  const [timeFilter, setTimeFilter] = useState('all'); // 'all', 'today', '7days'

  const bucketRef = useRef(null);
  const statusRef = useRef(null);

  const filteredMessages = useMemo(() => {
    const now = Date.now();
    return timeFilter === 'all' ? messages : messages.filter(message => matchesHospitalRange(message, timeFilter, '', now));
  }, [messages, timeFilter]);

  // Overall Stats
  const totalMessages = filteredMessages.length;
  const inboundCount = filteredMessages.filter(m => String(m.direction || '').toLowerCase().includes('inbound')).length;
  const outboundCount = filteredMessages.filter(m => String(m.direction || '').toLowerCase().includes('outbound')).length;

  const validResponseConvs = conversations.filter(c => typeof c.responseTimeMin === 'number' && c.responseTimeMin > 0);
  const avgResponse = validResponseConvs.length > 0
    ? Math.round(validResponseConvs.reduce((acc, c) => acc + c.responseTimeMin, 0) / validResponseConvs.length)
    : 3;

  const resolutionRate = conversations.length > 0
    ? Math.round((resolvedCount / conversations.length) * 100)
    : 100;

  // Response time buckets
  const responseBuckets = useMemo(() => {
    const buckets = [
      { label: '< 15 min', count: 0 },
      { label: '15–30 min', count: 0 },
      { label: '30–60 min', count: 0 },
      { label: '1–2 hrs', count: 0 },
      { label: '> 2 hrs', count: 0 }
    ];

    conversations.forEach(c => {
      const mins = typeof c.responseTimeMin === 'number' ? c.responseTimeMin : 0;
      if (mins <= 15) {
        buckets[0].count++;
      } else if (mins <= 30) {
        buckets[1].count++;
      } else if (mins <= 60) {
        buckets[2].count++;
      } else if (mins <= 120) {
        buckets[3].count++;
      } else {
        buckets[4].count++;
      }
    });

    return buckets;
  }, [conversations]);

  const dmhAmber = '#F59E0B';

  const statusOptions = {
    indexAxis: 'y',
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: { display: false },
      tooltip: {
        backgroundColor: '#0f172a',
        titleFont: { size: 13, weight: '700' },
        bodyFont: { size: 12 },
        padding: 12,
        cornerRadius: 8,
        borderColor: 'rgba(255,255,255,0.1)',
        borderWidth: 1
      }
    },
    scales: {
      y: {
        grid: { display: false },
        ticks: { font: { size: 11, weight: '500' }, color: '#64748b' }
      },
      x: {
        grid: { color: 'rgba(0,0,0,0.05)', drawBorder: false },
        ticks: { font: { size: 11, weight: '500' }, color: '#64748b', precision: 0 },
        beginAtZero: true
      }
    }
  };

  useEffect(() => {
    if (!bucketRef.current || !statusRef.current) return;
    const bucketChart = new Chart(bucketRef.current, {
      type: 'doughnut',
      data: {
        labels: responseBuckets.map(b => b.label),
        datasets: [{
          data: responseBuckets.map(b => b.count),
          backgroundColor: ['#16a34a', '#0078D4', dmhAmber, '#EA580C', '#DC2626'],
          borderWidth: 2,
          borderColor: '#FFFFFF',
          hoverOffset: 6
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: {
            position: 'bottom',
            labels: {
              font: { size: 11, weight: '500' },
              color: '#64748b',
              usePointStyle: true,
              padding: 14
            }
          }
        }
      }
    });

    const statusChart = new Chart(statusRef.current, {
      type: 'bar',
      data: {
        labels: ['Overdue', 'Pending', 'Resolved', 'Total Active'],
        datasets: [{
          label: 'Conversations',
          data: [overdueCount, pendingCount, resolvedCount, activeCount],
          backgroundColor: ['#DC2626', dmhAmber, '#16a34a', '#0D9488'],
          borderRadius: 5
        }]
      },
      options: statusOptions
    });

    return () => {
      bucketChart.destroy();
      statusChart.destroy();
    };
  }, [responseBuckets, overdueCount, pendingCount, resolvedCount, activeCount]);

  return (
    <div>
      <div className="section-header" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <div>
          <h2>Reports</h2>
          <div className="accent-bar"></div>
        </div>

        {/* Time Filter Toggle */}
        <div style={{ display: 'flex', gap: '6px', background: 'var(--bg-card)', padding: '4px', borderRadius: '8px', border: '1px solid var(--border-light)' }}>
          <button
            className={`btn btn-sm ${timeFilter === 'all' ? 'btn-primary' : 'btn-ghost'}`}
            onClick={() => setTimeFilter('all')}
            style={{ fontSize: '11px', padding: '4px 12px' }}
          >
            All History
          </button>
          <button
            className={`btn btn-sm ${timeFilter === '7days' ? 'btn-primary' : 'btn-ghost'}`}
            onClick={() => setTimeFilter('7days')}
            style={{ fontSize: '11px', padding: '4px 12px' }}
          >
            Past 7 Days
          </button>
          <button
            className={`btn btn-sm ${timeFilter === 'today' ? 'btn-primary' : 'btn-ghost'}`}
            onClick={() => setTimeFilter('today')}
            style={{ fontSize: '11px', padding: '4px 12px' }}
          >
            Today
          </button>
        </div>
      </div>

      {/* Summary KPIs */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: '1rem', marginBottom: '1.5rem' }}>
        <div className="kpi-card teal">
          <div className="kpi-icon"><BarChart3 size={22} /></div>
          <div className="kpi-value">{totalMessages}</div>
          <div className="kpi-label">Total Volume</div>
        </div>
        <div className="kpi-card green">
          <div className="kpi-icon"><ArrowDownLeft size={22} /></div>
          <div className="kpi-value">{inboundCount}</div>
          <div className="kpi-label">WhatsApp Inbound</div>
        </div>
        <div className="kpi-card slate">
          <div className="kpi-icon"><ArrowUpRight size={22} /></div>
          <div className="kpi-value">{outboundCount}</div>
          <div className="kpi-label">Outlook Outbound</div>
        </div>
        <div className="kpi-card amber">
          <div className="kpi-icon"><Clock size={22} /></div>
          <div className="kpi-value">{avgResponse}<span style={{ fontSize: '0.9rem', fontWeight: 500 }}>m</span></div>
          <div className="kpi-label">Avg Turnaround</div>
        </div>
        <div className="kpi-card teal">
          <div className="kpi-icon"><CheckCircle2 size={22} /></div>
          <div className="kpi-value">{resolutionRate}%</div>
          <div className="kpi-label">Resolution Rate</div>
        </div>
      </div>

      {/* Charts Grid */}
      <div className="grid-2">
        <div className="dmh-card">
          <div className="dmh-card-header">
            <h3 style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <Timer size={16} color="var(--dmh-teal)" /> Clinician Response Time Distribution
            </h3>
            <span className="status-badge active">SLA Buckets</span>
          </div>
          <div className="dmh-card-body" style={{ height: 320, padding: '16px' }}>
            <canvas ref={bucketRef}></canvas>
          </div>
        </div>

        <div className="dmh-card">
          <div className="dmh-card-header">
            <h3 style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <BarChart2 size={16} color="var(--dmh-teal)" /> Current Conversation Status
            </h3>
          </div>
          <div className="dmh-card-body" style={{ height: 320, padding: '16px' }}>
            <canvas ref={statusRef} role="img"
              aria-label={`Conversation counts: Overdue ${overdueCount}, Pending ${pendingCount}, Resolved ${resolvedCount}, Total Active ${activeCount}`}></canvas>
          </div>
        </div>
      </div>
      <StaffResolutionReport />
    </div>
  );
}
