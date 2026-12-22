// The snapshot the hand-derived tests run on. Snapshots never change once built, so a later data pull, which can move
// any rate, cannot break these expectations; tests/latest.test.js checks the newest snapshot instead.
// EVTN_TEST_SNAPSHOT=<id> runs them on another snapshot.
"use strict";
const path = require("node:path");
const id = process.env.EVTN_TEST_SNAPSHOT || "2026.12.22-r1";
module.exports = require(path.join(__dirname, "..", "data", "snapshots", id, "snapshot.json"));
