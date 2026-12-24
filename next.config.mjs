export default {
  serverExternalPackages: ["heic-decode", "libheif-js"],
  devIndicators: false,
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Frame-Options", value: "DENY" },
        ],
      },
      {
        source: "/choose",
        headers: [{ key: "Referrer-Policy", value: "strict-origin" }],
      },
    ];
  },
};
