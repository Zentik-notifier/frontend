/**
 * Push permission primer: decide whether the OS permission prompt may fire,
 * and which "install the app" instructions a web visitor needs.
 */
import type { PushPrimerChoice } from "./onboardingStatus";

export type OsPermission =
  | "granted"
  | "denied"
  | "undetermined"
  | "unsupported";

export type PushPrimerDecision = "proceed" | "show-primer";

/**
 * The OS only lets an app ask once, so the explainer comes first. It is held
 * back only while the OS would still show its prompt (undetermined) and the
 * user has not tapped "Enable" on our explainer. A granted/denied status, or a
 * platform without a prompt, goes straight on: nothing to explain or ask.
 */
export function decidePushPrimer(input: {
  permission: OsPermission;
  choice: PushPrimerChoice | null | undefined;
}): PushPrimerDecision {
  if (input.permission !== "undetermined") return "proceed";
  return input.choice === "accepted" ? "proceed" : "show-primer";
}

export type WebInstallGuide =
  | "ios-safari"
  | "android-chrome"
  | "desktop-chromium"
  | "generic";

/** Which add-to-home-screen / install steps to show a web user without a push token. */
export function detectWebInstallGuide(userAgent: string): WebInstallGuide {
  const ua = userAgent.toLowerCase();
  const isIos =
    /iphone|ipad|ipod/.test(ua) ||
    // iPadOS reports a desktop Safari UA with touch support
    (/macintosh/.test(ua) && /mobile/.test(ua));
  if (isIos) return "ios-safari";
  if (/android/.test(ua)) return "android-chrome";
  if (/chrome|chromium|edg\//.test(ua)) return "desktop-chromium";
  return "generic";
}
