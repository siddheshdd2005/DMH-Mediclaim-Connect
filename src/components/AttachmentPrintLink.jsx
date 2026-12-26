import React from 'react';
import { Printer } from 'lucide-react';
import { attachmentPrintKind } from '../../server/printFormats.js';

export function AttachmentPrintLink({ filename, direction }) {
  if (!direction?.includes('Inbound') || !attachmentPrintKind(filename)) return null;
  return (
    <a className="btn btn-sm btn-secondary attachment-print-link"
      href={`/attachment-print?file=${encodeURIComponent(filename)}`}
      target="_blank" rel="noopener noreferrer">
      <Printer size={12} aria-hidden="true" /> Print
    </a>
  );
}
