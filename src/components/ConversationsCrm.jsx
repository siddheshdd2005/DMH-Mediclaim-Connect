import React, { useState, useRef, useEffect, useMemo } from 'react';
import { conversationPhone, hospitalDate, latestMessageTimes } from '../data/hospitalDates';
import { useDashboard, formatAsianTime, formatAsianDate } from '../context/DashboardContext';
import { useAuth } from '../context/AuthContext';
import { SeekableAudio } from './SeekableAudio';
import { AttachmentPrintLink } from './AttachmentPrintLink';
import { getReplyMediaFormat, maxReplyCaptionLength, replyMediaAccept } from '../../server/whatsappReplyMedia.js';
import {
  Search,
  MessageSquare,
  MousePointerClick,
  CheckCircle2,
  Clock,
  AlertTriangle,
  Smartphone,
  Mail,
  ZoomIn,
  Eye,
  Download,
  Mic,
  Video,
  Paperclip,
  Send,
  Lock,
  FileText,
  Image as ImageIcon,
  X
} from 'lucide-react';

function ChatMediaCard({ media }) {
  const Icon = media.isAudio ? Mic : Video;
  const title = media.displayName || (media.isAudio ? 'Audio' : 'Video');
  return (
    <div className="chat-av-card">
      <div className="chat-av-header">
        <div className="chat-av-file">
          <span className="chat-av-icon" aria-hidden="true"><Icon size={14} /></span>
          <span className="chat-av-name" title={title}>{title}</span>
        </div>
        <a className="chat-av-download" href={media.downloadUrl} download={media.displayName || true}
          aria-label={'Download ' + title}>
          <Download size={13} aria-hidden="true" /> Download
        </a>
      </div>
      {media.isAudio
        ? <SeekableAudio key={media.url} src={media.url} chat />
        : <video className="chat-av-video" src={media.url} controls playsInline preload="metadata" aria-label={title} />}
    </div>
  );
}

export function ConversationsCrm() {
  const {
    conversations, messages, expiredDocuments, selectedPhone, setSelectedPhone,
    sendDoctorReply, resolveConversation
  } = useDashboard();
  const { hasPermission } = useAuth();

  const [replyDraft, setReplyDraft] = useState(null);
  const [sendingReply, setSendingReply] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [date, setDate] = useState('');
  const lastMessages = useMemo(() => latestMessageTimes(messages), [messages]);
  const [selectedMediaPreview, setSelectedMediaPreview] = useState(null);
  const chatEndRef = useRef(null);
  const fileInputRef = useRef(null);

  const getMediaInfo = (msg) => {
    const filename = msg.mediaFilename || '';
    const type = msg.mediaType || 'text';
    const url = msg.mediaUrl || (filename ? `/api/media/view/${encodeURIComponent(filename)}` : '');
    const downloadUrl = `/api/media/download/${encodeURIComponent(filename || 'attachment')}`;
    const displayName = filename.replace(/^(?:(?:outbound_|reply_)?[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}_)+/i, '');
    const isImage = type === 'image' || /\.(jpe?g|png|webp|gif|bmp)$/i.test(filename);
    const isPdf = /\.pdf$/i.test(filename);
    const isAudio = type === 'audio' || /\.(ogg|mp3|wav|m4a|aac|amr)$/i.test(filename);
    const isVideo = type === 'video' || /\.(mp4|mov|webm|mkv|3gp)$/i.test(filename);
    const isDoc = !isImage && !isAudio && !isVideo;
    return { filename, displayName, type, url, downloadUrl, isImage, isPdf, isAudio, isVideo, isDoc };
  };

  const selected = conversations.find(c => conversationPhone(c.phone) === conversationPhone(selectedPhone));
  const draft = replyDraft?.phone === selected?.phone ? replyDraft : null;
  const replyText = draft?.text || '';
  const replyFile = draft?.file;
  const mediaFormat = replyFile ? getReplyMediaFormat(replyFile.name) : null;
  const isAudioReply = mediaFormat?.mediaType === 'audio';
  const captionTooLong = Boolean(replyFile && !isAudioReply && replyText.trim().length > maxReplyCaptionLength);
  const canSendReply = !sendingReply && !captionTooLong && (!!replyFile || !!replyText.trim());

  const updateReplyDraft = (changes) => setReplyDraft(current => ({
    ...(current?.phone === selected.phone ? current : { phone: selected.phone }),
    ...changes
  }));

  const handleReplyFile = (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    const format = getReplyMediaFormat(file.name);
    if (!format) {
      updateReplyDraft({ error: 'Choose a JPG, PNG, PDF, DOCX, MP3, M4A, AAC, AMR, OGG (Opus), MP4, or 3GP.' });
    } else if (!file.size || file.size > format.maxBytes) {
      const megabytes = format.mediaType === 'image' ? 5 : format.mediaType === 'document' ? 10 : 16;
      updateReplyDraft({ error: 'Choose a non-empty file up to ' + megabytes + ' MB.' });
    } else {
      updateReplyDraft({ file, error: '' });
    }
  };

  // Filter conversations
  const filtered = conversations.filter(c => {
    const matchSearch = !searchTerm || c.name.toLowerCase().includes(searchTerm.toLowerCase()) || c.phone.includes(searchTerm);
    const matchStatus = statusFilter === 'all' ||
      (statusFilter === 'pending' && c.status.includes('Pending')) ||
      (statusFilter === 'overdue' && c.status.includes('Overdue')) ||
      (statusFilter === 'active' && c.status.includes('Active')) ||
      (statusFilter === 'resolved' && c.status.includes('Resolved'));
    const matchDate = !date || hospitalDate(lastMessages.get(conversationPhone(c.phone))) === date;
    return matchSearch && matchStatus && matchDate;
  }).sort((a, b) => new Date(b.lastUpdated || b.lastInbound) - new Date(a.lastUpdated || a.lastInbound));

  // Get thread messages for selected conversation
  const threadMessages = messages
    .filter(m => conversationPhone(m.phone) === conversationPhone(selectedPhone))
    .sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [threadMessages.length, selectedPhone]);

  const handleSendReply = async () => {
    if (!canSendReply || !selected) return;
    setSendingReply(true);
    try {
      const saved = await sendDoctorReply(selected.phone, isAudioReply ? '' : replyText.trim(), replyFile);
      if (saved) {
        setReplyDraft(current => current === draft
          ? { phone: selected.phone, text: isAudioReply ? replyText : '' }
          : current);
      }
    } finally {
      setSendingReply(false);
    }
  };

  const handleResolve = () => {
    if (selected) resolveConversation(selected.phone);
  };

  const getAvatarColor = (status) => {
    if (status?.includes('Overdue')) return 'red';
    if (status?.includes('Pending')) return 'amber';
    if (status?.includes('Active')) return 'teal';
    return 'slate';
  };

  const renderStatusBadge = (status, fontSize = '0.65rem') => {
    const clean = (status || '').replace(/[^\w\s]/g, '').trim();
    if (status?.includes('Overdue')) {
      return (
        <span className="status-badge overdue" style={{ fontSize, display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
          <AlertTriangle size={11} /> {clean || 'Overdue'}
        </span>
      );
    }
    if (status?.includes('Pending')) {
      return (
        <span className="status-badge pending" style={{ fontSize, display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
          <Clock size={11} /> {clean || 'Pending'}
        </span>
      );
    }
    if (status?.includes('Resolved')) {
      return (
        <span className="status-badge resolved" style={{ fontSize, display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
          <CheckCircle2 size={11} /> {clean || 'Resolved'}
        </span>
      );
    }
    return (
      <span className="status-badge active" style={{ fontSize, display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
        <CheckCircle2 size={11} /> {clean || 'Active'}
      </span>
    );
  };

  return (
    <div>
      <div className="section-header">
        <h2>Conversations</h2>
        <div className="accent-bar"></div>
      </div>

      <div className="conversations-layout">
        {/* Left Panel: Conversation List */}
        <div className="dmh-card conversation-list-panel">
          {/* Search & Filters */}
          <div style={{ padding: '0.85rem', borderBottom: '1px solid var(--border-light)' }}>
            <div className="search-box" style={{ marginBottom: '0.6rem' }}>
              <span className="search-icon"><Search size={14} /></span>
              <input
                type="text"
                placeholder="Search patients..."
                value={searchTerm}
                onChange={e => setSearchTerm(e.target.value)}
              />
            </div>
            <div className="tab-pills conversation-filters" role="group" aria-label="Filter conversations by status">
              {[
                { id: 'all', label: 'All' },
                { id: 'pending', label: 'Pending' },
                { id: 'overdue', label: 'Overdue' },
                { id: 'active', label: 'Active' },
                { id: 'resolved', label: 'Resolved' }
              ].map(f => (
                <button
                  key={f.id}
                  type="button"
                  className={`tab-pill ${statusFilter === f.id ? 'active' : ''}`}
                  aria-pressed={statusFilter === f.id}
                  onClick={() => setStatusFilter(f.id)}
                >
                  {f.label}
                </button>
              ))}
            </div>
            <div className="date-filter">
              <input type="date" className="form-input" aria-label="Most recent message date"
                value={date} onChange={event => setDate(event.target.value)} />
              <button type="button" className={`btn btn-sm ${date ? 'btn-secondary' : 'btn-primary'}`}
                aria-pressed={!date} onClick={() => setDate('')}>All Dates</button>
            </div>
          </div>

          {/* Conversation List */}
          <div className="conv-list" style={{ flex: 1, overflowY: 'auto' }}>
            {filtered.length === 0 ? (
              <div className="empty-state">
                <div className="empty-icon" style={{ display: 'flex', justifyContent: 'center' }}>
                  <MessageSquare size={36} color="var(--text-muted)" />
                </div>
                <h3>No Conversations</h3>
                <p>No patient conversations match your filters.</p>
              </div>
            ) : (
              filtered.map(conv => (
                <div
                  key={conv.phone}
                  className={`conv-item ${selectedPhone === conv.phone ? 'selected' : ''}`}
                  onClick={() => setSelectedPhone(conv.phone)}
                >
                  <div className={`conv-avatar ${getAvatarColor(conv.status)}`}>
                    {conv.name.split(' ').map(w => w[0]).join('').slice(0, 2)}
                  </div>
                  <div className="conv-body">
                    <div className="conv-name">{conv.name}</div>
                    <div className="conv-preview">
                      {conv.phone} • {conv.totalMessages} msgs
                    </div>
                  </div>
                  <div className="conv-meta">
                    {renderStatusBadge(conv.status, '0.62rem')}
                    {conv.unreadCount > 0 && (
                      <span className="unread-badge">{conv.unreadCount}</span>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Chat Thread */}
        <div className="dmh-card conversation-thread">
          {!selected ? (
            <div className="empty-state" style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
              <div className="empty-icon" style={{ display: 'flex', justifyContent: 'center' }}>
                <MousePointerClick size={40} color="var(--dmh-teal)" />
              </div>
              <h3>Select a Conversation</h3>
              <p>Choose a patient thread from the list to view their WhatsApp communication history.</p>
            </div>
          ) : (
            <>
              {/* Chat Header */}
              <div className="dmh-card-header" style={{ gap: '0.75rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flex: 1 }}>
                  <div className={`conv-avatar ${getAvatarColor(selected.status)}`} style={{ width: 38, height: 38, fontSize: '0.8rem' }}>
                    {selected.name.split(' ').map(w => w[0]).join('').slice(0, 2)}
                  </div>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: '0.9rem', color: 'var(--dmh-charcoal)' }}>{selected.name}</div>
                    <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                      {selected.phone} • {selected.totalMessages} messages • Assigned: {selected.assignedTo}
                    </div>
                  </div>
                </div>
                {renderStatusBadge(selected.status, '0.72rem')}
                {hasPermission('resolve') && !selected.status?.includes('Resolved') && (
                  <button className="btn btn-primary btn-sm" onClick={handleResolve} style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                    <CheckCircle2 size={13} /> Resolve
                  </button>
                )}
              </div>

              {/* Chat Messages */}
              <div style={{ flex: 1, overflowY: 'auto', padding: '1rem', display: 'flex', flexDirection: 'column', gap: '0.6rem', background: 'var(--bg-app)' }}>
                {threadMessages.length === 0 ? (
                  <div className="empty-state">
                    <div className="empty-icon" style={{ display: 'flex', justifyContent: 'center' }}>
                      <MessageSquare size={36} color="var(--text-muted)" />
                    </div>
                    <h3>No Messages</h3>
                    <p>No messages in this conversation thread yet.</p>
                  </div>
                ) : (
                  threadMessages.map(msg => (
                    <div
                      key={msg.id}
                      className={`chat-bubble ${msg.direction.includes('Inbound') ? 'inbound' : 'outbound'}`}
                    >
                      <div className="bubble-sender">
                        {msg.direction.includes('Inbound') ? (
                          <><Smartphone size={12} aria-hidden="true" /> {msg.name || selected.name}</>
                        ) : (
                          <><Mail size={12} aria-hidden="true" /> {msg.handledBy || msg.name || 'Hospital Staff'}</>
                        )}
                      </div>
                      {msg.messageText && <div className="bubble-text">{msg.messageText}</div>}
                      {(msg.mediaType !== 'text' || !!msg.mediaFilename) && (
                        (() => {
                          const media = getMediaInfo(msg);
                          if (!media.filename && !media.url) return null;
                          if (expiredDocuments.has(media.filename)) {
                            return <div className="expired-attachment"><FileText size={14} aria-hidden="true" />
                              <span>{media.displayName} · Attachment expired</span></div>;
                          }

                          if (media.isImage) {
                            return (
                              <div style={{ marginTop: '0.55rem', borderRadius: 'var(--radius-md)', overflow: 'hidden', border: '1px solid rgba(0,0,0,0.12)', background: 'var(--bg-app)', maxWidth: '320px', boxShadow: '0 2px 6px rgba(0,0,0,0.08)' }}>
                                <div style={{ position: 'relative', cursor: 'pointer', overflow: 'hidden', maxHeight: '240px', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#0f172a' }}
                                     onClick={() => setSelectedMediaPreview({ url: media.url, filename: media.filename, type: 'image', patient: msg.name })}>
                                  <img
                                    src={media.url}
                                    alt={media.filename}
                                    style={{ width: '100%', height: 'auto', maxHeight: '240px', objectFit: 'contain', display: 'block', transition: 'transform 0.2s ease' }}
                                    onMouseOver={e => e.currentTarget.style.transform = 'scale(1.02)'}
                                    onMouseOut={e => e.currentTarget.style.transform = 'scale(1)'}
                                    onError={(e) => {
                                      e.currentTarget.onerror = null;
                                      e.currentTarget.src = `/api/media/view/${encodeURIComponent(media.filename)}`;
                                    }}
                                  />
                                  <div style={{ position: 'absolute', inset: 0, background: 'linear-gradient(transparent 60%, rgba(0,0,0,0.7))', pointerEvents: 'none' }} />
                                  <div style={{ position: 'absolute', bottom: '6px', left: '8px', color: '#fff', fontSize: '0.68rem', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '0.3rem' }}>
                                    <ZoomIn size={12} />
                                    <span>Click to View High-Res</span>
                                  </div>
                                </div>
                                <div style={{ padding: '0.45rem 0.65rem', display: 'flex', alignItems: 'center', justifyContent: 'space-between', background: 'rgba(0,0,0,0.03)', borderTop: '1px solid rgba(0,0,0,0.06)' }}>
                                  <span style={{ fontSize: '0.72rem', fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '190px' }} title={media.filename}>
                                    {media.filename}
                                  </span>
                                  <div style={{ display: 'flex', gap: '0.4rem', alignItems: 'center' }}>
                                    <AttachmentPrintLink filename={media.filename} direction={msg.direction} />
                                    <button
                                      type="button"
                                      className="btn btn-sm"
                                      onClick={() => setSelectedMediaPreview({ url: media.url, filename: media.filename, type: 'image', patient: msg.name })}
                                      style={{ padding: '0.2rem 0.45rem', fontSize: '0.68rem', background: '#0d9488', color: '#fff', borderColor: '#0d9488', display: 'inline-flex', alignItems: 'center', gap: '3px' }}
                                    >
                                      <Eye size={11} /> View
                                    </button>
                                    <a
                                      href={media.downloadUrl}
                                      download={media.filename}
                                      className="btn btn-sm btn-secondary"
                                      style={{ padding: '0.2rem 0.45rem', fontSize: '0.68rem', textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: '3px' }}
                                    >
                                      <Download size={11} /> Save
                                    </a>
                                  </div>
                                </div>
                              </div>
                            );
                          }

                          if (media.isPdf) {
                            return (
                              <div style={{ marginTop: '0.55rem', padding: '0.6rem 0.8rem', background: '#FFF5F5', border: '1.5px solid #FED7D7', borderRadius: 'var(--radius-md)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.6rem', maxWidth: '340px' }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', overflow: 'hidden' }}>
                                  <div style={{ background: '#E53E3E', color: '#fff', borderRadius: '4px', padding: '0.25rem 0.45rem', fontWeight: 800, fontSize: '0.65rem', flexShrink: 0 }}>
                                    PDF
                                  </div>
                                  <div style={{ overflow: 'hidden' }}>
                                    <div style={{ fontSize: '0.76rem', fontWeight: 700, color: '#2D3748', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={media.filename}>
                                      {media.filename}
                                    </div>
                                    <div style={{ fontSize: '0.68rem', color: '#718096' }}>Medical Clinical Document</div>
                                  </div>
                                </div>
                                <div style={{ display: 'flex', gap: '0.35rem', flexShrink: 0 }}>
                                  <AttachmentPrintLink filename={media.filename} direction={msg.direction} />
                                  <button
                                    type="button"
                                    className="btn btn-sm"
                                    onClick={() => setSelectedMediaPreview({ url: media.url, filename: media.filename, type: 'pdf', patient: msg.name })}
                                    style={{ padding: '0.25rem 0.5rem', fontSize: '0.7rem', background: '#0d9488', color: '#fff', borderColor: '#0d9488', display: 'inline-flex', alignItems: 'center', gap: '3px' }}
                                  >
                                    <Eye size={11} /> Open
                                  </button>
                                  <a
                                    href={media.downloadUrl}
                                    download={media.filename}
                                    className="btn btn-sm btn-secondary"
                                    style={{ padding: '0.25rem 0.5rem', fontSize: '0.7rem', textDecoration: 'none', display: 'inline-flex', alignItems: 'center' }}
                                  >
                                    <Download size={11} />
                                  </a>
                                </div>
                              </div>
                            );
                          }

                          if (media.isAudio || media.isVideo) return <ChatMediaCard media={media} />;

                          return (
                            <div style={{ marginTop: '0.55rem', padding: '0.5rem 0.7rem', background: 'rgba(0,0,0,0.04)', borderRadius: 'var(--radius-md)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.6rem', maxWidth: '320px', border: '1px solid rgba(0,0,0,0.08)' }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', overflow: 'hidden' }}>
                                <Paperclip size={14} color="var(--dmh-teal)" />
                                <span style={{ fontSize: '0.75rem', fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{media.filename}</span>
                              </div>
                              <div className="attachment-actions">
                                <AttachmentPrintLink filename={media.filename} direction={msg.direction} />
                                <a href={media.downloadUrl} download={media.filename} className="btn btn-sm btn-secondary">
                                  <Download size={11} /> Download
                                </a>
                              </div>
                            </div>
                          );
                        })()
                      )}
                      <span className="bubble-time">
                        {msg.deliveryStatus === 'simulated' && 'Preview only • '}
                        {formatAsianTime(msg.timestamp || msg.time)} • {formatAsianDate(msg.timestamp || msg.date)}
                      </span>
                    </div>
                  ))
                )}
                <div ref={chatEndRef} />
              </div>

              {/* Reply Input */}
              {hasPermission('reply') && (
                <div style={{ padding: '0.85rem', borderTop: '1px solid var(--border-light)' }}>
                  {replyFile && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.5rem', fontSize: '0.8rem' }}>
                      <Paperclip size={14} />
                      <span style={{ overflowWrap: 'anywhere' }}>{replyFile.name}</span>
                      <button
                        type="button"
                        className="btn btn-sm btn-secondary"
                        aria-label="Remove attachment"
                        disabled={sendingReply}
                        onClick={() => updateReplyDraft({ file: null, error: '' })}
                      >
                        <X size={14} />
                      </button>
                    </div>
                  )}
                  {(draft?.error || captionTooLong) && (
                    <p role="alert" style={{ marginBottom: '0.5rem', fontSize: '0.8rem' }}>
                      {draft?.error || 'Captions must be 1,024 characters or fewer.'}
                    </p>
                  )}
                  <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'flex-end' }}>
                    <input ref={fileInputRef} type="file" accept={replyMediaAccept} onChange={handleReplyFile} hidden />
                    <button
                      type="button"
                      className="btn btn-secondary"
                      aria-label="Attach photo, PDF, DOCX, audio, or video"
                      title="Attach photo, PDF, DOCX, audio, or video"
                      disabled={sendingReply}
                      onClick={() => fileInputRef.current?.click()}
                      style={{ height: '42px' }}
                    >
                      <Paperclip size={16} />
                    </button>
                    <textarea
                      value={replyText}
                      onChange={e => updateReplyDraft({ text: e.target.value })}
                      disabled={sendingReply || isAudioReply}
                      aria-label={replyFile && !isAudioReply ? 'Attachment caption' : 'Reply text'}
                      placeholder={replyFile && !isAudioReply ? 'Add a caption (optional)…' : `Reply to ${selected.name}…`}
                      style={{
                        flex: 1,
                        minWidth: 0,
                        padding: '0.7rem 1rem',
                        border: '1.5px solid var(--border-light)',
                        borderRadius: 'var(--radius-md)',
                        fontSize: '0.85rem',
                        fontFamily: 'inherit',
                        resize: 'none',
                        minHeight: '42px',
                        maxHeight: '100px',
                        outline: 'none',
                        background: 'var(--bg-input)',
                        color: 'var(--text-primary)',
                        transition: 'var(--transition-base)'
                      }}
                      onFocus={e => {
                        e.target.style.borderColor = 'var(--dmh-teal)';
                        e.target.style.boxShadow = '0 0 0 3px rgba(20,160,133,0.1)';
                      }}
                      onBlur={e => {
                        e.target.style.borderColor = 'var(--border-light)';
                        e.target.style.boxShadow = 'none';
                      }}
                      onKeyDown={e => {
                        if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                          e.preventDefault();
                          handleSendReply();
                        }
                      }}
                    />
                    <button
                      className="btn btn-primary"
                      onClick={handleSendReply}
                      disabled={!canSendReply}
                      style={{ height: '42px', display: 'inline-flex', alignItems: 'center', gap: '6px' }}
                    >
                      <Send size={14} /> {sendingReply ? 'Sending…' : 'Send'}
                    </button>
                  </div>
                  {isAudioReply && (
                    <p style={{ marginTop: '0.45rem', fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                      Audio is sent on its own. Any text stays in your draft.
                    </p>
                  )}
                </div>
              )}

              {!hasPermission('reply') && (
                <div style={{ padding: '0.75rem', borderTop: '1px solid var(--border-light)', textAlign: 'center', fontSize: '0.78rem', color: 'var(--text-muted)', background: 'var(--bg-app)', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}>
                  <Lock size={13} /> Read-only access. Contact Administrator for reply permissions.
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* Lightbox / High-Res Media Preview Modal */}
      {selectedMediaPreview && !expiredDocuments.has(selectedMediaPreview.filename) && (
        <div style={{
          position: 'fixed',
          inset: 0,
          background: 'rgba(15, 23, 42, 0.85)',
          backdropFilter: 'blur(6px)',
          zIndex: 9999,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '1.5rem',
          animation: 'fadeIn 0.2s ease-out'
        }}>
          <div style={{
            background: '#fff',
            borderRadius: 'var(--radius-lg)',
            width: '100%',
            maxWidth: selectedMediaPreview.type === 'pdf' ? '900px' : '750px',
            maxHeight: '90vh',
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
            boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.4)'
          }}>
            {/* Modal Header */}
            <div style={{
              padding: '0.85rem 1.25rem',
              borderBottom: '1px solid var(--border-light)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              background: 'var(--bg-app)'
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', overflow: 'hidden' }}>
                <span style={{ display: 'flex', alignItems: 'center' }}>
                  {selectedMediaPreview.type === 'image' ? (
                    <ImageIcon size={20} color="var(--dmh-teal)" />
                  ) : selectedMediaPreview.type === 'pdf' ? (
                    <FileText size={20} color="#E53E3E" />
                  ) : (
                    <Paperclip size={20} color="var(--dmh-teal)" />
                  )}
                </span>
                <div style={{ overflow: 'hidden' }}>
                  <div style={{ fontWeight: 700, fontSize: '0.88rem', color: 'var(--dmh-charcoal)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '450px' }}>
                    {selectedMediaPreview.filename}
                  </div>
                  {selectedMediaPreview.patient && (
                    <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                      Patient: {selectedMediaPreview.patient}
                    </div>
                  )}
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexShrink: 0 }}>
                <a
                  href={`/api/media/download/${encodeURIComponent(selectedMediaPreview.filename)}`}
                  download={selectedMediaPreview.filename}
                  className="btn btn-sm btn-primary"
                  style={{ fontSize: '0.75rem', padding: '0.35rem 0.75rem', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                >
                  <Download size={13} /> Download
                </a>
                <button
                  onClick={() => setSelectedMediaPreview(null)}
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
              padding: selectedMediaPreview.type === 'pdf' ? 0 : '1rem',
              flex: 1,
              overflow: 'auto',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              background: '#0f172a'
            }}>
              {selectedMediaPreview.type === 'image' ? (
                <img
                  src={selectedMediaPreview.url}
                  alt={selectedMediaPreview.filename}
                  style={{
                    maxWidth: '100%',
                    maxHeight: '72vh',
                    objectFit: 'contain',
                    borderRadius: 'var(--radius-sm)'
                  }}
                />
              ) : selectedMediaPreview.type === 'pdf' ? (
                <iframe
                  src={selectedMediaPreview.url}
                  title={selectedMediaPreview.filename}
                  style={{ width: '100%', height: '72vh', border: 'none' }}
                />
              ) : (
                <div style={{ padding: '2rem', textAlign: 'center', color: '#fff', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                  <FileText size={48} color="var(--dmh-teal)" style={{ marginBottom: '1rem' }} />
                  <div>File: {selectedMediaPreview.filename}</div>
                  <a
                    href={`/api/media/download/${encodeURIComponent(selectedMediaPreview.filename)}`}
                    download
                    className="btn btn-primary"
                    style={{ marginTop: '1rem', display: 'inline-flex', alignItems: 'center', gap: '6px' }}
                  >
                    <Download size={14} /> Download File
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
