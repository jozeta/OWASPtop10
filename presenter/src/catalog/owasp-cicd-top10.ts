// The OWASP Top 10 CI/CD Security Risks lab's categories. Some of its lessons are the other labs' own, cross-listed by
// id (each lesson keeps one home); a lesson whose home is a CI/CD category lives in content/<id>/ and is named in its
// category's `lessons` too. A category with none shows "Coming soon". Names and slugs as the OWASP project's pages
// write them; the id is the label (CICD-SEC-4), as OWASP writes it.
import type { Category } from "./labs.ts";

const BASE = "https://owasp.org/www-project-top-10-ci-cd-security-risks/";

function category(n: number, name: string, slug: string, icon: string, summary: string, lessons: readonly string[]): Category {
  return { id: `CICD-SEC-${n}`, name, summary, infoUrl: `${BASE}${slug}`, icon, lessons };
}

export const OWASP_CICD_CATEGORIES: readonly Category[] = [
  category(1, "Insufficient Flow Control Mechanisms", "CICD-SEC-01-Insufficient-Flow-Control-Mechanisms", "a01", "Code or artifacts reach production without the review or approval the pipeline is meant to require.", ["release-tag-bypass"]),
  category(2, "Inadequate Identity and Access Management", "CICD-SEC-02-Inadequate-Identity-And-Access-Management", "a07", "Accounts and tokens on the source and build systems outlive their owners or hold more access than they need.", ["stale-contractor-token"]),
  category(3, "Dependency Chain Abuse", "CICD-SEC-03-Dependency-Chain-Abuse", "a06", "A build fetches packages in a way that lets an attacker's package take the place of the intended one.", ["dependency-confusion"]),
  category(4, "Poisoned Pipeline Execution (PPE)", "CICD-SEC-04-Poisoned-Pipeline-Execution", "a03", "Someone who can push code changes the commands the pipeline runs, and with them its secrets.", ["poisoned-pipeline"]),
  category(5, "Insufficient PBAC (Pipeline-Based Access Controls)", "CICD-SEC-05-Insufficient-PBAC", "a01", "Code running in a pipeline reaches more systems, secrets and permissions than its job needs.", []),
  category(6, "Insufficient Credential Hygiene", "CICD-SEC-06-Insufficient-Credential-Hygiene", "a02", "Secrets end up in code, history, logs or images where anyone with access to them can read them.", ["exposed-git"]),
  category(7, "Insecure System Configuration", "CICD-SEC-07-Insecure-System-Configuration", "a05", "Build servers, source control and registries run with unsafe defaults, old versions or open access.", []),
  category(8, "Ungoverned Usage of 3rd Party Services", "CICD-SEC-08-Ungoverned-Usage-of-3rd-Party-Services", "a08", "Third-party apps and integrations are granted access to the pipeline without anyone checking or limiting it.", []),
  category(9, "Improper Artifact Integrity Validation", "CICD-SEC-09-Improper-Artifact-Integrity-Validation", "a08", "Code and artifacts are shipped or installed without checking who made them or whether they were altered.", ["unsigned-update"]),
  category(10, "Insufficient Logging and Visibility", "CICD-SEC-10-Insufficient-Logging-And-Visibility", "a09", "Changes to code, pipelines and permissions leave no record anyone reads, so an attack goes unnoticed.", ["history-rewrite-unlogged"]),
];
