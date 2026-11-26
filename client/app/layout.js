import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/inter/700.css';
import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/jetbrains-mono/500.css';
import '@fontsource/jetbrains-mono/600.css';
import '@fontsource/plus-jakarta-sans/500.css';
import '@fontsource/plus-jakarta-sans/600.css';
import '@fontsource/plus-jakarta-sans/700.css';
import '@fontsource/plus-jakarta-sans/800.css';
import '@fontsource/caveat/400.css';
import '@fontsource/dancing-script/400.css';
import './globals.css';
import { AuthProvider } from '@/context/AuthContext';
import { Toaster } from 'react-hot-toast';
import Navbar from '@/components/Navbar';
import Footer from '@/components/Footer';
import CommandPalette from '@/components/CommandPalette';
import { APP_NAME, APP_DESCRIPTION } from '@/lib/brand';

export const metadata = {
  title: `${APP_NAME} — Free Online PDF Tools`,
  description: APP_DESCRIPTION,
  keywords: 'PDF tools, merge PDF, split PDF, compress PDF, convert PDF, PDF editor, free PDF tools',
  openGraph: {
    title: `${APP_NAME} — Free Online PDF Tools`,
    description: APP_DESCRIPTION,
    type: 'website',
  },
};

export default function RootLayout({ children }) {
  return (
    <html lang="en" data-scroll-behavior="smooth" suppressHydrationWarning>
      <head>
        <link rel="manifest" href="/manifest.json" />
        <meta name="theme-color" content="#0B0F17" />
        <script
          dangerouslySetInnerHTML={{
            __html: `
              try {
                const theme = localStorage.getItem('pdf_theme') || 'dark';
                document.documentElement.classList.toggle('light', theme === 'light');
                if ('serviceWorker' in navigator && window.location.protocol === 'https:') {
                  window.addEventListener('load', () => {
                    navigator.serviceWorker.register('/sw.js').catch(() => {});
                  });
                }
              } catch(e) {}
            `,
          }}
        />
      </head>
      <body>
        <AuthProvider>
          <Navbar />
          <CommandPalette />
          <main className="site-main">{children}</main>
          <Footer />
          <Toaster
            position="top-center"
            containerStyle={{ top: 'calc(var(--nav-height) + 32px)' }}
            toastOptions={{
              duration: 4000,
              style: {
                background: 'var(--bg-card)',
                color: 'var(--text-primary)',
                border: '1px solid var(--border)',
                borderRadius: '8px',
                fontFamily: 'Plus Jakarta Sans, sans-serif',
                fontSize: '13px',
                fontWeight: 500,
                boxShadow: '0 8px 24px -4px rgba(0,0,0,0.3)',
              },
              success: { iconTheme: { primary: '#10b981', secondary: '#0B0F17' } },
              error: { iconTheme: { primary: '#ef4444', secondary: '#fff' } },
            }}
          />
        </AuthProvider>
      </body>
    </html>
  );
}
