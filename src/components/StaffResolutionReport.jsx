import React, { useMemo, useState } from 'react';
import { formatAsianDate, useDashboard } from '../context/DashboardContext';
import { hospitalDate } from '../data/hospitalDates';
import { staffReportColumns, staffReportCsv, summarizeResolutions } from '../data/staffResolutionReport';

export function StaffResolutionReport() {
  const { resolutions } = useDashboard();
  const [start, setStart] = useState(() => hospitalDate(Date.now()));
  const [end, setEnd] = useState(start);
  const [report, setReport] = useState(null);
  const [error, setError] = useState('');

  const rows = useMemo(() => {
    if (!report) return [];
    return summarizeResolutions(resolutions, report.start, report.end);
  }, [report, resolutions]);

  function generate(event) {
    event.preventDefault();
    if (!start || !end || start > end) {
      setError('Choose a start date on or before the end date.');
      return;
    }
    setError('');
    setReport({ start, end });
  }

  async function download(format) {
    setError('');
    try {
      let file;
      if (format === 'xlsx') {
        const { staffReportXlsx } = await import('../data/staffResolutionWorkbook');
        file = new Blob([staffReportXlsx(rows)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      } else {
        file = new Blob(['\ufeff', staffReportCsv(rows)], { type: 'text/csv;charset=utf-8' });
      }
      const url = URL.createObjectURL(file);
      const link = document.createElement('a');
      link.href = url;
      link.download = `staff-resolutions-${report.start}-to-${report.end}.${format}`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      setError('Could not download the report. Try again.');
    }
  }

  return (
    <section className="dmh-card" style={{ marginTop: '1.5rem' }}>
      <div className="dmh-card-header"><h3>Staff Resolution Report</h3></div>
      <div className="dmh-card-body">
        <form onSubmit={generate} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'end', gap: '0.75rem' }}>
          <div className="form-group">
            <label htmlFor="staff-report-start">Start date</label>
            <input id="staff-report-start" className="form-input" type="date" required value={start}
              onChange={event => setStart(event.target.value)} />
          </div>
          <div className="form-group">
            <label htmlFor="staff-report-end">End date</label>
            <input id="staff-report-end" className="form-input" type="date" required value={end}
              onChange={event => setEnd(event.target.value)} />
          </div>
          <button type="submit" className="btn btn-primary">Generate report</button>
        </form>
        {error && <p role="alert" style={{ marginTop: '0.75rem' }}>{error}</p>}
        {report && (
          <div style={{ marginTop: '1rem' }}>
            <div className="account-actions" style={{ marginBottom: '0.75rem' }}>
              <span role="status">{formatAsianDate(report.start)} – {formatAsianDate(report.end)} (IST, inclusive)</span>
              {rows.length > 0 && (
                <>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => download('xlsx')}>Download XLSX</button>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => download('csv')}>Download CSV</button>
                </>
              )}
            </div>
            <div className="table-wrapper">
              <table className="dmh-table" aria-label="Staff resolutions">
                <thead><tr>{staffReportColumns.map(column => <th key={column} scope="col">{column}</th>)}</tr></thead>
                <tbody>
                  {rows.map(([id, name, total], index) => (
                    <tr key={index}><td>{id || '—'}</td><td>{name}</td><td>{total}</td></tr>
                  ))}
                  {!rows.length && <tr><td colSpan={3}>No resolutions in this date range.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
