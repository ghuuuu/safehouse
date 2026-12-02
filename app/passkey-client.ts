/**
 * The browser half of passkey sign-in (D47): the library's own client, which
 * asks the device for a fingerprint, a face or its screen lock and posts the
 * signed answer to `/api/auth/passkey/*`. No secret is handled here; the
 * private key never leaves the device.
 */
import { passkeyClient } from "@better-auth/passkey/client";
import { createAuthClient } from "better-auth/client";

export const passkeys = createAuthClient({ basePath: "/api/auth", plugins: [passkeyClient()] });

/** Whether this browser can do it at all: a phone, or a laptop with Windows Hello or Touch ID. */
export function canUsePasskeys(): boolean {
  return typeof window !== "undefined" && "PublicKeyCredential" in window;
}

/** A name for the new passkey, from the browser's own description of itself. */
export function thisDeviceName(): string {
  const ua = navigator.userAgent;
  const model = /Android [\d.]+; ([^;)]+)/.exec(ua)?.[1]?.trim();
  if (model && model !== "K") return model;
  if (/iPhone/.test(ua)) return "iPhone";
  if (/iPad/.test(ua)) return "iPad";
  if (/Android/.test(ua)) return "Android phone";
  if (/Mac OS X/.test(ua)) return "Mac";
  if (/Windows/.test(ua)) return "Windows computer";
  return "This device";
}
