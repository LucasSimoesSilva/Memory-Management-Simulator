// Leitura e geracao dos arquivos de caso de teste (Importar / Exportar JSON)
import { buildContext, configToDraft, draftToConfig, validateSequence } from "./validation.js";

export const ALGORITHM_NAMES = { "first-fit": "First Fit", "best-fit": "Best Fit", "worst-fit": "Worst Fit" };
export const MODE_NAMES = { dynamic: "Partições variáveis", fixed: "Partições fixas" };

// Le o texto do arquivo e devolve { ok, config, meta, summary } ou { ok: false, errors }
export function parseCaseFile(text) {
    let data;
    try {
        data = JSON.parse(text);
    } catch {
        return { ok: false, errors: ["O arquivo não é um JSON válido. Confira vírgulas, aspas e chaves."] };
    }

    if (!data || typeof data !== "object" || Array.isArray(data)) {
        return { ok: false, errors: ["O arquivo precisa ter um objeto com a configuração do caso."] };
    }

    const errors = [];

    if (!Number.isInteger(data.totalMemory)) {
        errors.push("Falta a memória total (totalMemory).");
    }
    if (data.partitionType && !["dynamic", "fixed"].includes(data.partitionType)) {
        errors.push('partitionType precisa ser "dynamic" ou "fixed".');
    }
    if (data.partitionType === "fixed" && !Array.isArray(data.partitions)) {
        errors.push("Partições fixas precisam da lista de partições (partitions).");
    }
    if (data.algorithm && !ALGORITHM_NAMES[data.algorithm]) {
        errors.push('algorithm precisa ser "first-fit", "best-fit" ou "worst-fit".');
    }
    if (!Array.isArray(data.events) || data.events.length === 0) {
        errors.push("Falta a lista de eventos (events).");
    } else {
        data.events.forEach((event, i) => {
            const n = i + 1;
            if (!["allocate", "free", "compact"].includes(event.type)) {
                errors.push(`Evento ${n}: tipo inválido (use allocate, free ou compact).`);
            } else if (event.type !== "compact" && !event.process) {
                errors.push(`Evento ${n}: falta o processo.`);
            } else if (event.type === "allocate" && !(event.size > 0)) {
                errors.push(`Evento ${n}: falta o tamanho de ${event.process}.`);
            }
        });
    }

    if (errors.length > 0) {
        return { ok: false, errors };
    }

    // depois de ler, usa as mesmas regras do formulario da aba Configurar
    const draft = configToDraft(data);
    const context = buildContext(draft);
    const sequence = validateSequence(draft.events, context);

    if (!context.params.ok) {
        errors.push(context.params.errors.totalMemory);
    }
    sequence.rows.forEach((row) => {
        row.errors.forEach((msg) => errors.push(`Evento ${row.index}: ${msg}`));
    });

    const config = draftToConfig(draft);
    if (errors.length > 0 || !config) {
        if (errors.length === 0) {
            errors.push("A configuração do arquivo não pode ser usada.");
        }
        return { ok: false, errors };
    }

    return {
        ok: true,
        config,
        meta: { name: data.name || "", description: data.description || "", expected: data.expected || "" },
        summary: sequence.summary
    };
}

// Monta o texto do arquivo exportado (um evento por linha)
export function buildCaseFile(config, meta = {}) {
    const lines = ["{"];
    if (meta.name) lines.push(`  "name": ${JSON.stringify(meta.name)},`);
    if (meta.description) lines.push(`  "description": ${JSON.stringify(meta.description)},`);
    if (meta.expected) lines.push(`  "expected": ${JSON.stringify(meta.expected)},`);
    lines.push(`  "totalMemory": ${config.totalMemory},`);
    lines.push(`  "partitionType": "${config.partitionType}",`);
    if (config.partitionType === "fixed") {
        lines.push(`  "partitions": [${config.partitions.join(", ")}],`);
    }
    lines.push(`  "algorithm": "${config.algorithm}",`);
    lines.push('  "events": [');

    const events = config.events.map((event) => {
        if (event.type === "compact") return '    { "type": "compact" }';
        if (event.type === "free") return `    { "type": "free", "process": "${event.process}" }`;
        return `    { "type": "allocate", "process": "${event.process}", "size": ${event.size} }`;
    });
    lines.push(events.join(",\n"));
    lines.push("  ]");
    lines.push("}");
    return lines.join("\n") + "\n";
}

export function caseFileName(meta = {}) {
    const name = (meta.name || "memsim-caso")
        .normalize("NFD")
        .replace(/[̀-ͯ]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "");
    return `${name}.json`;
}
