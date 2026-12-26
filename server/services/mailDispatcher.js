import fs from 'fs';
import nodemailer from 'nodemailer';
import { liveMessagingEnabled } from '../runtimeMode.js';
import { outlookService, WHATSAPP_FORWARD_HEADER, WHATSAPP_PATIENT_LABEL } from './outlookService.js';

class MailDispatcher {
  constructor() {
    this.smtpTransport = null;
  }


  getTransport() {
    if (!this.smtpTransport) {
      this.smtpTransport = nodemailer.createTransport({
        host: 'outlook-com.olc.protection.outlook.com',
        port: 25,
        secure: false,
        name: 'dmhwhatsapp.duckdns.org',
        tls: {
          rejectUnauthorized: false
        }
      });
    }
    return this.smtpTransport;
  }

  /**
   * Dispatch patient WhatsApp message to Outlook mailbox
   */
  async dispatchToOutlook({ phone, name, message, hasAttachment, attachmentFileName, attachmentPath, mimeType, attachmentUnavailable, outlookMessageId, outlookThreadId }) {
    if (!liveMessagingEnabled) return { success: true, simulated: true, method: 'preview' };
    const targetEmail = outlookService.getCredentials().mailboxEmail;
    if (!targetEmail) return { success: true, skipped: true, method: 'dashboard_only' };
    const cleanPhone = String(phone).replace(/[^\d]/g, '');
    const patientName = name || `Patient +${cleanPhone}`;
    const subject = `[DMH Patient Inquiry] +${cleanPhone} - ${patientName}`;
    const replyTo = `reply-${cleanPhone}@dmhwhatsapp.duckdns.org`;

    const hasValidAttachment = Boolean(hasAttachment && attachmentPath && fs.existsSync(attachmentPath));
    const attachmentName = attachmentFileName || 'WhatsApp attachment';
    const attachmentType = mimeType || 'application/octet-stream';
    const mailAttachments = hasValidAttachment ? [{
      filename: attachmentName,
      path: attachmentPath,
      contentType: attachmentType
    }] : [];

    const attachmentMissing = (hasAttachment && !hasValidAttachment) || attachmentUnavailable;
    const text = [WHATSAPP_PATIENT_LABEL, message, attachmentMissing ? 'The WhatsApp attachment could not be retrieved.' : '']
      .filter(Boolean).join('\n');

    if (outlookService.isConnected()) {
      const result = await outlookService.routeInboundToOutlook({
        phone: cleanPhone,
        name: patientName,
        text,
        hasAttachment: hasValidAttachment,
        attachmentFileName: attachmentName,
        attachmentPath,
        mimeType: attachmentType,
        subject,
        outlookThreadId,
        outlookMessageId
      });
      return { method: 'graph', ...result };
    }

    if (outlookThreadId) {
      return { success: false, error: 'Connect Outlook to continue the existing conversation.' };
    }

    try {
      const transport = this.getTransport();
      const mailOptions = {
        from: `"DMH Patient WhatsApp" <patient-bridge@dmhwhatsapp.duckdns.org>`,
        to: targetEmail,
        replyTo: replyTo,
        subject: subject,
        text,
        headers: { [WHATSAPP_FORWARD_HEADER]: '1' },
        attachments: mailAttachments
      };

      const info = await transport.sendMail(mailOptions);
      console.log(`✅ Dispatched email to ${targetEmail} via Direct SMTP (MessageId: ${info.messageId}, Attachments: ${mailAttachments.length})`);
      return {
        success: true,
        method: 'direct_smtp',
        messageId: info.messageId,
        attachmentsCount: mailAttachments.length,
        targetEmail
      };
    } catch (smtpErr) {
      console.error('Direct SMTP delivery error:', smtpErr.message);
      return {
        success: false,
        error: smtpErr.message
      };
    }
  }
}

export const mailDispatcher = new MailDispatcher();
