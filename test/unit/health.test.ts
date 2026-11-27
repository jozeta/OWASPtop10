import { test } from "node:test";
import assert from "node:assert/strict";
import { checkServices } from "../../presenter/src/health.ts";
import { loadConfig } from "../../presenter/src/config.ts";
import { ROOT_PACKAGE_JSON } from "../helpers/presenter.ts";

const services = loadConfig({}, ROOT_PACKAGE_JSON).services;

test("checkServices maps ok, failing and unreachable services", async () => {
  const fake = (async (url: string) => {
    if (url.includes("shop")) return new Response("ok");
    if (url.includes("portal")) return new Response("no", { status: 503 });
    throw new Error("unreachable");
  }) as unknown as typeof fetch;
  assert.deepEqual(await checkServices(services, fake), { shop: true, portal: false, intranet: false });
});

test("checkServices gives up on a hanging service after the timeout", async () => {
  const hang = ((_url: string, init?: RequestInit) =>
    new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
    })) as unknown as typeof fetch;
  assert.deepEqual(await checkServices(services, hang, 30), { shop: false, portal: false, intranet: false });
});
