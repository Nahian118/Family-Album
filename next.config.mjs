export default {
  outputFileTracingIncludes: {
    "/album/**": ["./public/cover.webp"],
    "/api/video": ["./worker/batch.cjs"],
    "/api/backup": ["./worker/batch.cjs"],
  },
  serverExternalPackages: ["heic-decode", "libheif-js", "@vercel/sandbox"],
  devIndicators: false,
  async headers() {
    return [
      {
        source: "/place-index/:tile",
        headers: [{ key: "Cache-Control", value: "public, max-age=86400" }],
      },
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Frame-Options", value: "DENY" },
          {
            key: "Permissions-Policy",
            value:
              "camera=(), microphone=(), geolocation=(), fullscreen=(self)",
          },
          {
            key: "Content-Security-Policy",
            value: "object-src 'none'; base-uri 'self'; frame-ancestors 'none'",
          },
          {
            key: "Content-Security-Policy-Report-Only",
            value:
              "default-src 'self'; script-src 'self' 'unsafe-inline' https://apis.google.com https://accounts.google.com https://www.gstatic.com; style-src 'self' 'unsafe-inline'; media-src 'self' blob:; img-src 'self' data: blob: https://*.googleusercontent.com; connect-src 'self' https://*.supabase.co https://*.googleapis.com https://accounts.google.com; frame-src https://*.google.com; report-uri /api/csp",
          },
        ],
      },
      {
        source: "/choose",
        headers: [{ key: "Referrer-Policy", value: "strict-origin" }],
      },
    ];
  },
};
