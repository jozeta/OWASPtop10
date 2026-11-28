// Fixed: the profile API reads exactly the three fields a customer may change (an allowlist, a DTO),
// checks each, refuses any other key whatever its case, and runs one constant UPDATE keyed on the
// session's customer. The role is not something a profile update can name.
import { traceDbError, traceSql } from "../../trace.ts";
import type { ModeFactory } from "../index.ts";
import { PROFILE_MESSAGES, profileRouter } from "./profile.ts";

const UPDATE_SQL = "UPDATE customers SET full_name = $1, email = $2, city = $3 WHERE id = $4";
const ALLOWED = new Set(["full_name", "email", "city"]);

/** A string of 1 to `max` characters, or undefined. */
const text = (v: unknown, max: number): string | undefined => (typeof v === "string" && v.length >= 1 && v.length <= max ? v : undefined);

export const fixed: ModeFactory = (deps) =>
  profileRouter(deps, async (d, user, body) => {
    const unexpected = Object.keys(body).find((k) => !ALLOWED.has(k));
    if (unexpected !== undefined) return { status: 400, error: `Unexpected field: ${unexpected}.` };
    const fullName = text(body["full_name"], 96);
    if (fullName === undefined) return { status: 400, error: "Enter your name (at most 96 characters)." };
    const email = text(body["email"], 128);
    if (email === undefined || !/^[^@\s]+@[^@\s]+$/.test(email)) return { status: 400, error: "Enter an email address (at most 128 characters)." };
    const city = text(body["city"], 64);
    if (city === undefined) return { status: 400, error: "Enter your city (at most 64 characters)." };
    const params = [fullName, email, city, user.id];
    traceSql(d, UPDATE_SQL, params);
    try {
      await d.db.query(UPDATE_SQL, params);
      return { ok: true };
    } catch (err) {
      traceDbError(d, err);
      return { status: 400, error: PROFILE_MESSAGES.failed };
    }
  });
