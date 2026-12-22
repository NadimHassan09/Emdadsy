/**
 * A PDF made by the server, shown in the page with Print and Download (P-007). A phone browser cannot show a PDF
 * inside a page, so there it is opened or downloaded instead.
 */
import { useEffect, useRef, useState } from 'react';

export type PdfFile = { blob: Blob; fileName: string };

const showsPdfInline = () =>
  typeof window !== 'undefined' &&
  (window.navigator as Navigator & { pdfViewerEnabled?: boolean }).pdfViewerEnabled !== false &&
  !window.matchMedia?.('(max-width: 767px), (pointer: coarse)').matches;

export function PdfDocument({
  docKey,
  load,
  title,
  isArabic,
  printTestId,
}: {
  /** The document is loaded again when this changes. */
  docKey: string;
  load: () => Promise<PdfFile>;
  title: string;
  isArabic: boolean;
  printTestId?: string;
}) {
  const t = (en: string, ar: string) => (isArabic ? ar : en);
  const frame = useRef<HTMLIFrameElement>(null);
  const loadRef = useRef(load);
  loadRef.current = load;
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  const [file, setFile] = useState<{ url: string; fileName: string } | null>(null);
  const inline = showsPdfInline();

  useEffect(() => {
    let url = '';
    let gone = false;
    setFile(null);
    setFailed(false);
    loadRef.current().then(
      ({ blob, fileName }) => {
        if (gone) return;
        url = URL.createObjectURL(new Blob([blob], { type: 'application/pdf' }));
        setFile({ url, fileName });
      },
      () => {
        if (!gone) setFailed(true);
      },
    );
    return () => {
      gone = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [docKey, attempt]);

  if (failed) {
    return (
      <div className="ed-pdf-state" role="alert">
        <p>{t('The PDF could not be made.', 'تعذّر إنشاء ملف PDF.')}</p>
        <button type="button" className="ed-btn" onClick={() => setAttempt((n) => n + 1)}>
          {t('Try again', 'إعادة المحاولة')}
        </button>
      </div>
    );
  }

  return (
    <div className="ed-pdf">
      <div className="ed-pdf-actions">
        {inline ? (
          <button
            type="button"
            className="ed-btn ed-btn-primary"
            data-testid={printTestId}
            disabled={!file}
            onClick={() => {
              frame.current?.contentWindow?.focus();
              frame.current?.contentWindow?.print();
            }}
          >
            {t('Print', 'طباعة')}
          </button>
        ) : file ? (
          <a className="ed-btn ed-btn-primary" data-testid={printTestId} href={file.url} target="_blank" rel="noreferrer">
            {t('Open PDF', 'فتح ملف PDF')}
          </a>
        ) : null}
        {file ? (
          <a className="ed-btn" href={file.url} download={file.fileName}>
            {t('Download PDF', 'تنزيل PDF')}
          </a>
        ) : null}
      </div>
      {!file ? (
        <p className="ed-pdf-state" role="status">
          {t('Preparing the PDF…', 'جارٍ تجهيز ملف PDF…')}
        </p>
      ) : inline ? (
        <iframe ref={frame} className="ed-pdf-frame" src={`${file.url}#navpanes=0`} title={title} />
      ) : null}
    </div>
  );
}
