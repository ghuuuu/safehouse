/**
 * Fingerprint or face sign-in (D47).
 *
 * The library does the WebAuthn work (better-auth's `passkey` plugin). This
 * pins how it is wired here: a session alone cannot start enrolling a passkey,
 * because a passkey outlives the session that made it; the password in the
 * last few minutes can. And the vault role never sees the table.
 */

import { afterAll, beforeAll, describe, expect, test } from "vitest";

import { USER } from "./db/fixture";
import { asUser, closeTestDatabase, owner, prepareTestDatabase, refusal } from "./db/test-harness";

const testUrl = (role: string, password: string) => {
  const url = new URL(process.env.DATABASE_URL!);
  url.pathname = `/${process.env.TEST_DATABASE_NAME ?? "safehouse_test"}`;
  url.username = role;
  url.password = password;
  return url.toString();
};

process.env.AUTH_DATABASE_URL = testUrl("safehouse_auth", process.env.AUTH_DB_PASSWORD!);
process.env.APP_DATABASE_URL = testUrl("safehouse_app", process.env.APP_DB_PASSWORD!);

const { auth } = await import("./auth.server");
const { grantStepUp } = await import("./stepup.server");

const PASSWORD = "correct-horse-battery-staple";
const MAYA = "maya@example.invalid";

beforeAll(async () => {
  await prepareTestDatabase();
  const hash = await (await auth.$context).password.hash(PASSWORD);
  await owner()`
    insert into accounts (user_id, issuer, account_id, provider_id, password)
    values (${USER.maya}, 'local:credential', ${USER.maya}, 'credential', ${hash})
  `;
}, 60_000);

afterAll(async () => {
  await owner()`delete from sessions`;
  await owner()`delete from accounts`;
  await owner()`delete from verifications`;
  await closeTestDatabase();
});

const base = "http://localhost:4021/api/auth";

async function signedIn(): Promise<string> {
  const response = await auth.handler(
    new Request(`${base}/sign-in/email`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: MAYA, password: PASSWORD }),
    }),
  );
  return response.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
}

const registerOptions = (cookie: string) =>
  auth.handler(new Request(`${base}/passkey/generate-register-options`, { headers: { cookie } }));

describe("adding a passkey", () => {
  test("a session alone is not enough", async () => {
    const response = await registerOptions(await signedIn());
    expect(response.status).toBe(403);
  });

  test("the password in the last few minutes is", async () => {
    const session = await signedIn();
    const stepUp = (await grantStepUp({ id: USER.maya })).split(";")[0];
    const response = await registerOptions(`${session}; ${stepUp}`);
    expect(response.status, await response.clone().text()).toBe(200);
    expect(((await response.json()) as { challenge?: string }).challenge).toBeTruthy();
  });

  test("somebody else's password window does not count", async () => {
    const session = await signedIn();
    const stepUp = (await grantStepUp({ id: USER.priya })).split(";")[0];
    expect((await registerOptions(`${session}; ${stepUp}`)).status).toBe(403);
  });

  test("the vault role cannot read the table", async () => {
    const error = await refusal(() => asUser(USER.priya, (sql) => sql`select * from passkeys limit 1`));
    expect(error?.code).toBe("42501");
  });
});
