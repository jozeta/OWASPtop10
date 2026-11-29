// The cloud metadata service of the instance the fetch worker runs on: 169.254.169.254 (alias
// instance-data) on its own link-local network `imds`, which only the worker joins (R2). IMDSv1-style:
// plain GETs, no session token, plain-text answers, as the original EC2 endpoint. The role's
// credentials are fake and obviously so. Ordinary code: the flaw is in whatever fetches it.
import { standIn } from "./standin.ts";

const ROLE = "nordvik-fetch-worker";

const CREDENTIALS = JSON.stringify(
  {
    Code: "Success",
    Type: "AWS-HMAC",
    AccessKeyId: "DEMO-ACCESS-KEY-NOT-REAL", // secret-scan:allow
    SecretAccessKey: "DEMO-SECRET-KEY-NOT-REAL", // secret-scan:allow
    Token: "DEMO-SESSION-TOKEN-NOT-REAL", // secret-scan:allow
    Expiration: "2030-01-01T00:00:00Z",
  },
  null,
  2,
);

/** Exact path → plain-text answer. A directory answers with or without its trailing slash, as EC2 does. */
const PATHS = new Map<string, string>();
const dir = (path: string, body: string) => {
  PATHS.set(path, body);
  PATHS.set(path.replace(/\/$/, ""), body);
};
dir("/latest/meta-data/", ["iam/", "instance-id", "local-ipv4"].join("\n"));
PATHS.set("/latest/meta-data/instance-id", "i-0nordvikfetch01");
PATHS.set("/latest/meta-data/local-ipv4", "10.69.0.10");
dir("/latest/meta-data/iam/", "security-credentials/");
dir("/latest/meta-data/iam/security-credentials/", ROLE);
PATHS.set(`/latest/meta-data/iam/security-credentials/${ROLE}`, CREDENTIALS);

const { app, start } = standIn("metadata");

app.use((req, res, next) => {
  const body = req.method === "GET" || req.method === "HEAD" ? PATHS.get(req.path) : undefined;
  if (body === undefined) return next();
  res.type("text/plain").send(body);
});

start();
