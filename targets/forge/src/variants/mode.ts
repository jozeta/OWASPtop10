// The interface every CI/CD lesson's mode file implements (rulings S-3, P-F4), and the defaults a mode leaves out.
import { createHash, timingSafeEqual } from "node:crypto";

export const MODES = ["vulnerable", "naive", "fixed"] as const;
export type Mode = (typeof MODES)[number];
export const isMode = (m: string): m is Mode => (MODES as readonly string[]).includes(m);

/** Who a request is: an account of the lesson's, and how it signed in. */
export interface Actor {
  name: string;
  via: "password" | "token";
}

export interface Allow {
  allow: true;
}
export interface Refuse {
  allow: false;
  /** One line the pusher sees (git prints it as `! [remote rejected] <ref> (<reason>)` or `remote: <reason>`). */
  reason: string;
}
export const ALLOW: Allow = { allow: true };
export const refuse = (reason: string): Refuse => ({ allow: false, reason });

/**
 * Whether two secrets (a password, a token) are the same, in constant time: their SHA-256 digests are compared, so
 * neither the content nor the length shows in the time it takes.
 */
export function sameSecret(given: string, expected: string): boolean {
  const digest = (s: string) => createHash("sha256").update(s, "utf8").digest();
  return timingSafeEqual(digest(given), digest(expected));
}

/** All zeros: git's "no object" (a created ref's old value, a deleted ref's new one). */
export const ZERO_SHA = "0".repeat(40);

/** One ref a push asks to change, before anything is applied (the pack is not unpacked yet). */
export interface RefCommand {
  ref: string;
  old: string;
  new: string;
  kind: "create" | "update" | "delete";
}

/** A ref the push did change, once it is applied: `fastForward` is true for an update whose old value is an ancestor of its new one. */
export interface RefUpdate extends RefCommand {
  fastForward: boolean;
}

/** What a pipeline or deploy decision is about: one ref a push set (never a delete). */
export interface PushEvent {
  lesson: string;
  mode: Mode;
  actor: Actor;
  ref: string;
  sha: string;
  /** A push of a branch other than main: its pull request's build. */
  isPull: boolean;
}

/** Which `.nordvik-ci.json` a pipeline runs: the pushed commit's own, main's, or none (no pipeline). */
export type PipelineChoice = { from: "pushed" | "main" } | null;

/** The repository as a policy may read it. */
export interface RepoView {
  /** Every ref, by full name (`refs/heads/main`, `refs/tags/…`) → sha. */
  refs(): Promise<Record<string, string>>;
  /** Whether commit `a` is an ancestor of (or the same as) commit `b`; false when either is unknown. */
  isAncestor(a: string, b: string): Promise<boolean>;
}

export interface ForgeContext {
  lesson: string;
  mode: Mode;
  /** The signed-in account, or null where no one signed in (the deploy API's token call). */
  actor: Actor | null;
  repo: RepoView;
  /** main's last value: its sha now, or the one it had before it was deleted; null when it never existed. */
  lastMain: string | null;
}

/** The audit log of one lesson's mode (Nordvik Ops · Logs): the plumbing formats, escapes and bounds every line. */
export interface AuditLog {
  info(component: string, message: string): void;
  warn(component: string, message: string): void;
  alert(title: string, detail: string): void;
}

type Maybe<T> = T | Promise<T>;

export interface ForgeMode {
  /** A sign-in (HTTP Basic on git and the API): an Actor, null for wrong credentials (401), or a refusal shown to the user (403). */
  authenticate(user: string, secret: string, ctx: Omit<ForgeContext, "actor">): Maybe<Actor | Refuse | null>;
  /** Whether `actor` may make this change; one refusal refuses the whole push. */
  mayPush(actor: Actor, update: RefCommand, ctx: ForgeContext): Maybe<Allow | Refuse>;
  /** Which pipeline file a push's build runs (Task 3 runs it). */
  pipelineFor(event: PushEvent, ctx: ForgeContext): Maybe<PipelineChoice>;
  /** The names of the secrets the build gets (the forge holds their values, P-F1). */
  secretsFor(event: PushEvent, ctx: ForgeContext): Maybe<string[]>;
  /** Whether a successful build of this push deploys to production. */
  deploysOn(event: PushEvent, ctx: ForgeContext): Maybe<boolean>;
  /** The release job's deploy API (`POST /api/<lesson>/<mode>/deploy`, Bearer token): may this token deploy `ref`? */
  mayDeploy(token: string, ref: string, ctx: ForgeContext): Maybe<Allow | Refuse>;
  /** What the audit log records for one applied ref update. */
  audit(update: RefUpdate, log: AuditLog, ctx: ForgeContext): Maybe<void>;
}

/**
 * A mode from only the methods its lesson decides; the rest are the defaults: any push allowed, main's pipeline file,
 * no secrets, no deploy, no deploy token accepted, nothing audited.
 */
export function defineMode(m: Pick<ForgeMode, "authenticate"> & Partial<ForgeMode>): ForgeMode {
  return {
    mayPush: () => ALLOW,
    pipelineFor: () => ({ from: "main" }),
    secretsFor: () => [],
    deploysOn: () => false,
    mayDeploy: () => refuse("This token can't deploy."),
    audit: () => undefined,
    ...m,
  };
}
