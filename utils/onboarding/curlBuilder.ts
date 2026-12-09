/**
 * Builds the "send your first notification" snippets. Pure and string-only.
 * The message endpoint is `<api url>/message`, as in the notification composer.
 */

export interface CurlInput {
  /** API base as returned by settingsService.getApiUrl(), no trailing path. */
  apiUrl: string;
  title?: string;
  body?: string;
}

export interface TokenCurlInput extends CurlInput {
  /** Access token; a placeholder is printed when absent. */
  token?: string | null;
  bucketId: string;
}

export interface MagicCodeCurlInput extends CurlInput {
  magicCode: string;
}

export const TOKEN_PLACEHOLDER = "YOUR_ACCESS_TOKEN";
export const BUCKET_PLACEHOLDER = "YOUR_BUCKET_ID";

const DEFAULT_TITLE = "Hello from Zentik";
const DEFAULT_BODY = "My first notification";

export function messageEndpoint(apiUrl: string): string {
  return `${apiUrl.trim().replace(/\/+$/, "")}/message`;
}

/** Single-quoted shell argument: ' becomes '\'' . */
function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

function jsonBody(fields: Record<string, string>): string {
  return JSON.stringify(fields);
}

export function buildTokenCurl(input: TokenCurlInput): string {
  const token = input.token?.trim() || TOKEN_PLACEHOLDER;
  const bucketId = input.bucketId.trim() || BUCKET_PLACEHOLDER;
  const payload = jsonBody({
    title: input.title ?? DEFAULT_TITLE,
    body: input.body ?? DEFAULT_BODY,
    bucketId,
  });
  return [
    `curl -X POST ${shellQuote(messageEndpoint(input.apiUrl))} \\`,
    `  -H 'Content-Type: application/json' \\`,
    `  -H ${shellQuote(`Authorization: Bearer ${token}`)} \\`,
    `  -d ${shellQuote(payload)}`,
  ].join("\n");
}

/** Magic code variant: no Authorization header, the code is the credential. */
export function buildMagicCodeCurl(input: MagicCodeCurlInput): string {
  const payload = jsonBody({
    title: input.title ?? DEFAULT_TITLE,
    body: input.body ?? DEFAULT_BODY,
    magicCode: input.magicCode.trim(),
  });
  return [
    `curl -X POST ${shellQuote(messageEndpoint(input.apiUrl))} \\`,
    `  -H 'Content-Type: application/json' \\`,
    `  -d ${shellQuote(payload)}`,
  ].join("\n");
}
