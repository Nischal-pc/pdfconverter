/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // mupdf references Node's 'module' package in a branch the browser never runs; stub it out.
  turbopack: {
    resolveAlias: {
      module: { browser: './lib/empty-module.js' },
      fs: { browser: './lib/empty-module.js' },
      path: { browser: './lib/empty-module.js' },
    },
  },
  webpack: (config: any) => {
    config.resolve.fallback = { ...(config.resolve.fallback || {}), module: false, fs: false, path: false };
    return config;
  },
  images: {
    remotePatterns: [
      { protocol: 'http', hostname: 'localhost' },
      { protocol: 'https', hostname: '*.vercel.app' },
      { protocol: 'https', hostname: '*.vercel-storage.com' },
    ],
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'X-XSS-Protection', value: '1; mode=block' },
          // Only this site may load scripts, styles, fonts and workers. Documents never leave the page.
          { key: 'Content-Security-Policy', value: "default-src 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' blob: data:; worker-src 'self' blob:; frame-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'" },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
        ],
      },
    ];
  },
};

module.exports = nextConfig;
