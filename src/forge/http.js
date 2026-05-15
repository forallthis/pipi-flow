export async function requestJson(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: {
      Accept: "application/json",
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...(options.headers ?? {})
    }
  });

  const text = await response.text();
  const body = parseBody(text);
  if (!response.ok) {
    const message =
      (body && typeof body === "object" ? body.message ?? body.error : body) ?? response.statusText;
    throw new HttpError(response.status, response.statusText, message, body);
  }
  return body;
}

export class HttpError extends Error {
  constructor(status, statusText, message, body = null) {
    super(`${status} ${statusText}: ${message}`);
    this.name = "HttpError";
    this.status = status;
    this.statusText = statusText;
    this.body = body;
  }
}

function parseBody(text) {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}
