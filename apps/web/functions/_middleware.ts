interface PagesEnv {
  ASSETS: {
    fetch(request: Request): Promise<Response>;
  };
}

interface PagesContext {
  request: Request;
  env: PagesEnv;
  next(): Promise<Response>;
}

const isSpaRoute = (pathname: string): boolean =>
  pathname === "/admin" ||
  pathname.startsWith("/admin/") ||
  pathname === "/privasi" ||
  pathname === "/ketentuan" ||
  pathname.startsWith("/cek-nota/");

const withCacheControl = (response: Response, value: string): Response => {
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", value);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers
  });
};

export async function onRequest({ request, env, next }: PagesContext): Promise<Response> {
  const url = new URL(request.url);
  const pathname = url.pathname;

  if (isSpaRoute(pathname) && (request.method === "GET" || request.method === "HEAD")) {
    const indexRequest = new Request(new URL("/", request.url), request);
    const response = await env.ASSETS.fetch(indexRequest);
    const headers = new Headers(response.headers);
    headers.set("Cache-Control", "no-cache, must-revalidate");
    return new Response(response.body, {
      status: 200,
      statusText: "OK",
      headers
    });
  }

  const response = await next();

  if (pathname === "/index.html") {
    return withCacheControl(response, "no-cache, must-revalidate");
  }

  if (pathname === "/sw.js" || pathname === "/404.html" || response.status === 404) {
    return withCacheControl(response, "no-store");
  }

  if (pathname.startsWith("/assets/") && response.status === 200) {
    const contentType = response.headers.get("Content-Type")?.toLowerCase() ?? "";
    if (!contentType.includes("text/html")) {
      return withCacheControl(response, "public, max-age=31536000, immutable");
    }
  }

  return response;
}
