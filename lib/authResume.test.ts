// Run with: deno test --allow-all lib/authResume.test.ts
//
// lib/authResume.ts has no imports, so Deno can test it directly. The shapes
// below mirror Clerk's SignUpResource (@clerk/clerk-expo 2.x useSignUp()).
//
// The bug (2026-11-27, Android): the code was sent, the user left the app to
// read the email, the app came back from a cold start, and the sign-in screen
// opened empty in 'login' mode. Clerk still held the unfinished sign-up, but
// nothing brought the code step back, so the user gave up.

import { assertEquals } from "jsr:@std/assert@1";
import { authFailProps, authModeSwitch, initialAuthMode, localCheck, pendingEmailSignUp } from "./authResume.ts";

const NOW = 1_800_000_000_000;

function waitingForCode(over: Record<string, unknown> = {}) {
  return {
    status: "missing_requirements",
    unverifiedFields: ["email_address"],
    emailAddress: "sam@example.com",
    firstName: "Sam",
    lastName: null,
    abandonAt: NOW + 60_000,
    verifications: { emailAddress: { status: "unverified", strategy: "email_code" } },
    ...over,
  };
}

Deno.test("a sign-up whose email code was sent comes back as the code step", () => {
  assertEquals(pendingEmailSignUp(waitingForCode(), NOW), { email: "sam@example.com", firstName: "Sam" });
});

Deno.test("an expired code still comes back, so Resend can send a new one", () => {
  const su = waitingForCode({ verifications: { emailAddress: { status: "expired", strategy: "email_code" } } });
  assertEquals(pendingEmailSignUp(su, NOW), { email: "sam@example.com", firstName: "Sam" });
});

Deno.test("nothing to resume: no sign-up, a finished one, or an abandoned one", () => {
  assertEquals(pendingEmailSignUp(null, NOW), null);
  assertEquals(pendingEmailSignUp(undefined, NOW), null);
  assertEquals(pendingEmailSignUp({ status: null }, NOW), null);
  assertEquals(pendingEmailSignUp(waitingForCode({ status: "complete" }), NOW), null);
  assertEquals(pendingEmailSignUp(waitingForCode({ status: "abandoned" }), NOW), null);
  // Clerk drops an unfinished sign-up at abandonAt.
  assertEquals(pendingEmailSignUp(waitingForCode({ abandonAt: NOW - 1 }), NOW), null);
});

Deno.test("only an email-code step resumes; a code was never sent, or the email is verified", () => {
  // signUp.create ran but prepareEmailAddressVerification never did.
  assertEquals(
    pendingEmailSignUp(waitingForCode({ verifications: { emailAddress: { status: null, strategy: null } } }), NOW),
    null,
  );
  // A Google/Apple sign-up in progress has no email code to type.
  assertEquals(
    pendingEmailSignUp(waitingForCode({ verifications: { emailAddress: { status: "unverified", strategy: "email_link" } } }), NOW),
    null,
  );
  assertEquals(pendingEmailSignUp(waitingForCode({ unverifiedFields: [] }), NOW), null);
  assertEquals(pendingEmailSignUp(waitingForCode({ emailAddress: null }), NOW), null);
});

Deno.test("Clerk errors keep their code as the reason, with Clerk's short message and status", () => {
  const err = { status: 422, errors: [{ code: "form_code_incorrect", message: "Incorrect code", longMessage: "Incorrect code" }], message: "Incorrect code" };
  assertEquals(authFailProps("verify", err), { method: "verify", reason: "form_code_incorrect", detail: "Incorrect code", status: 422 });
  // No message, no status: only the code.
  assertEquals(authFailProps("login", { errors: [{ code: "form_param_nil" }] }), { method: "login", reason: "form_param_nil" });
});

Deno.test("the app's own form checks are reason form_check, not unknown", () => {
  assertEquals(authFailProps("register", localCheck("Please enter your name")), {
    method: "register",
    reason: "form_check",
    detail: "Please enter your name",
  });
  assertEquals(authFailProps("login", localCheck("Enter your email")).reason, "form_check");
});

Deno.test("an error that is not Clerk's and not ours stays unknown, but always says what it was", () => {
  assertEquals(authFailProps("register", new TypeError("Network request failed")), {
    method: "register",
    reason: "unknown",
    detail: "Network request failed",
    error_name: "TypeError",
  });
  // Long or odd errors are cut short.
  assertEquals(authFailProps("login", new Error("x".repeat(300))).detail?.length, 120);
  // Nothing to read: the detail still names the kind of value thrown.
  assertEquals(authFailProps("login", {}), { method: "login", reason: "unknown", detail: "no message (object)" });
  assertEquals(authFailProps("login", null), { method: "login", reason: "unknown", detail: "no message (null)" });
  assertEquals(authFailProps("login", "boom"), { method: "login", reason: "unknown", detail: "boom" });
});

Deno.test("the screen opens on Sign up only when it is asked to", () => {
  assertEquals(initialAuthMode("register"), "register");
  assertEquals(initialAuthMode(["register"]), "register");
  assertEquals(initialAuthMode(undefined), "login");
  assertEquals(initialAuthMode("login"), "login");
  assertEquals(initialAuthMode("verify"), "login");
});

Deno.test("a wrong tab sends the person to the right one, email kept", () => {
  // Log in with an email that has no account: a new person on the wrong tab.
  const toRegister = authModeSwitch("login", "form_identifier_not_found");
  assertEquals(toRegister?.mode, "register");
  assertEquals(typeof toRegister?.hint, "string");
  // On Forgot it is more often a typo of a real account: stay and show the error.
  assertEquals(authModeSwitch("forgot", "form_identifier_not_found"), null);
  // Sign up with an email that already has an account.
  assertEquals(authModeSwitch("register", "form_identifier_exists")?.mode, "login");
  // Everything else stays where it is.
  assertEquals(authModeSwitch("login", "form_password_incorrect"), null);
  assertEquals(authModeSwitch("register", "form_identifier_not_found"), null);
  assertEquals(authModeSwitch("login", undefined), null);
});
