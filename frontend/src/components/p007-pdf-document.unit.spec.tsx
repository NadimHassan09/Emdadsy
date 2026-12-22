// @vitest-environment jsdom
/** P-007: the client copy is a PDF made by the server; it is shown, printed and downloaded from the page. */
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { PdfDocument } from '@ds5';

import { filenameFromDisposition } from '../lib/download-export';

const file = { blob: new Blob(['%PDF']), fileName: 'STL-2026-00002_Dala3.pdf' };
const phone = (yes: boolean) => vi.stubGlobal('matchMedia', () => ({ matches: yes }));

beforeEach(() => {
  URL.createObjectURL = vi.fn(() => 'blob:pdf');
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('P-007 PdfDocument', () => {
  it('on a computer shows the PDF in the page and offers print and download', async () => {
    phone(false);
    render(<PdfDocument docKey="a" load={async () => file} title="Client copy" isArabic={false} printTestId="print" />);
    expect(screen.getByTestId('print')).toBeDisabled();
    expect(await screen.findByTitle('Client copy')).toHaveAttribute('src', 'blob:pdf#navpanes=0');
    expect(screen.getByTestId('print')).toBeEnabled();
    expect(screen.getByText('Download PDF')).toHaveAttribute('download', 'STL-2026-00002_Dala3.pdf');
  });

  it('on a phone opens or downloads it: phone browsers show no PDF inside a page', async () => {
    phone(true);
    render(<PdfDocument docKey="a" load={async () => file} title="نسخة العميل" isArabic printTestId="print" />);
    expect(await screen.findByText('فتح ملف PDF')).toHaveAttribute('href', 'blob:pdf');
    expect(screen.getByText('تنزيل PDF')).toBeInTheDocument();
    expect(screen.queryByTitle('نسخة العميل')).toBeNull();
  });

  it('says so when it fails, and tries again', async () => {
    phone(false);
    const load = vi.fn().mockRejectedValueOnce(new Error('x')).mockResolvedValue(file);
    render(<PdfDocument docKey="a" load={load} title="Client copy" isArabic={false} />);
    fireEvent.click(await screen.findByText('Try again'));
    expect(await screen.findByTitle('Client copy')).toBeInTheDocument();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('gives the file back to the browser when the page is left', async () => {
    phone(false);
    const { unmount } = render(<PdfDocument docKey="a" load={async () => file} title="Client copy" isArabic={false} />);
    await screen.findByTitle('Client copy');
    unmount();
    await waitFor(() => expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:pdf'));
  });
});

it('P-007 a file for a client with an Arabic name keeps that name', () => {
  const name = 'STL-2026-00002_متجر.pdf';
  const header = `inline; filename="STL-2026-00002_____.pdf"; filename*=UTF-8''${encodeURIComponent(name)}`;
  expect(filenameFromDisposition(header, 'x.pdf')).toBe(name);
  expect(filenameFromDisposition('attachment; filename="orders.csv"', 'x.pdf')).toBe('orders.csv');
  expect(filenameFromDisposition(undefined, 'x.pdf')).toBe('x.pdf');
});
