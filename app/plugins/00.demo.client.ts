import { consola } from "consola";

import {
  DEMO_NOTICE_DESCRIPTION,
  DEMO_NOTICE_TITLE,
  ensureDemoStore,
  isDemoMode,
} from "~/lib/demo";
import { handleDemoApiRequest, isDemoApiUrl } from "~/lib/demoApi";

function readRequestBody(init?: RequestInit) {
  if (!init?.body)
    return undefined;
  if (typeof init.body === "string") {
    try {
      return JSON.parse(init.body);
    }
    catch {
      return init.body;
    }
  }
  return init.body;
}

function installDemoFetchInterceptor() {
  const originalFetch = globalThis.fetch.bind(globalThis);

  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string"
      ? input
      : input instanceof URL
        ? input.toString()
        : input.url;
    if (!isDemoApiUrl(url)) {
      return originalFetch(input, init);
    }

    const method = (
      init?.method
      || (typeof input !== "string" && !(input instanceof URL) ? input.method : undefined)
      || "GET"
    ).toUpperCase();

    let body = readRequestBody(init);
    if (body === undefined && typeof input !== "string" && !(input instanceof URL) && method !== "GET" && method !== "HEAD") {
      try {
        const text = await input.clone().text();
        body = text ? readRequestBody({ body: text }) : undefined;
      }
      catch {
      }
    }

    const result = handleDemoApiRequest({ method, url, body });
    return new Response(
      result.body == null ? null : JSON.stringify(result.body),
      {
        status: result.status,
        statusText: result.status >= 400 ? "Error" : "OK",
        headers: { "Content-Type": "application/json" },
      },
    );
  };
}

export default defineNuxtPlugin({
  name: "demo-api-mock",
  enforce: "pre",
  setup() {
    if (!isDemoMode())
      return;

    ensureDemoStore();
    installDemoFetchInterceptor();
    consola.debug("Demo: API mock interceptor installed");

    const toast = useToast();
    toast.add({
      title: DEMO_NOTICE_TITLE,
      description: DEMO_NOTICE_DESCRIPTION,
      icon: "i-lucide-info",
      color: "info",
      duration: 8000,
    });
  },
});
