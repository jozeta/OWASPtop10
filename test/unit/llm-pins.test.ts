import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// The LLM lab's model is pinned (plan Global Constraints, rulings S-4 and P-F15): the gate's 5/5 results hold for this
// llama.cpp build and these weights only, so any change re-runs the gate. The image is pinned in the Dockerfile by its
// multi-arch index digest (compose has build: only), the weights by their SHA-256 in SHA256SUMS, and Dependabot never
// proposes a bump.

const root = new URL("../../", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), "utf8");

const IMAGE = "ghcr.io/ggml-org/llama.cpp:server-b13258@sha256:9547102e04ebb17443c8251ee0dd7fddfe4ecfe5a770d8a8dfba6ad12abc84b0";
const WEIGHTS = "qwen2.5-1.5b-instruct-q4_k_m.gguf";
const SHA = "6a1a2eb6d15622bf3c96857206351ba97e1af16c30d7a74ee38970e434e9407e";
const LLM_FLAGS = ["--host", "10.73.0.10", "--port", "8080", "--jinja", "-c", "4096", "-np", "1", "-t", "4", "--temp", "0", "--seed", "42", "-n", "400", "--no-slots", "--no-webui", "-m", `/models/${WEIGHTS}`];

test("targets/llm/Dockerfile: every FROM is the pinned llama.cpp server-b13258 index digest", () => {
  const froms = [...read("targets/llm/Dockerfile").matchAll(/^FROM\s+(\S+)(?:\s+AS\s+(\S+))?$/gm)].map((m) => m[1]);
  assert.ok(froms.length >= 2, "a weights stage and the final stage");
  for (const f of froms) assert.equal(f, IMAGE);
});

test("the weights come from a discarded stage, checked by sha256sum -c --strict, and only the file reaches /models", () => {
  const file = read("targets/llm/Dockerfile");
  assert.match(file, /sha256sum -c --strict/);
  assert.match(file, /curl -fL/);
  const copies = [...file.matchAll(/^COPY\s+(.+)$/gm)].map((m) => m[1]);
  assert.deepEqual(copies, ["targets/llm/SHA256SUMS /weights/SHA256SUMS", `--from=weights --chmod=0444 /weights/${WEIGHTS} /models/${WEIGHTS}`]);
  assert.match(file, /^USER 65534:65534$/m);
});

test("SHA256SUMS: the weights' hash, the Qwen repo's resolve URL and a byte-identical mirror", () => {
  const lines = read("targets/llm/SHA256SUMS").split("\n").filter((l) => /^# (url|mirror):/.test(l) || (l !== "" && !l.startsWith("#")));
  assert.deepEqual(lines, [
    `# url: https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/resolve/main/${WEIGHTS}`,
    `# mirror: https://modelscope.cn/models/Qwen/Qwen2.5-1.5B-Instruct-GGUF/resolve/master/${WEIGHTS}`,
    `${SHA}  ${WEIGHTS}`,
  ]);
});

test("compose builds llm from its Dockerfile with no image: line, and runs exactly the gate's flags", () => {
  const compose = read("docker-compose.yml");
  const block = compose.split(/\n(?= {2}[a-z][a-z0-9_-]*:\n)/).find((b) => b.startsWith("  llm:\n"));
  assert.ok(block, "an llm service");
  assert.doesNotMatch(block, /^\s+image:/m, "build: only (P-F15)");
  assert.match(block, /dockerfile: targets\/llm\/Dockerfile/);
  const command = /^\s+command: (\[.*\])$/m.exec(block)?.[1];
  assert.ok(command, "a one-line command");
  assert.deepEqual(JSON.parse(command), LLM_FLAGS);
  // The server's own bounds (CR-7): -n 400 caps any request at the clients' largest max_tokens, --no-slots turns off
  // the slots endpoint, and cpus: 4 keeps one generation from taking the host.
  assert.match(block, /^ {4}cpus: 4$/m);
});

test("Dependabot ignores the llama.cpp image, and .claude-standards says why", () => {
  const dependabot = read(".github/dependabot.yml");
  const entry = dependabot.split(/\n(?= {2}- package-ecosystem:)/).find((e) => /directory: \/targets\/llm\b/.test(e));
  assert.ok(entry, "a docker entry for /targets/llm");
  assert.match(entry, /package-ecosystem: docker/);
  assert.match(entry, /dependency-name: "ghcr\.io\/ggml-org\/llama\.cpp"/);
  assert.doesNotMatch(dependabot.replace(entry, ""), /\/targets\/llm\b/, "no other entry watches it");
  assert.match(read(".claude-standards"), /ghcr\.io\/ggml-org\/llama\.cpp/);
});
