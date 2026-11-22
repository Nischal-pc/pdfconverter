'use client';
import Link from 'next/link';
import { motion } from 'framer-motion';
import { APP_NAME } from '@/lib/brand';

const sections = [
  {
    title: 'Your files stay on your device',
    body: 'PdfFlow processes every PDF in your browser. Files are read from your device, converted in memory, and returned to you as downloads. They are not uploaded to any server, and we have no access to them.',
  },
  {
    title: 'Your history',
    body: 'Your conversion history (tool used, file names, and the output files) is stored only in this browser, in IndexedDB. You can delete individual items or clear everything from the History page. Clearing your browser data also removes it.',
  },
  {
    title: 'Accounts',
    body: 'Accounts are currently turned off, so no email address or password is collected or stored.',
  },
  {
    title: 'Third parties',
    body: 'Fonts, the OCR engine and the PDF viewer are served from this site. Your documents are not sent to any third party. Standard web hosting still records ordinary request data such as IP address and page views.',
  },
];

export default function PrivacyPage() {
  return (
    <div className="page-shell" style={{ minHeight: 'calc(100vh - var(--nav-height))' }}>
      <div className="content-page">
        <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }}>
          <h1 style={{ fontSize: 32, fontWeight: 800, marginBottom: 8 }}>Privacy Policy</h1>
          <p style={{ color: 'var(--text-muted)', fontSize: 13, marginBottom: 32 }}>Last updated: August 2026 — We believe privacy is a right, not a feature. Here's exactly what PdfFlow does (and doesn't do) with your data.</p>
          {sections.map((s) => (
            <section key={s.title} style={{ marginBottom: 28 }}>
              <h2 style={{ fontSize: 18, fontWeight: 700, marginBottom: 8 }}>{s.title}</h2>
              <p style={{ color: 'var(--text-secondary)', lineHeight: 1.7, fontSize: 15 }}>{s.body}</p>
            </section>
          ))}
          <p style={{ color: 'var(--text-secondary)', fontSize: 14, marginTop: 24 }}>
            Have questions or concerns? PdfFlow is self-hostable — you can deploy your own instance and have full control over all data and infrastructure.
          </p>
          <div style={{ marginTop: 32 }}>
            <Link href="/" className="btn-secondary">← Back to home</Link>
          </div>
        </motion.div>
      </div>
    </div>
  );
}
