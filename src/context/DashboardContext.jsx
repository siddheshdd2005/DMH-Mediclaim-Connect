import React, { createContext, useContext, useState, useEffect, useRef } from 'react';
import { INITIAL_CONFIG } from '../data/mockData';
import { useAuth } from './AuthContext';

// ─── ASIAN / INDIAN STANDARD TIME FORMATTERS (Asia/Kolkata) ───────────────────

export function formatAsianTime(input) {
  if (!input) return '';
  if (typeof input === 'string' && /(?:am|pm)/i.test(input)) {
    return input.toUpperCase();
  }
  const d = new Date(input);
  if (!isNaN(d.getTime())) {
    return d.toLocaleTimeString('en-IN', {
      timeZone: 'Asia/Kolkata',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true
    }).toUpperCase();
  }
  if (typeof input === 'string' && input.includes(':')) {
    const parts = input.split(':');
    const dummy = new Date();
    dummy.setHours(parseInt(parts[0], 10), parseInt(parts[1], 10), parseInt(parts[2] || 0, 10));
    return dummy.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true }).toUpperCase();
  }
  return input;
}

export function formatAsianDate(input) {
  if (!input) return '';
  const d = new Date(input);
  if (!isNaN(d.getTime())) {
    return d.toLocaleDateString('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric'
    });
  }
  if (typeof input === 'string' && input.includes('-')) {
    const parts = input.split('-');
    if (parts.length === 3) return `${parts[2]}/${parts[1]}/${parts[0]}`;
  }
  return input;
}

export function formatAsianDateTime(input) {
  if (!input) return '';
  return `${formatAsianTime(input)} • ${formatAsianDate(input)}`;
}

const DashboardContext = createContext();

export function DashboardProvider({ children }) {
  const { token, authHeaders, currentUser, isAdmin } = useAuth();
  const replyOperations = useRef(new Map());
  const [activeTab, setActiveTab] = useState(() => currentUser?.role === 'staff' ? 'crm' : 'cockpit');
  const caseUpdates = useRef(new Map());
  const [theme, setTheme] = useState('light');
  const [isAudioMuted, setIsAudioMuted] = useState(false);
  const [isConnectedToApi, setIsConnectedToApi] = useState(false);
  const [isLocalPreview, setIsLocalPreview] = useState(false);
  
  const [config, setConfig] = useState(INITIAL_CONFIG);
  const [conversations, setConversations] = useState(() => {
    try {
      const saved = localStorage.getItem('dmh_conversations');
      return saved ? JSON.parse(saved) : [];
    } catch (e) { return []; }
  });
  const [messages, setMessages] = useState(() => {
    try {
      const saved = localStorage.getItem('dmh_messages');
      return saved ? JSON.parse(saved) : [];
    } catch (e) { return []; }
  });
  const [resolutions, setResolutions] = useState([]);
  const [mediaItems, setMediaItems] = useState(() => {
    try {
      const saved = localStorage.getItem('dmh_media');
      return saved ? JSON.parse(saved) : [];
    } catch (e) { return []; }
  });
  const [expiredDocuments, setExpiredDocuments] = useState(() => new Set());
  const [selectedPhone, setSelectedPhone] = useState(() => {
    try {
      return localStorage.getItem('dmh_selected_phone') || null;
    } catch (e) { return null; }
  });
  
  // Real-time notifications / toasts
  const [toasts, setToasts] = useState([]);

  const addToast = (title, message, type = 'info') => {
    const id = Date.now() + Math.random();
    setToasts(prev => [{ id, title, message, type, time: formatAsianTime(new Date()) }, ...prev.slice(0, 4)]);
    setTimeout(() => {
      setToasts(prev => prev.filter(t => t.id !== id));
    }, 5000);
  };

  // Sound generator using Web Audio API
  const playAlertSound = (type = 'incoming') => {
    if (isAudioMuted) return;
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain);
      gain.connect(ctx.destination);
      
      if (type === 'overdue') {
        // Urgent double beep
        osc.frequency.setValueAtTime(880, ctx.currentTime);
        osc.frequency.setValueAtTime(440, ctx.currentTime + 0.15);
        gain.gain.setValueAtTime(0.2, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.4);
        osc.start();
        osc.stop(ctx.currentTime + 0.4);
      } else {
        // Pleasant chime for incoming WhatsApp message
        osc.frequency.setValueAtTime(587.33, ctx.currentTime); // D5
        osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.2); // A5
        gain.gain.setValueAtTime(0.15, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.35);
        osc.start();
        osc.stop(ctx.currentTime + 0.35);
      }
    } catch (e) {
      console.warn('Audio play restricted by browser autoplay policy:', e);
    }
  };

  // ─── 1. FAST BOOTSTRAP INITIAL DATA LOADING ────────────────────────────────
  const loadBackendData = async (signal) => {
    try {
      const headers = authHeaders();
      // Fast single-roundtrip bootstrap
      const bootRes = await fetch('/api/bootstrap', { headers, signal }).catch(() => null);
      if (bootRes && bootRes.ok) {
        const data = await bootRes.json();
        if (signal?.aborted) return;
        setIsLocalPreview(data.liveMessaging === false);
        if (Array.isArray(data.conversations)) {
          setConversations(data.conversations);
          setSelectedPhone(prev => prev || (data.conversations.length > 0 ? data.conversations[0].phone : null));
        }
        if (Array.isArray(data.messages)) setMessages(data.messages);
        if (Array.isArray(data.resolutions)) setResolutions(data.resolutions);
        if (Array.isArray(data.media)) setMediaItems(data.media);
        if (Array.isArray(data.expiredDocuments)) {
          setExpiredDocuments(previous => new Set([...previous, ...data.expiredDocuments]));
        }
        if (data.config && data.config.slaResponseMinutes) setConfig(data.config);
        setIsConnectedToApi(true);
        return;
      }
    } catch (err) {
      console.warn('Could not connect to backend API, using local store:', err);
      setIsConnectedToApi(false);
    }
  };

  useEffect(() => {
    replyOperations.current.clear();
    if (token) {
      loadBackendData();
    }
  }, [token]);

  const addResolution = resolution => {
    setResolutions(previous => [resolution, ...previous.filter(item => item.id !== resolution.id)]);
  };

  // Save state to localStorage for instantaneous offline/first-paint loading
  useEffect(() => {
    try {
      if (conversations.length > 0) localStorage.setItem('dmh_conversations', JSON.stringify(conversations));
    } catch (e) {}
  }, [conversations]);

  useEffect(() => {
    try {
      if (messages.length > 0) localStorage.setItem('dmh_messages', JSON.stringify(messages));
    } catch (e) {}
  }, [messages]);

  useEffect(() => {
    try {
      if (mediaItems.length > 0) localStorage.setItem('dmh_media', JSON.stringify(mediaItems));
    } catch (e) {}
  }, [mediaItems]);

  useEffect(() => {
    try {
      if (selectedPhone) localStorage.setItem('dmh_selected_phone', selectedPhone);
    } catch (e) {}
  }, [selectedPhone]);

  // ─── 2. REAL-TIME SERVER-SENT EVENTS (SSE) LISTENER ──────────────────────────
  useEffect(() => {
    if (!token) return;
    let eventSource = null;
    let reconnect = false;
    let pendingEvents = null;
    let overflow = false;
    const controller = new AbortController();

    try {
      eventSource = new EventSource(`/api/events?token=${encodeURIComponent(token)}`);
      const listen = (type, handle) => eventSource.addEventListener(type, event => {
        if (!pendingEvents) return handle(event);
        if (pendingEvents.length < 256) pendingEvents.push(() => handle(event));
        else overflow = true;
      });
      const catchUp = async () => {
        if (pendingEvents) return;
        pendingEvents = [];
        await loadBackendData(controller.signal);
        const events = pendingEvents;
        pendingEvents = null;
        if (controller.signal.aborted) return;
        for (const event of events) event();
        if (overflow) {
          overflow = false;
          setTimeout(() => { if (!controller.signal.aborted) void catchUp(); }, 1000);
        }
      };

      eventSource.onopen = () => {
        setIsConnectedToApi(true);
        if (reconnect) void catchUp();
        reconnect = true;
      };

      eventSource.addEventListener('connected', () => {
        setIsConnectedToApi(true);
      });

      if (!isAdmin) {
        listen('config_updated', event => {
          const { slaResponseMinutes } = JSON.parse(event.data);
          setConfig(prev => ({ ...prev, slaResponseMinutes }));
        });
      }

      // Handle real-time inbound WhatsApp message
      listen('inbound_message', (e) => {
        try {
          const data = JSON.parse(e.data);
          const { phone, message, conversation, media } = data;

          playAlertSound('incoming');
          addToast(
            'WhatsApp Patient Message',
            `${conversation?.name || phone}: ${message?.messageText ? message.messageText.substring(0, 50) : (media?.filename || 'Attachment')}`,
            'info'
          );

          if (message) {
            setMessages(prev => [message, ...prev.filter(m => m.id !== message.id)]);
          }

          if (media) {
            setMediaItems(prev => [media, ...prev.filter(m => m.id !== media.id)]);
          }

          if (conversation) {
            setConversations(prev => {
              const exists = prev.some(c => c.phone === phone);
              if (exists) {
                return prev.map(c => c.phone === phone ? { ...c, ...conversation } : c);
              }
              return [conversation, ...prev];
            });
          }
        } catch (err) {
          console.error('Error processing inbound_message SSE:', err);
        }
      });

      // Handle real-time outbound Outlook message
      listen('outbound_message', (e) => {
        try {
          const data = JSON.parse(e.data);
          const { phone, message, conversation } = data;

          if (message) {
            setMessages(prev => [message, ...prev.filter(m => m.id !== message.id)]);
          }

          if (conversation) {
            setConversations(prev => {
              const exists = prev.some(c => c.phone === phone);
              if (exists) {
                return prev.map(c => c.phone === phone ? { ...c, ...conversation, status: conversation.status || 'Active', unreadCount: conversation.unreadCount ?? 0 } : c);
              }
              return [{ ...conversation, status: conversation.status || 'Active', unreadCount: conversation.unreadCount ?? 0 }, ...prev];
            });
          }

          if (message?.deliveryStatus === 'simulated') {
            addToast('Simulated reply', 'Saved in the local preview.', 'info');
          } else {
            addToast('Reply sent', `WhatsApp reply sent to ${conversation?.name || phone}.`, 'success');
          }
        } catch (err) {
          console.error('Error processing outbound_message SSE:', err);
        }
      });

      // Handle conversation create / update
      listen('conversation_created', (e) => {
        try {
          const conv = JSON.parse(e.data);
          setConversations(prev => [conv, ...prev.filter(c => c.phone !== conv.phone)]);
        } catch (err) {}
      });

      listen('conversation_updated', (e) => {
        try {
          const conv = JSON.parse(e.data);
          setConversations(prev => prev.map(c => c.phone === conv.phone ? { ...c, ...conv } : c));
        } catch (err) {}
      });

      listen('conversation_resolved', event => addResolution(JSON.parse(event.data)));
      listen('data_cleared', () => setResolutions([]));

      // Handle media arrival
      listen('media_inbound', (e) => {
        try {
          const item = JSON.parse(e.data);
          setMediaItems(prev => [item, ...prev.filter(m => m.id !== item.id)]);
        } catch (err) {}
      });

      listen('media_outbound', (e) => {
        try {
          const item = JSON.parse(e.data);
          setMediaItems(prev => [item, ...prev.filter(m => m.id !== item.id)]);
        } catch (err) {}
      });

      listen('documents_expired', event => {
        const filenames = JSON.parse(event.data);
        setExpiredDocuments(previous => new Set([...previous, ...filenames]));
      });

      eventSource.onerror = () => {
        setIsConnectedToApi(false);
        if (eventSource.readyState === EventSource.CLOSED && !controller.signal.aborted) {
          fetch('/api/auth/me', { headers: { Authorization: 'Bearer ' + token }, signal: controller.signal }).catch(() => {});
        }
      };
    } catch (err) {
      console.warn('SSE connection failed:', err);
    }

    return () => {
      controller.abort();
      if (eventSource) eventSource.close();
    };
  }, [token, isAdmin, isAudioMuted]);

  // Overdue SLA Monitor: Runs every 10 seconds to auto-flag overdue conversations
  useEffect(() => {
    const interval = setInterval(() => {
      setConversations(prev => {
        let changed = false;
        const now = Date.now();
        const updated = prev.map(conv => {
          if (conv.status?.includes('Resolved') || conv.status?.includes('Hold') || conv.status?.includes('Active')) {
            return conv;
          }
          if (conv.lastInbound) {
            const minPending = Math.round((now - new Date(conv.lastInbound).getTime()) / 60000);
            if (minPending > config.slaResponseMinutes && !conv.status?.includes('Overdue')) {
              changed = true;
              return { ...conv, status: 'Overdue', responseTimeMin: minPending };
            }
          }
          return conv;
        });
        if (changed) {
          playAlertSound('overdue');
          addToast('Overdue conversations', `One or more conversations have waited over ${config.slaResponseMinutes} minutes.`, 'danger');
        }
        return updated;
      });
    }, 10000);

    return () => clearInterval(interval);
  }, [config.slaResponseMinutes, isAudioMuted]);

  // Handle Theme Switching
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  // ─── 3. ACTION DISPATCHERS (Calling API & Updating Optimistic State) ──────────

  // Inbound simulation (can send to API or local)
  const simulateInboundMessage = async ({ phone, name, messageText, mediaType = 'text', filename = '' }) => {
    try {
      const res = await fetch('/api/messages/inbound', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phone,
          name,
          messageText,
          mediaType,
          mediaFilename: filename
        })
      });

      if (res.ok) {
        // Handled automatically by SSE event broadcast from backend
        return;
      }
    } catch (e) {
      console.warn('API call failed, falling back to local simulation:', e);
    }

    // Local fallback if API is not responding
    const now = new Date();
    const nowIso = now.toISOString();
    const timeStr = formatAsianTime(now);
    const dateStr = formatAsianDate(now);
    const newMsgId = Date.now();

    const newMsg = {
      id: newMsgId,
      timestamp: nowIso,
      date: dateStr,
      time: timeStr,
      hour: new Date().getHours(),
      dayOfWeek: ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][new Date().getDay()],
      phone,
      name,
      direction: 'Inbound',
      messageText,
      mediaType,
      mediaFilename: filename,
      handledBy: 'bridge',
      responseTimeMin: null,
      outlookMessageId: `AAMk-IN-${newMsgId}`,
      conversationId: `AAQk-SIM-${phone}`,
      deliveryStatus: 'delivered'
    };

    setMessages(prev => [newMsg, ...prev]);

    setConversations(prev => {
      const exists = prev.find(c => c.phone === phone);
      if (exists) {
        return prev.map(c => {
          if (c.phone === phone) {
            return {
              ...c,
              lastInbound: nowIso,
              status: 'Pending',
              unreadCount: (c.unreadCount || 0) + 1,
              totalMessages: (c.totalMessages || 0) + 1,
              lastUpdated: nowIso
            };
          }
          return c;
        });
      } else {
        const newConv = {
          phone,
          name: name || 'New Patient',
          status: 'Pending',
          priority: 'Normal',
          assignedTo: 'Dr. Staff',
          firstContact: nowIso,
          lastInbound: nowIso,
          lastOutbound: '',
          responseTimeMin: 0,
          totalMessages: 1,
          unreadCount: 1,
          mediaCount: filename ? 1 : 0,
          outlookThreadId: `AAQk-SIM-${phone}`,
          outlookMessageId: `AAMk-IN-${newMsgId}`,
          tags: ['Inbound'],
          notes: 'Simulated Patient via Command Center',
          lastUpdated: nowIso
        };
        return [newConv, ...prev];
      }
    });

    playAlertSound('incoming');
    addToast('WhatsApp Inbound', `${name} (+${phone}): "${messageText}"`, 'info');
  };

  const sendDoctorReply = async (phone, replyText, file) => {
    try {
      const headers = authHeaders();
      const operations = replyOperations.current;
      const saved = operations.get(phone);
      const key = saved?.text === replyText && saved.file === file ? saved.key : crypto.randomUUID();
      operations.set(phone, { text: replyText, file, key });
      if (operations.size > 8) operations.delete(operations.keys().next().value);
      headers['Idempotency-Key'] = key;
      let body;
      if (file) {
        body = new FormData();
        body.set('phone', phone);
        body.set('text', replyText);
        body.set('file', file);
      } else {
        headers['Content-Type'] = 'application/json';
        body = JSON.stringify({ phone, text: replyText, handledBy: 'Dr. Staff' });
      }
      const response = await fetch('/api/conversations/reply', {
        method: 'POST',
        headers,
        body
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data?.success || !data.message) {
        if (data?.retryable && operations.get(phone)?.key === key) operations.delete(phone);
        throw new Error(data?.error || (response.status === 413
          ? 'The server rejected the attachment size. Try a smaller file.'
          : 'The reply could not be saved.'));
      }
      if (operations.get(phone)?.key === key) operations.delete(phone);

      setMessages(prev => [data.message, ...prev.filter(message => message.id !== data.message.id)]);
      if (data.conversation) {
        setConversations(prev => prev.map(item => item.phone === phone ? { ...item, ...data.conversation } : item));
      }
      return true;
    } catch (error) {
      addToast('Reply failed', error.message, 'error');
      return false;
    }
  };

  const saveCaseUpdate = (phone, updates) => {
    // Keep consecutive edits to the same case in the order they were made.
    const previous = caseUpdates.current.get(phone) || Promise.resolve();
    const request = previous.then(async () => {
      try {
        const response = await fetch(`/api/conversations/${encodeURIComponent(phone)}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', ...authHeaders() },
          body: JSON.stringify(updates)
        });
        const data = await response.json();
        if (!response.ok || !data.conversation) {
          throw new Error(data.error || 'Try again.');
        }
        setConversations(prev => prev.map(conversation =>
          conversation.phone === phone ? { ...conversation, ...data.conversation } : conversation
        ));
        if (data.resolution) addResolution(data.resolution);
        return true;
      } catch (error) {
        addToast('Case could not be updated', error.message, 'error');
        return false;
      }
    });
    caseUpdates.current.set(phone, request);
    request.then(() => {
      if (caseUpdates.current.get(phone) === request) caseUpdates.current.delete(phone);
    });
    return request;
  };

  const resolveConversation = async (phone) => {
    if (await saveCaseUpdate(phone, { status: 'Resolved', unreadCount: 0 })) {
      addToast('Resolved', `Conversation with ${phone} marked as resolved.`, 'success');
    }
  };

  const updateConversationPriority = (phone, priority) => saveCaseUpdate(phone, { priority });

  const updateConversationAssigned = (phone, assignedTo) => saveCaseUpdate(phone, { assignedTo });

  const updateNotes = (phone, notes) => saveCaseUpdate(phone, { notes });

  const [renewalPending, setRenewalPending] = useState(false);
  const renewGraphSubscription = async () => {
    if (renewalPending) return;
    setRenewalPending(true);
    try {
      const response = await fetch('/api/automation/renew-subscription', {
        method: 'POST',
        headers: authHeaders()
      });
      const result = await response.json();
      if (result.subscription) {
        setConfig(previous => ({ ...previous, graphSubscription: result.subscription }));
      }
      if (!response.ok || !result.success) {
        addToast('Graph renewal unavailable', result.error || 'Check the Outlook connection and subscription.', 'danger');
        return;
      }
      addToast('Graph subscription renewed', 'Microsoft Graph confirmed the renewal.', 'success');
    } catch {
      addToast('Graph renewal unavailable', 'The bridge could not reach the renewal endpoint.', 'danger');
    } finally {
      setRenewalPending(false);
    }
  };

  // ─── AGGREGATED LIVE KPIS FOR DASHBOARD ──────────────────────────────────────
  const isMessageFromToday = (m) => {
    if (!m) return false;
    const now = new Date();
    // 1. Check ISO timestamp
    if (m.timestamp) {
      const d = new Date(m.timestamp);
      if (!isNaN(d.getTime())) {
        const dKolkata = d.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' });
        const nowKolkata = now.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' });
        if (dKolkata === nowKolkata) return true;
        if (m.timestamp.slice(0, 10) === now.toISOString().slice(0, 10)) return true;
      }
    }
    // 2. Check m.date string (handles DD/MM/YYYY and YYYY-MM-DD)
    if (m.date) {
      const todayIso = now.toISOString().slice(0, 10);
      const todayAsian = now.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: '2-digit', year: 'numeric' });
      if (m.date === todayIso || m.date === todayAsian) return true;
      const parts = String(m.date).split(/[\/\-]/);
      if (parts.length === 3) {
        if (parts[0].length === 4 && m.date.startsWith(todayIso)) return true;
        if (parts[2].length === 4 && `${parts[0]}/${parts[1]}/${parts[2]}` === todayAsian) return true;
      }
    }
    return false;
  };

  const isInbound = (m) => {
    const dir = String(m?.direction || '').toLowerCase();
    return dir.includes('inbound') || dir.includes('in');
  };

  const isOutbound = (m) => {
    const dir = String(m?.direction || '').toLowerCase();
    return dir.includes('outbound') || dir.includes('out');
  };

  const receivedToday = messages.filter(m => isInbound(m) && isMessageFromToday(m)).length;
  const repliedToday = messages.filter(m => isOutbound(m) && isMessageFromToday(m)).length;
  const totalInbound = messages.filter(m => isInbound(m)).length;
  const totalOutbound = messages.filter(m => isOutbound(m)).length;

  const overdueCount = conversations.filter(c => c.status?.includes('Overdue')).length;
  const activeCount = conversations.filter(c => c.status?.includes('Active')).length;
  const pendingCount = conversations.filter(c => c.status?.includes('Pending')).length;
  const resolvedCount = conversations.filter(c => c.status?.includes('Resolved')).length;

  const totalMediaFiles = mediaItems.length;
  const imagesCount = mediaItems.filter(m => m.mediaType === 'image').length;
  const docsCount = mediaItems.filter(m => m.mediaType === 'document').length;
  const audioCount = mediaItems.filter(m => m.mediaType === 'audio').length;

  return (
    <DashboardContext.Provider
      value={{
        activeTab,
        setActiveTab,
        theme,
        setTheme,
        isAudioMuted,
        setIsAudioMuted,
        isConnectedToApi,
        isLocalPreview,
        config,
        setConfig,
        conversations,
        messages,
        resolutions,
        mediaItems,
        expiredDocuments,
        selectedPhone,
        setSelectedPhone,
        toasts,
        addToast,
        simulateInboundMessage,
        sendDoctorReply,
        resolveConversation,
        updateConversationPriority,
        updateConversationAssigned,
        updateNotes,
        renewGraphSubscription,
        renewalPending,
        refreshData: loadBackendData,
        // Computed stats
        receivedToday,
        repliedToday,
        totalInbound,
        totalOutbound,
        overdueCount,
        activeCount,
        pendingCount,
        resolvedCount,
        totalMediaFiles,
        imagesCount,
        docsCount,
        audioCount
      }}
    >
      {children}
    </DashboardContext.Provider>
  );
}

export function useDashboard() {
  const context = useContext(DashboardContext);
  if (!context) throw new Error('useDashboard must be used within DashboardProvider');
  return context;
}
