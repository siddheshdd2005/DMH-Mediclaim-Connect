import React, { useState } from 'react';
import { SeekableAudio } from './SeekableAudio';
import { useDashboard } from '../context/DashboardContext';
import { useAuth } from '../context/AuthContext';
import { AttachmentPrintLink } from './AttachmentPrintLink';
import {
  Table,
  LayoutGrid,
  Search,
  Paperclip,
  Image as ImageIcon,
  FileText,
  Mic,
  Film,
  FolderArchive,
  ArrowDownLeft,
  ArrowUpRight,
  Eye,
  Download,
  User,
  X
} from 'lucide-react';

const fileTypeLabels = { image: 'Image', document: 'Document', audio: 'Audio', video: 'Video' };

function fileTypeLabel(item) {
  if (item.mimeType === 'application/pdf' || /\.pdf$/i.test(item.filename || '')) return 'PDF';
  return fileTypeLabels[item.mediaType] || 'Attachment';
}

export function MediaVault() {
  const { mediaItems, expiredDocuments } = useDashboard();
  const { isAdmin } = useAuth();
  const [searchTerm, setSearchTerm] = useState('');
  const [typeFilter, setTypeFilter] = useState('all');
  const [dirFilter, setDirFilter] = useState('all');
  const [viewMode, setViewMode] = useState('table'); // 'table' | 'grid'
  const [previewMedia, setPreviewMedia] = useState(null);

  const filtered = mediaItems.filter(item => {
    const matchSearch = !searchTerm ||
      item.name?.toLowerCase().includes(searchTerm.toLowerCase()) ||
      item.filename?.toLowerCase().includes(searchTerm.toLowerCase()) ||
      item.caption?.toLowerCase().includes(searchTerm.toLowerCase());
    const matchType = typeFilter === 'all' || item.mediaType === typeFilter;
    const matchDir = dirFilter === 'all' ||
      (dirFilter === 'inbound' && item.direction?.includes('Inbound')) ||
      (dirFilter === 'outbound' && item.direction?.includes('Outbound'));
    return matchSearch && matchType && matchDir;
  }).sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));

  const renderTypeIcon = (type, size = 18) => {
    switch (type) {
      case 'image':
        return <ImageIcon size={size} color="var(--dmh-teal)" />;
      case 'document':
        return <FileText size={size} color="#E53E3E" />;
      case 'audio':
        return <Mic size={size} color="#8B5CF6" />;
      case 'video':
        return <Film size={size} color="#0078D4" />;
      default:
        return <Paperclip size={size} color="var(--dmh-teal)" />;
    }
  };

  const typeCats = [
    { id: 'all', label: 'All Files', count: mediaItems.length, icon: <Paperclip size={20} /> },
    { id: 'image', label: 'Diagnostic Images', count: mediaItems.filter(m => m.mediaType === 'image').length, icon: <ImageIcon size={20} /> },
    { id: 'document', label: 'Lab Reports & PDFs', count: mediaItems.filter(m => m.mediaType === 'document').length, icon: <FileText size={20} /> },
    { id: 'audio', label: 'Voice Notes', count: mediaItems.filter(m => m.mediaType === 'audio').length, icon: <Mic size={20} /> },
  ];

  const getMediaUrl = (filename) => `/api/media/view/${encodeURIComponent(filename)}`;
  const getDownloadUrl = (filename) => `/api/media/download/${encodeURIComponent(filename)}`;

  const isImageFile = (item) => item.mediaType === 'image' || /\.(jpe?g|png|webp|gif|bmp)$/i.test(item.filename || '');
  const isPdfFile = (item) => item.mimeType === 'application/pdf' || /\.pdf$/i.test(item.filename || '');
  const isAudioFile = (item) => item.mediaType === 'audio' || /\.(ogg|mp3|wav|m4a|aac|amr)$/i.test(item.filename || '');
  const isVideoFile = (item) => item.mediaType === 'video' || /\.(mp4|mov|webm|3gp)$/i.test(item.filename || '');

  return (
    <div className="media-vault">
      <div className="section-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div>
          <h2>Files & Attachments</h2>
          <div className="accent-bar"></div>
        </div>
        <div className="media-vault-view-switch" style={{ display: 'flex', gap: '0.4rem', background: 'var(--bg-card)', padding: '0.25rem', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-light)' }}>
          <button
            className={`btn btn-sm ${viewMode === 'table' ? 'btn-primary' : 'btn-secondary'}`}
            style={{ fontSize: '0.75rem', padding: '0.3rem 0.7rem', display: 'inline-flex', alignItems: 'center', gap: '5px' }}
            onClick={() => setViewMode('table')}
          >
            <Table size={13} /> Table List
          </button>
          <button
            className={`btn btn-sm ${viewMode === 'grid' ? 'btn-primary' : 'btn-secondary'}`}
            style={{ fontSize: '0.75rem', padding: '0.3rem 0.7rem', display: 'inline-flex', alignItems: 'center', gap: '5px' }}
            onClick={() => setViewMode('grid')}
          >
            <LayoutGrid size={13} /> Visual Gallery
          </button>
        </div>
      </div>

      {/* Category KPI Cards */}
      <div className="media-vault-kpis" style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '0.75rem', marginBottom: '1.25rem' }}>
        {typeCats.map(cat => (
          <button
            key={cat.id}
            className={`kpi-card ${typeFilter === cat.id ? 'teal' : 'slate'}`}
            onClick={() => setTypeFilter(cat.id)}
            style={{
              cursor: 'pointer',
              textAlign: 'left',
              border: typeFilter === cat.id ? '2px solid var(--dmh-teal)' : '1px solid var(--border-light)',
              padding: '1rem',
            }}
          >
            <div className="kpi-icon">{cat.icon}</div>
            <div className="kpi-value" style={{ fontSize: '1.5rem' }}>{cat.count}</div>
            <div className="kpi-label" style={{ fontSize: '0.7rem' }}>{cat.label}</div>
          </button>
        ))}
      </div>

      {/* Filters */}
      <div className="dmh-card" style={{ marginBottom: '1rem' }}>
        <div className="media-vault-filters" style={{ padding: '0.85rem 1.25rem', display: 'flex', alignItems: 'center', gap: '1rem' }}>
          <div className="search-box" style={{ flex: 1 }}>
            <span className="search-icon"><Search size={14} /></span>
            <input
              type="text"
              placeholder="Search files by patient name, filename, or clinical caption..."
              value={searchTerm}
              onChange={e => setSearchTerm(e.target.value)}
            />
          </div>
          <div className="tab-pills">
            <button className={`tab-pill ${dirFilter === 'all' ? 'active' : ''}`} onClick={() => setDirFilter('all')}>All</button>
            <button className={`tab-pill ${dirFilter === 'inbound' ? 'active' : ''}`} onClick={() => setDirFilter('inbound')} style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
              <ArrowDownLeft size={12} /> Received
            </button>
            <button className={`tab-pill ${dirFilter === 'outbound' ? 'active' : ''}`} onClick={() => setDirFilter('outbound')} style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
              <ArrowUpRight size={12} /> Sent
            </button>
          </div>
        </div>
      </div>

      {/* Visual Gallery View */}
      {viewMode === 'grid' && (
        <div className="media-vault-gallery" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: '1rem', marginBottom: '1.5rem' }}>
          {filtered.length === 0 ? (
            <div className="dmh-card" style={{ gridColumn: '1 / -1', padding: '2.5rem 1rem', textAlign: 'center' }}>
              <div style={{ display: 'flex', justifyContent: 'center', marginBottom: '0.75rem' }}>
                <FolderArchive size={40} color="var(--text-muted)" />
              </div>
              <h3>No Media Files Found</h3>
              <p style={{ color: 'var(--text-muted)' }}>No media matching current criteria.</p>
            </div>
          ) : (
            filtered.map(item => {
              if (expiredDocuments.has(item.filename)) {
                return <div key={item.id} className="dmh-card"><div className="dmh-card-body">
                  <strong>{item.filename}</strong>
                  <div className="expired-attachment">Attachment expired</div>
                  <div>{item.name} · {item.date}</div>
                </div></div>;
              }
              const isImg = isImageFile(item);
              const isPdf = isPdfFile(item);
              const isAud = isAudioFile(item);
              const isVid = isVideoFile(item);
              const mediaUrl = getMediaUrl(item.filename);

              return (
                <div
                  key={item.id}
                  className="dmh-card"
                  style={{
                    overflow: 'hidden',
                    display: 'flex',
                    flexDirection: 'column',
                    transition: 'transform 0.2s, box-shadow 0.2s',
                    cursor: 'pointer'
                  }}
                  onMouseOver={e => e.currentTarget.style.transform = 'translateY(-3px)'}
                  onMouseOut={e => e.currentTarget.style.transform = 'translateY(0)'}
                >
                  {/* Visual Top Preview */}
                  <div
                    style={{
                      height: '160px',
                      background: '#0f172a',
                      position: 'relative',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      overflow: 'hidden'
                    }}
                    onClick={() => setPreviewMedia(item)}
                  >
                    {isImg ? (
                      <img
                        src={mediaUrl}
                        alt={item.filename}
                        style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                        onError={(e) => {
                          e.currentTarget.onerror = null;
                          e.currentTarget.src = mediaUrl;
                        }}
                      />
                    ) : isPdf ? (
                      <div style={{ textAlign: 'center', color: '#fff' }}>
                        <div style={{ background: '#E53E3E', color: '#fff', padding: '0.5rem 1rem', borderRadius: 'var(--radius-md)', fontWeight: 800, fontSize: '1.1rem', display: 'inline-block', marginBottom: '0.4rem' }}>
                          PDF REPORT
                        </div>
                        <div style={{ fontSize: '0.75rem', opacity: 0.85 }}>Click to Preview Document</div>
                      </div>
                    ) : isAud ? (
                      <div style={{ textAlign: 'center', color: '#fff', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '6px' }}>
                        <Mic size={36} color="var(--dmh-teal)" />
                        <div style={{ fontSize: '0.75rem' }}>Audio / Voice Note</div>
                      </div>
                    ) : isVid ? (
                      <div style={{ textAlign: 'center', color: '#fff', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '6px' }}>
                        <Film size={36} color="#0078D4" />
                        <div style={{ fontSize: '0.75rem' }}>Video Clip</div>
                      </div>
                    ) : (
                      <div style={{ textAlign: 'center', color: '#fff', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '6px' }}>
                        <FileText size={36} color="var(--dmh-teal)" />
                        <div style={{ fontSize: '0.75rem' }}>Clinical Attachment</div>
                      </div>
                    )}

                    <span
                      className={`status-badge ${item.direction?.includes('Inbound') ? 'active' : 'system'}`}
                      style={{ position: 'absolute', top: '8px', right: '8px', fontSize: '0.65rem', display: 'inline-flex', alignItems: 'center', gap: '3px' }}
                    >
                      {item.direction?.includes('Inbound') ? <><ArrowDownLeft size={11} /> Received</> : <><ArrowUpRight size={11} /> Sent</>}
                    </span>
                  </div>

                  {/* Card Body */}
                  <div style={{ padding: '0.85rem', flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
                    <div>
                      <div style={{ fontWeight: 700, fontSize: '0.82rem', color: 'var(--dmh-charcoal)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', marginBottom: '0.2rem' }} title={item.filename}>
                        {item.filename}
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.75rem', color: 'var(--text-muted)', marginBottom: '0.4rem' }}>
                        <User size={13} color="var(--dmh-teal)" />
                        <strong style={{ color: 'var(--text-primary)' }}>{item.name}</strong>
                      </div>
                      {item.caption && (
                        <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)', background: 'var(--bg-app)', padding: '0.35rem 0.5rem', borderRadius: 4, marginBottom: '0.5rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          "{item.caption}"
                        </div>
                      )}
                    </div>

                    <div className="media-vault-gallery-meta" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', paddingTop: '0.5rem', borderTop: '1px solid var(--border-light)', marginTop: '0.4rem' }}>
                      <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>{item.sizeEst || 'File'} • {item.date}</span>
                      <div className="media-vault-actions" style={{ display: 'flex', gap: '0.35rem' }}>
                        <AttachmentPrintLink filename={item.filename} direction={item.direction} />
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          style={{ padding: '0.25rem 0.55rem', fontSize: '0.7rem', display: 'inline-flex', alignItems: 'center', gap: '3px' }}
                          onClick={(e) => { e.stopPropagation(); setPreviewMedia(item); }}
                        >
                          <Eye size={11} /> View
                        </button>
                        <a
                          href={getDownloadUrl(item.filename)}
                          download={item.filename}
                          className="btn btn-sm btn-secondary"
                          style={{ padding: '0.25rem 0.55rem', fontSize: '0.7rem', textDecoration: 'none', display: 'inline-flex', alignItems: 'center' }}
                          onClick={(e) => e.stopPropagation()}
                        >
                          <Download size={11} />
                        </a>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* Table List View */}
      {viewMode === 'table' && (
        <div className="dmh-card">
          <div className="dmh-card-header">
            <h3 style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <FolderArchive size={16} color="var(--dmh-teal)" /> Media Archive
            </h3>
            <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>{filtered.length} clinical files</span>
          </div>
          <div className="dmh-card-body" style={{ padding: 0 }}>
            {filtered.length === 0 ? (
              <div className="empty-state">
                <div className="empty-icon" style={{ display: 'flex', justifyContent: 'center' }}>
                  <FolderArchive size={36} color="var(--text-muted)" />
                </div>
                <h3>No Media Files Found</h3>
                <p>No files match your current filters. Try adjusting your search.</p>
              </div>
            ) : (
              <table className="dmh-table media-vault-table" role="table">
                <thead role="rowgroup">
                  <tr role="row">
                    <th scope="col" role="columnheader">Preview</th>
                    <th scope="col" role="columnheader">Filename</th>
                    <th scope="col" role="columnheader">Patient</th>
                    <th scope="col" role="columnheader">Direction</th>
                    <th scope="col" role="columnheader">Date</th>
                    <th scope="col" role="columnheader">Size</th>
                    <th scope="col" role="columnheader">{isAdmin ? 'MIME Type' : 'File Type'}</th>
                    <th scope="col" role="columnheader" style={{ textAlign: 'right' }}>Actions</th>
                  </tr>
                </thead>
                <tbody role="rowgroup">
                  {filtered.map(item => {
                    const expired = expiredDocuments.has(item.filename);
                    const isImg = !expired && isImageFile(item);
                    const isPdf = !expired && isPdfFile(item);
                    const mediaUrl = getMediaUrl(item.filename);
                    const downloadUrl = getDownloadUrl(item.filename);

                    return (
                      <tr key={item.id} role="row">
                        <td role="cell" data-label="Preview">
                          {isImg ? (
                            <div
                              style={{ width: '42px', height: '42px', borderRadius: 'var(--radius-sm)', overflow: 'hidden', cursor: 'pointer', border: '1px solid rgba(0,0,0,0.1)', background: '#0f172a' }}
                              onClick={() => setPreviewMedia(item)}
                              title="Click to preview"
                            >
                              <img
                                src={mediaUrl}
                                alt={item.filename}
                                style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                              />
                            </div>
                          ) : isPdf ? (
                            <div
                              style={{ width: '42px', height: '42px', borderRadius: 'var(--radius-sm)', background: '#FEE2E2', color: '#DC2626', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 800, fontSize: '0.65rem', cursor: 'pointer', border: '1px solid #FCA5A5' }}
                              onClick={() => setPreviewMedia(item)}
                              title="Click to view PDF"
                            >
                              PDF
                            </div>
                          ) : (
                            <div style={{ width: '42px', height: '42px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                              {renderTypeIcon(item.mediaType, 22)}
                            </div>
                          )}
                        </td>
                        <td role="cell" data-label="Filename">
                          <div
                            style={{ fontWeight: 600, fontSize: '0.82rem', cursor: expired ? 'default' : 'pointer', color: 'var(--dmh-teal)' }}
                            onClick={expired ? undefined : () => setPreviewMedia(item)}
                          >
                            {item.filename}
                          </div>
                          {item.caption && (
                            <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {item.caption}
                            </div>
                          )}
                        </td>
                        <td role="cell" data-label="Patient">
                          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                            <div className="conv-avatar teal" style={{ width: 28, height: 28, fontSize: '0.6rem' }}>
                              {(item.name || 'P').split(' ').map(w => w[0]).join('').slice(0, 2)}
                            </div>
                            <div>
                              <div style={{ fontWeight: 600, fontSize: '0.8rem' }}>{item.name}</div>
                              <div style={{ fontSize: '0.68rem', color: 'var(--text-muted)' }}>{item.phone}</div>
                            </div>
                          </div>
                        </td>
                        <td role="cell" data-label="Direction">
                          <span className={`status-badge ${item.direction?.includes('Inbound') ? 'active' : 'system'}`} style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                            {item.direction?.includes('Inbound') ? <><ArrowDownLeft size={11} /> Received</> : <><ArrowUpRight size={11} /> Sent</>}
                          </span>
                        </td>
                        <td role="cell" data-label="Date" style={{ fontFamily: 'JetBrains Mono', fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                          {item.date}
                        </td>
                        <td role="cell" data-label="Size" style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                          {item.sizeEst || 'File'}
                        </td>
                        <td role="cell" data-label={isAdmin ? 'MIME Type' : 'File Type'}>
                          {isAdmin ? <code style={{ fontSize: '0.68rem', padding: '0.2rem 0.5rem', background: 'var(--bg-app)', borderRadius: 'var(--radius-sm)', color: 'var(--text-muted)' }}>
                            {item.mimeType || 'attachment'}
                          </code> : fileTypeLabel(item)}
                        </td>
                        <td role="cell" data-label="Actions" style={{ textAlign: 'right' }}>
                          {expired ? <span className="expired-attachment">Attachment expired</span> : <div className="media-vault-actions" style={{ display: 'inline-flex', gap: '0.4rem' }}>
                            <AttachmentPrintLink filename={item.filename} direction={item.direction} />
                            <button
                              type="button"
                              className="btn btn-sm btn-primary"
                              style={{ fontSize: '0.72rem', padding: '0.25rem 0.55rem', display: 'inline-flex', alignItems: 'center', gap: '3px' }}
                              onClick={() => setPreviewMedia(item)}
                            >
                              <Eye size={11} /> View
                            </button>
                            <a
                              href={downloadUrl}
                              download={item.filename}
                              className="btn btn-sm btn-secondary"
                              style={{ fontSize: '0.72rem', padding: '0.25rem 0.55rem', textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: '3px' }}
                            >
                              <Download size={11} /> Download
                            </a>
                          </div>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* Lightbox / Full Media Preview Modal */}
      {previewMedia && !expiredDocuments.has(previewMedia.filename) && (
        <div className="media-vault-preview" style={{
          position: 'fixed',
          inset: 0,
          background: 'rgba(15, 23, 42, 0.85)',
          backdropFilter: 'blur(6px)',
          zIndex: 9999,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          animation: 'fadeIn 0.2s ease-out'
        }}>
          <div style={{
            background: '#fff',
            borderRadius: 'var(--radius-lg)',
            width: '100%',
            maxWidth: isPdfFile(previewMedia) ? '900px' : '750px',
            maxHeight: '90vh',
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
            boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.4)'
          }}>
            {/* Modal Header */}
            <div className="media-vault-preview-header" style={{
              padding: '0.85rem 1.25rem',
              borderBottom: '1px solid var(--border-light)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              background: 'var(--bg-app)'
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', overflow: 'hidden' }}>
                <span style={{ display: 'flex', alignItems: 'center' }}>
                  {isImageFile(previewMedia) ? (
                    <ImageIcon size={20} color="var(--dmh-teal)" />
                  ) : isPdfFile(previewMedia) ? (
                    <FileText size={20} color="#E53E3E" />
                  ) : (
                    <Paperclip size={20} color="var(--dmh-teal)" />
                  )}
                </span>
                <div style={{ overflow: 'hidden' }}>
                  <div style={{ fontWeight: 700, fontSize: '0.88rem', color: 'var(--dmh-charcoal)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '450px' }}>
                    {previewMedia.filename}
                  </div>
                  <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                    Patient: {previewMedia.name} • {previewMedia.phone}
                  </div>
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexShrink: 0 }}>
                <a
                  href={getDownloadUrl(previewMedia.filename)}
                  download={previewMedia.filename}
                  className="btn btn-sm btn-primary"
                  style={{ fontSize: '0.75rem', padding: '0.35rem 0.75rem', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                >
                  <Download size={13} /> Download Original
                </a>
                <button
                  onClick={() => setPreviewMedia(null)}
                  style={{
                    background: 'none',
                    border: 'none',
                    cursor: 'pointer',
                    color: 'var(--text-muted)',
                    padding: '0.2rem 0.5rem',
                    borderRadius: 4,
                    display: 'flex',
                    alignItems: 'center'
                  }}
                >
                  <X size={18} />
                </button>
              </div>
            </div>

            {/* Modal Body */}
            <div style={{
              padding: isPdfFile(previewMedia) ? 0 : '1rem',
              flex: 1,
              overflow: 'auto',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              background: '#0f172a'
            }}>
              {isImageFile(previewMedia) ? (
                <img
                  src={getMediaUrl(previewMedia.filename)}
                  alt={previewMedia.filename}
                  style={{
                    maxWidth: '100%',
                    maxHeight: '72vh',
                    objectFit: 'contain',
                    borderRadius: 'var(--radius-sm)'
                  }}
                />
              ) : isPdfFile(previewMedia) ? (
                <iframe
                  src={getMediaUrl(previewMedia.filename)}
                  title={previewMedia.filename}
                  style={{ width: '100%', height: '72vh', border: 'none' }}
                />
              ) : isAudioFile(previewMedia) ? (
                <div className="media-vault-audio-preview" style={{ textAlign: 'center', color: '#fff', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                  <Mic size={48} color="var(--dmh-teal)" style={{ marginBottom: '1rem' }} />
                  <SeekableAudio key={previewMedia.filename} src={getMediaUrl(previewMedia.filename)} />
                </div>
              ) : isVideoFile(previewMedia) ? (
                <video
                  controls playsInline preload="metadata"
                  src={getMediaUrl(previewMedia.filename)}
                  style={{ maxWidth: '100%', maxHeight: '72vh', background: '#000' }}
                />
              ) : (
                <div style={{ padding: '2rem', textAlign: 'center', color: '#fff', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                  <FileText size={48} color="var(--dmh-teal)" style={{ marginBottom: '1rem' }} />
                  <div>File: {previewMedia.filename}</div>
                  <a
                    href={getDownloadUrl(previewMedia.filename)}
                    download
                    className="btn btn-primary"
                    style={{ marginTop: '1rem', display: 'inline-flex', alignItems: 'center', gap: '6px' }}
                  >
                    <Download size={14} /> Download Attachment
                  </a>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
