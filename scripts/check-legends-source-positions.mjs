import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";

const source = stripTypeScriptTypes(readFileSync(new URL("../lib/legendsScoring.ts", import.meta.url), "utf8"));
const { calculateHeatResults } = await import(`data:text/javascript;base64,${Buffer.from(source).toString("base64")}`);
const drivers = [1, 2, 4].map((position, index) => ({
  id: String(position), name: `Piloto ${position}`, bestTime: `1:00.${String(index * 100).padStart(3, "0")}`,
  order: index + 1, sourcePosition: position,
}));
const heat = { id: "check", title: "Check", date: "2026-12-02", type: "regular", drivers };
assert.deepEqual(calculateHeatResults({ ...heat, preserveSourcePositions: true }).map((row) => row.position), [1, 2, 4]);
assert.deepEqual(calculateHeatResults(heat).map((row) => row.position), [1, 2, 3]);
assert.deepEqual(calculateHeatResults({ ...heat, preserveSourcePositions: true, drivers: drivers.map((row) => ({ ...row, sourcePosition: 1 })) }).map((row) => row.position), [1, 2, 3]);
assert.deepEqual(calculateHeatResults({ ...heat, preserveSourcePositions: true }).map((row) => row.score), [10, 9.9, 9.8]);
