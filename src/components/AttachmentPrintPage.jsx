import React, { useEffect, useRef, useState } from 'react';
import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist';
import worker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import './attachment-print.css';

GlobalWorkerOptions.workerSrc = worker;
const resources = import.meta.env.DEV ? '/node_modules/pdfjs-dist/' : '/assets/pdf-print/';

async function renderPdf(bytes, output, signal, urls) {
  const task = getDocument({
    data: bytes, isEvalSupported: false, enableXfa: false, useSystemFonts: true,
    cMapUrl: resources + 'cmaps/', cMapPacked: true,
    standardFontDataUrl: resources + 'standard_fonts/', wasmUrl: resources + 'wasm/'
  });
  try {
    const document = await task.promise;
    for (let index = 1; index <= document.numPages; index++) {
      if (signal.aborted) return;
      const page = await document.getPage(index);
      const original = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: Math.min(150 / 72, 3300 / Math.max(original.width, original.height)) });
      const canvas = window.document.createElement('canvas');
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      await page.render({ canvas, viewport, intent: 'print' }).promise;
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
      canvas.width = canvas.height = 0;
      if (!blob) throw new Error('Could not render the PDF for printing.');
      if (signal.aborted) return;
      const url = URL.createObjectURL(blob);
      urls.push(url);
      const image = new Image();
      image.alt = `Page ${index}`;
      image.src = url;
      await image.decode();
      const sheet = window.document.createElement('div');
      sheet.className = 'attachment-pdf-page';
      sheet.append(image);
      output.append(sheet);
      page.cleanup();
    }
  } finally {
    await task.destroy();
  }
}

export default function AttachmentPrintPage() {
  const filename = new URLSearchParams(window.location.search).get('file');
  const output = useRef(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const target = output.current;
    const urls = [];
    const prepare = async () => {
      if (!filename) throw new Error('Choose a received attachment to print.');
      const response = await fetch(`/api/media/print-source/${encodeURIComponent(filename)}`, {
        credentials: 'same-origin', signal, cache: 'no-store'
      });
      if (!response.ok) {
        const info = await response.json().catch(() => ({}));
        throw new Error(info.error || 'Could not open the attachment.');
      }
      const type = response.headers.get('content-type') || '';
      if (type.startsWith('application/pdf')) {
        await renderPdf(await response.arrayBuffer(), target, signal, urls);
      } else if (type.startsWith('image/')) {
        const blob = await response.blob();
        if (signal.aborted) return;
        const item = new Image();
        item.alt = 'Selected attachment';
        item.className = 'attachment-print-image';
        item.src = URL.createObjectURL(blob);
        urls.push(item.src);
        await item.decode();
        target.append(item);
      } else if (type.startsWith('text/plain')) {
        const content = await response.text();
        if (signal.aborted) return;
        const text = document.createElement('pre');
        text.textContent = content;
        target.append(text);
      } else {
        throw new Error('This attachment format cannot be printed here.');
      }
      if (!signal.aborted) setReady(true);
    };
    prepare().catch(problem => { if (!signal.aborted) setError(problem.message); });
    return () => {
      controller.abort();
      target.replaceChildren();
      for (const url of urls) URL.revokeObjectURL(url);
    };
  }, [filename]);

  useEffect(() => {
    if (ready) {
      const frame = requestAnimationFrame(() => window.print());
      return () => cancelAnimationFrame(frame);
    }
  }, [ready]);

  return (
    <main className="attachment-print-page">
      <div className="attachment-print-controls">
        {error ? <p role="alert">{error}</p> : ready
          ? <button type="button" className="btn btn-primary" onClick={() => window.print()}>Print attachment</button>
          : <p role="status">Preparing attachment…</p>}
      </div>
      <div ref={output} />
    </main>
  );
}
