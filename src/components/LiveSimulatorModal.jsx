import React, { useState } from 'react';
import { useDashboard } from '../context/DashboardContext';
import {
  FlaskConical,
  Info,
  MessageSquare,
  Image as ImageIcon,
  FileText,
  Mic,
  CheckCircle2,
  Play,
  X
} from 'lucide-react';

const PRESET_PATIENTS = [
  { phone: '+919876543210', name: 'Sunita Patil', message: 'I need to reschedule my OPD appointment for next week. Dr. Kulkarni had asked me to follow up.' },
  { phone: '+919876543211', name: 'Rajesh Mehta', message: 'My recent blood test results are needed. Can someone from pathology share the reports?' },
  { phone: '+919876543212', name: 'Priya Joshi', message: 'I am having chest discomfort since morning. Should I visit emergency or book a cardiology consultation?' },
  { phone: '+919876543213', name: 'Amit Desai', message: 'Please share the discharge summary and billing details for my father\'s recent admission (IPD #4512).' },
  { phone: '+919876543214', name: 'Neha Sharma', message: 'Doctor, I have been taking the prescribed medication for 3 days. The swelling has reduced but fever persists.' },
];

export function LiveSimulatorModal({ isOpen, onClose }) {
  const { simulateInboundMessage } = useDashboard();

  const [phone, setPhone] = useState(PRESET_PATIENTS[0].phone);
  const [name, setName] = useState(PRESET_PATIENTS[0].name);
  const [messageText, setMessageText] = useState(PRESET_PATIENTS[0].message);
  const [mediaType, setMediaType] = useState('text');
  const [mediaFilename, setMediaFilename] = useState('');
  const [sent, setSent] = useState(false);

  if (!isOpen) return null;

  const loadPreset = (preset) => {
    setPhone(preset.phone);
    setName(preset.name);
    setMessageText(preset.message);
    setMediaType('text');
    setMediaFilename('');
    setSent(false);
  };

  const handleSend = () => {
    if (!phone.trim() || !messageText.trim()) return;
    simulateInboundMessage({
      phone: phone.trim(),
      name: name.trim(),
      messageText: messageText.trim(),
      mediaType,
      filename: mediaFilename
    });
    setSent(true);
    setTimeout(() => setSent(false), 2500);
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-content" onClick={e => e.stopPropagation()} style={{ maxWidth: '580px' }}>
        <div className="modal-header">
          <h2 style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <FlaskConical size={20} color="var(--dmh-teal)" /> DMH Tele-Triage Simulator
          </h2>
          <button className="modal-close-btn" onClick={onClose} style={{ display: 'flex', alignItems: 'center' }}>
            <X size={18} />
          </button>
        </div>
        <div className="modal-body">
          {/* Description */}
          <div style={{
            background: 'var(--dmh-ice)',
            border: '1px solid rgba(20,160,133,0.2)',
            borderRadius: 'var(--radius-md)',
            padding: '0.75rem 1rem',
            marginBottom: '1.25rem',
            fontSize: '0.78rem',
            color: 'var(--dmh-teal-dark)',
            display: 'flex',
            alignItems: 'center',
            gap: '8px'
          }}>
            <Info size={16} style={{ flexShrink: 0 }} />
            <div>
              <strong>Test Mode:</strong> Simulate a patient sending a WhatsApp message. This injects a mock event into the bridge pipeline to test routing, SLA tracking, and notification systems.
            </div>
          </div>

          {/* Patient Presets */}
          <div style={{ marginBottom: '1.25rem' }}>
            <div style={{ fontSize: '0.75rem', fontWeight: 700, color: 'var(--dmh-charcoal)', marginBottom: '0.5rem', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
              Quick Patient Presets
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem' }}>
              {PRESET_PATIENTS.map((p, i) => (
                <button
                  key={i}
                  className="btn btn-secondary btn-sm"
                  onClick={() => loadPreset(p)}
                  style={{ fontSize: '0.72rem' }}
                >
                  {p.name.split(' ')[0]}
                </button>
              ))}
            </div>
          </div>

          {/* Form */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
              <div className="form-group">
                <label>Patient Phone</label>
                <input className="form-input" value={phone} onChange={e => setPhone(e.target.value)} placeholder="+91..." />
              </div>
              <div className="form-group">
                <label>Patient Name</label>
                <input className="form-input" value={name} onChange={e => setName(e.target.value)} placeholder="Patient Name" />
              </div>
            </div>

            <div className="form-group">
              <label>WhatsApp Message</label>
              <textarea
                className="form-input"
                value={messageText}
                onChange={e => setMessageText(e.target.value)}
                rows={3}
                placeholder="Type the simulated patient message..."
                style={{ resize: 'vertical', minHeight: '70px' }}
              />
            </div>

            {/* Media Attachment */}
            <div>
              <div style={{ fontSize: '0.75rem', fontWeight: 700, color: 'var(--dmh-charcoal)', marginBottom: '0.4rem', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                Attach Media (Optional)
              </div>
              <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap' }}>
                <button
                  className={`btn btn-sm ${mediaType === 'text' ? 'btn-primary' : 'btn-secondary'}`}
                  onClick={() => { setMediaType('text'); setMediaFilename(''); }}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                >
                  <MessageSquare size={13} /> Text Only
                </button>
                <button
                  className={`btn btn-sm ${mediaType === 'image' ? 'btn-primary' : 'btn-secondary'}`}
                  onClick={() => { setMediaType('image'); setMediaFilename('blood_report_scan.jpg'); }}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                >
                  <ImageIcon size={13} /> Lab Report Scan
                </button>
                <button
                  className={`btn btn-sm ${mediaType === 'document' ? 'btn-primary' : 'btn-secondary'}`}
                  onClick={() => { setMediaType('document'); setMediaFilename('prescription_dr_kulkarni.pdf'); }}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                >
                  <FileText size={13} /> Prescription PDF
                </button>
                <button
                  className={`btn btn-sm ${mediaType === 'audio' ? 'btn-primary' : 'btn-secondary'}`}
                  onClick={() => { setMediaType('audio'); setMediaFilename('patient_voicenote.ogg'); }}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                >
                  <Mic size={13} /> Patient Voice Note
                </button>
              </div>
            </div>

            {/* Send Button */}
            <button
              className={`btn ${sent ? 'btn-secondary' : 'btn-primary'}`}
              onClick={handleSend}
              disabled={sent || !phone.trim() || !messageText.trim()}
              style={{ padding: '0.75rem', fontSize: '0.9rem', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px' }}
            >
              {sent ? (
                <>
                  <CheckCircle2 size={16} color="#16a34a" /> Event Injected Successfully!
                </>
              ) : (
                <>
                  <Play size={16} /> Simulate Inbound Message
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
