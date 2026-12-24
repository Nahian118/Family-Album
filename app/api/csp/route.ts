// Keep reports free of URLs, fragments, account information and script samples.
export async function POST(req: Request) {
  const size = Number(req.headers.get("content-length"));
  if (
    req.headers.get("origin") === process.env.APP_URL &&
    size > 0 &&
    size <= 8192 &&
    req.headers.get("content-type")?.startsWith("application/csp-report")
  ) {
    const report = (await req.json().catch(() => null))?.["csp-report"];
    const directive = report?.["effective-directive"];
    if (typeof directive === "string" && /^[a-z-]{1,40}$/.test(directive))
      console.warn("CSP report", directive);
  }
  return new Response(null, { status: 204 });
}
