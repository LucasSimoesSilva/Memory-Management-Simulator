import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseCaseFile, buildCaseFile } from "../public/js/case-helper.js";
import { simulate } from "../src/algorithms.js";

function readCase(name) {
    return readFileSync(new URL(`../test-cases/functional-tests/${name}`, import.meta.url), "utf8");
}

function run(name) {
    const testCase = parseCaseFile(readCase(name));
    assert.equal(testCase.ok, true);
    return simulate(testCase.config, testCase.config.algorithm).metrics;
}

test("case 1 - first fit rejects P6", () => {
    const m = run("case1-first-fit.json");
    assert.deepEqual(m.rejectedProcesses, ["P6"]);
    assert.equal(m.finalMemoryUtilization, 77);
    assert.equal(m.externalFragmentation, 4.9);
});

test("case 2 - best fit rejects P7", () => {
    const m = run("case2-best-fit.json");
    assert.deepEqual(m.rejectedProcesses, ["P7"]);
    assert.equal(m.finalMemoryUtilization, 96);
});

test("case 3 - worst fit rejects P6", () => {
    const m = run("case3-worst-fit.json");
    assert.deepEqual(m.rejectedProcesses, ["P6"]);
    assert.equal(m.externalFragmentation, 34);
});

test("case 4 - after compaction P6 fits", () => {
    const m = run("case4-compaction.json");
    assert.deepEqual(m.rejectedProcesses, ["P7"]);
    assert.equal(m.externalFragmentation, 0);
});

test("case 5 - fixed partitions have internal fragmentation", () => {
    const m = run("case5-fixed-partitions.json");
    assert.deepEqual(m.rejectedProcesses, ["P6", "P7"]);
    assert.equal(m.internalFragmentation, 266);
});

test("case 6 - freeing neighbors merges free spaces", () => {
    const m = run("case6-merge-spaces.json");
    assert.deepEqual(m.rejectedProcesses, []);
});

test("Invalid files are rejected", () => {
    for (const name of ["error-broken-json.json", "error-missing-size.json", "error-free-without-allocate.json"]) {
        assert.equal(parseCaseFile(readCase(name)).ok, false, name);
    }
});

test("Exporting and importing again yields the same configuration", () => {
    const testCase = parseCaseFile(readCase("case5-fixed-partitions.json"));
    const reimported = parseCaseFile(buildCaseFile(testCase.config, testCase.meta));
    assert.deepEqual(reimported.config, testCase.config);
});