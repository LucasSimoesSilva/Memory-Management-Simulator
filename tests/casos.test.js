import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseCaseFile, buildCaseFile } from "../public/js/case-file.js";
import { simulate } from "../src/algorithms.js";

function lerCaso(nome) {
    return readFileSync(new URL(`../casos-de-teste/${nome}`, import.meta.url), "utf8");
}

function rodar(nome) {
    const caso = parseCaseFile(lerCaso(nome));
    assert.equal(caso.ok, true);
    return simulate(caso.config, caso.config.algorithm).metrics;
}

test("caso 1 - first fit recusa o P6", () => {
    const m = rodar("caso1-first-fit.json");
    assert.deepEqual(m.rejectedProcesses, ["P6"]);
    assert.equal(m.finalMemoryUtilization, 77);
    assert.equal(m.externalFragmentation, 4.9);
});

test("caso 2 - best fit recusa o P7", () => {
    const m = rodar("caso2-best-fit.json");
    assert.deepEqual(m.rejectedProcesses, ["P7"]);
    assert.equal(m.finalMemoryUtilization, 96);
});

test("caso 3 - worst fit recusa o P6", () => {
    const m = rodar("caso3-worst-fit.json");
    assert.deepEqual(m.rejectedProcesses, ["P6"]);
    assert.equal(m.externalFragmentation, 34);
});

test("caso 4 - depois de compactar o P6 entra", () => {
    const m = rodar("caso4-compactacao.json");
    assert.deepEqual(m.rejectedProcesses, ["P7"]);
    assert.equal(m.externalFragmentation, 0);
});

test("caso 5 - particoes fixas tem fragmentacao interna", () => {
    const m = rodar("caso5-particoes-fixas.json");
    assert.deepEqual(m.rejectedProcesses, ["P6", "P7"]);
    assert.equal(m.internalFragmentation, 266);
});

test("caso 6 - liberar vizinhos junta os espacos", () => {
    const m = rodar("caso6-juntar-espacos.json");
    assert.deepEqual(m.rejectedProcesses, []);
});

test("arquivos com erro sao recusados", () => {
    for (const nome of ["erro-json-quebrado.json", "erro-sem-tamanho.json", "erro-liberar-sem-alocar.json"]) {
        assert.equal(parseCaseFile(lerCaso(nome)).ok, false, nome);
    }
});

test("exportar e importar de novo da a mesma configuracao", () => {
    const caso = parseCaseFile(lerCaso("caso5-particoes-fixas.json"));
    const denovo = parseCaseFile(buildCaseFile(caso.config, caso.meta));
    assert.deepEqual(denovo.config, caso.config);
});
