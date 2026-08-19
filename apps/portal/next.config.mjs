/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // The shared package ships TypeScript source; Next compiles it in-tree.
  transpilePackages: ['@alora/shared'],
  poweredByHeader: false,
  async headers() {
    return [
      {
        // The dashboard renders PHI. Nothing here should be cached by an
        // intermediary or embedded in a frame elsewhere.
        source: '/:path*',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'same-origin' },
          { key: 'Cache-Control', value: 'no-store, max-age=0' },
          { key: 'Permissions-Policy', value: 'geolocation=(), microphone=(), camera=()' },
        ],
      },
    ];
  },
};

export default nextConfig;
