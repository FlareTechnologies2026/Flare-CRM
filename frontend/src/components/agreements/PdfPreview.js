import React, { useEffect, useRef, useState } from 'react';

// Draws a PDF on canvases with pdf.js. The page's Content-Security-Policy does not allow a blob: or data: iframe (and
// must not be loosened for this), so the PDF bytes are fetched with the user's token and drawn here instead. pdf.js is
// loaded on first use and its worker is a same-origin file, so no policy change is needed. `isEvalSupported: false`
// keeps it from needing 'unsafe-eval'.
let pdfjsPromise = null;
const loadPdfjs = () => {
  if (!pdfjsPromise) {
    pdfjsPromise = Promise.all([
      import('pdfjs-dist/legacy/build/pdf.min.mjs'),
      import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url')
    ]).then(([lib, worker]) => {
      lib.GlobalWorkerOptions.workerSrc = worker.default;
      return lib;
    });
    pdfjsPromise.catch(() => { pdfjsPromise = null; });
  }
  return pdfjsPromise;
};

// `bytes` is a Uint8Array (or null). The previous pages stay on screen until the new ones are ready, so an update
// never flashes empty.
const PdfPreview = ({ bytes, label = 'Agreement preview', className = '' }) => {
  const host = useRef(null);
  const [state, setState] = useState({ busy: false, error: false, pages: 0 });

  useEffect(() => {
    if (!bytes) return undefined;
    let cancelled = false;
    const tasks = [];
    let doc = null;
    setState((s) => ({ ...s, busy: true, error: false }));
    (async () => {
      try {
        const pdfjs = await loadPdfjs();
        doc = await pdfjs.getDocument({ data: bytes.slice(0), isEvalSupported: false, disableFontFace: false }).promise;
        if (cancelled) return;
        const width = (host.current && host.current.clientWidth) || 560;
        const ratio = doc.numPages > 12 ? 1 : Math.min(window.devicePixelRatio || 1, 2);
        const fragment = document.createDocumentFragment();
        for (let n = 1; n <= doc.numPages; n += 1) {
          const page = await doc.getPage(n);
          if (cancelled) return;
          const scale = (width / page.getViewport({ scale: 1 }).width) * ratio;
          const viewport = page.getViewport({ scale });
          const canvas = document.createElement('canvas');
          canvas.width = Math.floor(viewport.width);
          canvas.height = Math.floor(viewport.height);
          canvas.style.cssText = 'width:100%;height:auto;display:block;background:#fff;box-shadow:0 1px 4px rgba(0,0,0,.25);margin:0 0 12px';
          canvas.setAttribute('role', 'img');
          canvas.setAttribute('aria-label', `${label}, page ${n} of ${doc.numPages}`);
          const task = page.render({ canvasContext: canvas.getContext('2d'), viewport });
          tasks.push(task);
          await task.promise;
          fragment.appendChild(canvas);
        }
        if (cancelled) return;
        host.current.replaceChildren(fragment);
        setState({ busy: false, error: false, pages: doc.numPages });
      } catch (e) {
        if (!cancelled && e && e.name !== 'RenderingCancelledException') setState({ busy: false, error: true, pages: 0 });
      }
    })();
    return () => {
      cancelled = true;
      tasks.forEach((t) => { try { t.cancel(); } catch (e) { /* already finished */ } });
      if (doc) doc.destroy();
    };
  }, [bytes, label]);

  return (
    <div className={`relative ${className}`}>
      {state.busy && (
        <div className="absolute right-2 top-2 z-10 rounded-full bg-gray-900/80 px-3 py-1 text-xs text-white" role="status" aria-live="polite">Updating preview…</div>
      )}
      {state.error && <p className="p-4 text-sm text-red-600 dark:text-red-400" role="alert">The preview could not be drawn. You can still download the PDF.</p>}
      {!bytes && <p className="p-6 text-center text-sm text-gray-500 dark:text-gray-400">The preview appears here as you fill in the form.</p>}
      <div ref={host} />
    </div>
  );
};

export default PdfPreview;
