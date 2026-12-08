import type { H3Event } from "h3";

import { merge } from "lodash";

export function createMockH3Event(partialEvent: Omit<Partial<H3Event>, "node"> & {
  body?: Record<string, unknown>;
  params?: Record<string, unknown>;
  query?: Record<string, unknown>;
  method?: string;
  node?: {
    req?: Record<string, unknown>;
    res?: Record<string, unknown>;
  };
} = {}): H3Event {
  const method = partialEvent.method || (partialEvent.node?.req?.method as string | undefined) || "GET";
  const query = partialEvent.query || {};
  const res = {
    setHeader(_name: string, _value: string | number | readonly string[]) {
      return this;
    },
    getHeader: (_name: string) => undefined as string | number | string[] | undefined,
    ...(partialEvent.node?.res || {}),
  };
  const event = {
    method,
    node: {
      req: {
        headers: { "content-type": "application/json" },
        method,
      },
      res,
    },
    context: {
      params: partialEvent.params || {},
      query,
    },
    _requestBody: partialEvent.body,
  } as unknown as H3Event;

  const merged = merge(event, partialEvent) as H3Event;
  merged.context = merged.context || {};
  merged.context.query = query as Record<string, string | undefined>;
  merged.context.params = (merged.context.params || partialEvent.params || {}) as Record<string, string>;
  if (typeof merged.node?.res?.setHeader !== "function") {
    merged.node.res.setHeader = function setHeader(this: typeof merged.node.res, _name: string, _value: string | number | readonly string[]) {
      return this;
    };
  }
  return merged;
}
