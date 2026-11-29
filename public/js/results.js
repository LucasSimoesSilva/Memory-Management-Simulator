import {
    ALGORITHM_LABELS,
    appState,
    getApiConfig,
    getConfigHash,
    getProcessColor,
    hasValidConfig,
    saveSimulationResults,
    setSimulationSession
} from "./state.js";
import { getActiveTab, switchTab } from "./tabs.js";

const OUTCOME_LABELS = {
    allocated: "Alocado",
    freed: "Liberado",
    refused: "Recusado",
    compacted: "Compactado",
    rejected: "Rejeitado",
    skipped: "Ignorado"
};

const el = {};

let latestBundle = null; // { trail, fixedComparison, withoutCompaction }
let requestToken = 0;

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

function escapeHtml(text) {
    const div = document.createElement("div");
    div.textContent = String(text ?? "");
    return div.innerHTML;
}

function formatPercent(value) {
    return `${Number(value ?? 0).toFixed(1).replace(".", ",")}%`;
}

function currentAlgorithm() {
    return appState.config?.algorithm && ALGORITHM_LABELS[appState.config.algorithm]
        ? appState.config.algorithm
        : "first-fit";
}

function restartAnimation(node, className) {
    if (!node) return;
    node.classList.remove(className);
    void node.offsetWidth;
    node.classList.add(className);
}

/**
 * Builds proportional fixed partitions matching the Figma reference (100, 200, 256, 340 for 896 KB)
 * or scales them proportionally to any configured totalMemory.
 */
function buildDefaultFixedPartitions(totalMemory) {
    const total = Number(totalMemory) || 896;
    if (total === 896) {
        return [100, 200, 256, 340];
    }
    const ratios = [100 / 896, 200 / 896, 256 / 896, 340 / 896];
    const parts = ratios.map((r) => Math.max(1, Math.round(total * r)));
    const diff = total - parts.reduce((acc, v) => acc + v, 0);
    parts[parts.length - 1] = Math.max(1, parts[parts.length - 1] + diff);
    return parts;
}

function formatEventDescription(step) {
    const ev = step.event ?? {};
    if (ev.type === "compact") return "Compactar memória";
    if (ev.type === "free") return `Liberar ${ev.process}`;
    return ev.source === "queue"
        ? `Alocar ${ev.process} da fila (${ev.size} KB)`
        : `Alocar ${ev.process} (${ev.size} KB)`;
}

function formatStepAddresses(step) {
    const ev = step.event ?? {};
    if (step.outcome === "allocated" && step.affected) {
        return `${step.affected.start}-${step.affected.start + Number(ev.size ?? 0)}`;
    }
    if (step.outcome === "freed" && step.affected) {
        const hole = step.blocks?.find((b) => b.isFree && b.start <= step.affected.start && b.end > step.affected.start);
        return hole ? `${hole.start}-${hole.end}` : String(step.affected.start);
    }
    if (step.outcome === "compacted") {
        if (Array.isArray(step.moved) && step.moved.length > 0) {
            return step.moved
                .map((m) => {
                    const blk = step.blocks?.find((b) => b.process === m.process);
                    const end = blk ? blk.end : m.to;
                    return `${m.process}: ${m.to}-${end}`;
                })
                .join(" · ");
        }
        return "Sem deslocamentos";
    }
    return "—";
}

/* ------------------------------------------------------------------ */
/* Data resolution & API fetch                                         */
/* ------------------------------------------------------------------ */

async function fetchSimulation(configPayload, algorithms) {
    const response = await fetch("/api/simulate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ config: configPayload, algorithms })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
        throw new Error(data?.error || "Erro ao calcular resultados no servidor.");
    }
    return data;
}

/**
 * Resolves the active trail if a simulation has been executed (either via Simulate tab reaching the end,
 * or cached in resultsCache, or triggered directly from Results).
 */
async function syncResultsData({ forceExecute = false } = {}) {
    if (!hasValidConfig(appState.config)) {
        latestBundle = null;
        renderEmptyState({ canRunNow: false });
        return;
    }

    const configHash = getConfigHash(appState.config);
    const alg = currentAlgorithm();
    const session = appState.simulationSession;

    // Check if simulation was executed to the final event or cached
    const sessionCompleted =
        session &&
        session.configHash === configHash &&
        session.algorithm === alg &&
        Array.isArray(session.original?.steps) &&
        session.cursor >= session.original.steps.length &&
        session.original.steps.length > 0;

    let mainResult = sessionCompleted ? session.original : appState.resultsCache?.[alg] ?? null;

    if (!mainResult && !forceExecute) {
        latestBundle = null;
        renderEmptyState({ canRunNow: true });
        return;
    }

    const token = ++requestToken;
    el.section.setAttribute("aria-busy", "true");

    try {
        const apiCfg = getApiConfig(appState.config);

        if (!mainResult) {
            const payload = await fetchSimulation(apiCfg, [alg]);
            if (token !== requestToken) return;
            mainResult = payload[alg];
            saveSimulationResults(payload);
            setSimulationSession({
                configHash,
                algorithm: alg,
                original: {
                    initial: mainResult.initial,
                    steps: mainResult.steps,
                    partitionType: mainResult.partitionType
                },
                cursor: mainResult.steps.length,
                speed: 1
            });
        }

        // Ensure we have full blocks + metrics even when coming from Simulate's trimmed session
        const lastStep = mainResult.steps[mainResult.steps.length - 1];
        const finalBlocks = mainResult.blocks ?? lastStep?.blocks ?? mainResult.initial.blocks;
        const finalMetrics = mainResult.metrics ?? buildMetricsFromTrail(mainResult, appState.config);

        const trail = {
            ...mainResult,
            blocks: finalBlocks,
            metrics: finalMetrics
        };

        // 1. If compaction exists in dynamic mode, simulate baseline without compaction
        const hasCompaction =
            appState.config.partitionType !== "fixed" &&
            appState.config.events.some((ev) => ev.type === "compact");

        let withoutCompaction = null;
        if (hasCompaction) {
            const noCompactEvents = apiCfg.events.filter((ev) => ev.type !== "compact");
            if (noCompactEvents.length > 0) {
                const noCompactCfg = { ...apiCfg, events: noCompactEvents };
                const noCompactPayload = await fetchSimulation(noCompactCfg, [alg]);
                if (token !== requestToken) return;
                withoutCompaction = noCompactPayload[alg];
            }
        }

        // 2. Cross-mode comparison: same workload in fixed partitions (First Fit)
        let fixedComparison = null;
        if (appState.config.partitionType !== "fixed") {
            const fixedPartitions = buildDefaultFixedPartitions(apiCfg.totalMemory);
            const fixedEvents = apiCfg.events.filter((ev) => ev.type !== "compact");
            if (fixedEvents.length > 0) {
                const fixedCfg = {
                    totalMemory: apiCfg.totalMemory,
                    partitionType: "fixed",
                    partitions: fixedPartitions,
                    events: fixedEvents
                };
                const fixedPayload = await fetchSimulation(fixedCfg, ["first-fit"]);
                if (token !== requestToken) return;
                fixedComparison = {
                    partitions: fixedPartitions,
                    result: fixedPayload["first-fit"]
                };
            }
        }

        latestBundle = { trail, withoutCompaction, fixedComparison };
        renderPopulatedState(latestBundle);
    } catch (error) {
        console.error("Failed to build results:", error);
        el.emptyBanner.classList.remove("hidden");
        el.emptyMessage.textContent = `Não foi possível carregar os resultados: ${error.message}`;
    } finally {
        if (token === requestToken) {
            el.section.removeAttribute("aria-busy");
        }
    }
}

function buildMetricsFromTrail(trail, config) {
    const lastStep = trail.steps[trail.steps.length - 1];
    const snapMetrics = lastStep ? lastStep.metrics : trail.initial.metrics;
    const allocEvents = config.events.filter((e) => e.type === "allocate");
    const totalProcesses = new Set(allocEvents.map((e) => e.process)).size;

    const allocatedSet = new Set();
    const rejectedSet = new Set();

    trail.steps.forEach((step) => {
        if (step.outcome === "allocated" && step.event?.process) {
            allocatedSet.add(step.event.process);
            rejectedSet.delete(step.event.process);
        } else if ((step.outcome === "refused" || step.outcome === "rejected") && step.event?.process) {
            if (!allocatedSet.has(step.event.process)) {
                rejectedSet.add(step.event.process);
            }
        }
    });

    return {
        allocatedProcesses: allocatedSet.size,
        totalProcesses,
        allocationRate: totalProcesses > 0 ? Math.round((allocatedSet.size / totalProcesses) * 1000) / 10 : 0,
        rejectedProcesses: [...rejectedSet],
        finalMemoryUtilization: snapMetrics.utilization,
        freeMemory: snapMetrics.freeMemory,
        largestHole: snapMetrics.largestHole,
        holeCount: snapMetrics.holeCount,
        externalFragmentation: snapMetrics.externalFragmentation,
        internalFragmentation: snapMetrics.internalFragmentation
    };
}

/* ------------------------------------------------------------------ */
/* Rendering                                                           */
/* ------------------------------------------------------------------ */

function renderEmptyState({ canRunNow }) {
    el.subtitle.textContent = hasValidConfig(appState.config)
        ? `${ALGORITHM_LABELS[currentAlgorithm()]} · ${appState.config.partitionType === "fixed" ? "Partições fixas" : "Partições variáveis"} · ${appState.config.events.length} eventos`
        : "Nenhuma simulação executada";

    el.btnExport.disabled = true;
    el.btnSecondary.textContent = "Configurar uma simulação";
    el.btnSecondary.dataset.goTab = "configure";

    el.emptyBanner.classList.remove("hidden");
    el.emptyMessage.textContent =
        "Nenhuma simulação foi executada ainda. Os números abaixo são preenchidos quando a simulação chega ao último evento.";
    el.btnRunNow.hidden = !canRunNow;

    // Reset 7 KPIs
    el.kpis.querySelectorAll(".res-kpi-card").forEach((card) => {
        card.classList.add("is-empty");
        card.classList.remove("is-success", "is-warning", "is-danger");
        card.querySelector(".res-kpi-value").textContent = "Aguardando simulação";
        card.querySelector(".res-kpi-sub").textContent = "--";
    });

    // Reset memory map
    el.memoryLegend.innerHTML = "";
    el.memoryEmpty.hidden = false;
    el.memoryMap.hidden = true;
    el.memoryNote.hidden = true;

    // Hide compaction card
    el.compactionCard.hidden = true;

    // Reset history
    el.historyBody.innerHTML = `
        <tr>
            <td colspan="6" class="empty-table-cell">Nenhum evento executado.</td>
        </tr>
    `;

    // Reset fixed comparison
    el.fixedCard.hidden = false;
    el.fixedNote.hidden = true;
    el.fixedEmpty.hidden = false;
    el.fixedContent.hidden = true;

    // Reset formulas
    [el.formulaUtil, el.formulaExt, el.formulaInt, el.formulaRate].forEach((node) => {
        node.textContent = "aparece após a simulação";
        node.classList.add("is-empty");
    });
}

function renderPopulatedState({ trail, withoutCompaction, fixedComparison }) {
    const config = appState.config;
    const alg = currentAlgorithm();
    const fixed = config.partitionType === "fixed";
    const metrics = trail.metrics;
    const blocks = trail.blocks;
    const totalMemory = Number(config.totalMemory) || 896;

    // Header
    el.subtitle.textContent = `${ALGORITHM_LABELS[alg]} · ${fixed ? "Partições fixas" : "Partições variáveis"} · ${config.events.length} eventos`;
    el.btnExport.disabled = false;
    el.btnSecondary.textContent = "Comparar com Best e Worst Fit";
    el.btnSecondary.dataset.goTab = "compare";
    el.emptyBanner.classList.add("hidden");

    renderKpis(metrics, blocks, totalMemory, fixed);
    renderFinalMemoryMap(blocks, metrics, totalMemory, fixed);
    renderCompactionCard(trail, withoutCompaction);
    renderHistoryTable(trail.steps);
    renderFixedComparisonCard(fixedComparison, Boolean(withoutCompaction), fixed);
    renderFormulas(metrics, blocks, totalMemory, fixed);
    updateSegmentSizes();
}

function setKpi(key, { label, value, sub, tone = "" }) {
    const card = el.kpis.querySelector(`[data-kpi="${key}"]`);
    if (!card) return;
    card.classList.remove("is-empty", "is-success", "is-warning", "is-danger");
    if (tone) card.classList.add(`is-${tone}`);
    if (label) card.querySelector(".res-kpi-label").textContent = label;
    card.querySelector(".res-kpi-value").textContent = value;
    card.querySelector(".res-kpi-sub").textContent = sub;
}

function renderKpis(metrics, blocks, totalMemory, fixed) {
    const rejected = Array.isArray(metrics.rejectedProcesses) ? metrics.rejectedProcesses : [];
    const usedMemory = blocks
        .filter((b) => !b.isFree && !b.isUnused)
        .reduce((acc, b) => acc + (b.used ?? b.size), 0);

    // Find range of largest hole
    const freeBlocks = blocks.filter((b) => b.isFree);
    const largestBlock = freeBlocks.reduce(
        (best, b) => (!best || b.size > best.size ? b : best),
        null
    );

    setKpi("allocated", {
        value: `${metrics.allocatedProcesses} de ${metrics.totalProcesses}`,
        sub: "pedidos de alocação",
        tone: metrics.allocatedProcesses === metrics.totalProcesses ? "success" : ""
    });

    const refusedDetails = rejected
        .map((pid) => {
            const ev = appState.config.events.find((e) => e.type === "allocate" && e.process === pid);
            return ev ? `${pid} (${ev.size} KB)` : pid;
        })
        .join(", ");

    setKpi("refused", {
        value: String(rejected.length),
        sub: rejected.length > 0 ? refusedDetails : "nenhum recusado",
        tone: rejected.length > 0 ? "warning" : "success"
    });

    setKpi("utilization", {
        value: formatPercent(metrics.finalMemoryUtilization),
        sub: `${Math.round(usedMemory)} de ${totalMemory} KB`
    });

    const holeWord = fixed
        ? metrics.holeCount === 1 ? "partição livre" : "partições livres"
        : metrics.holeCount === 1 ? "lacuna" : "lacunas";

    setKpi("freeMemory", {
        value: `${Math.round(metrics.freeMemory)} KB`,
        sub: `em ${metrics.holeCount} ${holeWord}`
    });

    setKpi("largestHole", {
        label: fixed ? "Maior partição livre" : "Maior lacuna",
        value: `${Math.round(metrics.largestHole)} KB`,
        sub: largestBlock ? `${largestBlock.start}-${largestBlock.end}` : "sem espaço livre"
    });

    setKpi("externalFrag", {
        value: fixed ? "0,0%" : formatPercent(metrics.externalFragmentation),
        sub: fixed ? "não se aplica" : "final de execução",
        tone: !fixed && Number(metrics.externalFragmentation) > 30 ? "warning" : ""
    });

    setKpi("internalFrag", {
        value: `${Math.round(metrics.internalFragmentation)} KB`,
        sub: fixed ? "partições fixas" : "partições variáveis",
        tone: fixed && Number(metrics.internalFragmentation) > 0 ? "warning" : ""
    });
}

function renderFinalMemoryMap(blocks, metrics, totalMemory, fixed) {
    el.memoryEmpty.hidden = true;
    el.memoryMap.hidden = false;

    const legendItems = [
        `<li><span class="res-swatch" style="--segment-color: var(--mem-indigo);"></span>Processo (cada um com sua cor)</li>`,
        `<li><span class="res-swatch res-swatch--free"></span>${fixed ? "Partição livre" : "Lacuna livre"}</li>`
    ];
    if (fixed) {
        legendItems.push(`<li><span class="res-swatch res-swatch--internal"></span>Fragmentação interna</li>`);
        if (blocks.some((b) => b.isUnused)) {
            legendItems.push(`<li><span class="res-swatch res-swatch--unused"></span>Não particionado</li>`);
        }
    }
    el.memoryLegend.innerHTML = legendItems.join("");

    el.memoryBar.innerHTML = blocks
        .map((block) => {
            const classes = ["memory-segment"];
            const styles = [`--size: ${block.size}`];
            const name = block.isUnused ? "Não particionado" : block.isFree ? "Livre" : block.process;

            if (block.isFree) {
                classes.push("is-free");
            } else if (block.isUnused) {
                classes.push("is-unused");
            } else {
                styles.push(`--segment-color: ${getProcessColor(block.process, appState.config)}`);
            }

            if (fixed && block.partition) {
                classes.push("is-partition");
                if (!block.isFree && block.used != null) {
                    styles.push(`--used: ${((block.used / block.size) * 100).toFixed(2)}%`);
                }
            }

            const sizeText = fixed && block.used != null ? `${block.used} / ${block.size} KB` : `${block.size} KB`;
            const title = `${name} — ${sizeText} (${block.start}–${block.end})`;

            return `
                <div class="${classes.join(" ")}" style="${styles.join("; ")}" title="${escapeHtml(title)}">
                    ${fixed && block.partition ? `<span class="res-seg-part">Partição ${block.partition}</span>` : ""}
                    <strong>${escapeHtml(name)}</strong>
                    <span class="res-seg-size">${escapeHtml(sizeText)}</span>
                    <span class="res-seg-range">${block.start}-${block.end}</span>
                </div>
            `;
        })
        .join("");

    const ticks = [0, 0.25, 0.5, 0.75].map((f) => String(Math.round(totalMemory * f)));
    ticks.push(`${totalMemory} KB`);
    el.memoryRuler.innerHTML = ticks.map((t) => `<span>${t}</span>`).join("");

    // Diagnostic note below memory map
    const notes = [];
    const tinyHoles = blocks.filter((b) => b.isFree && b.size <= 32);
    if (!fixed && tinyHoles.length > 0) {
        const h = tinyHoles[0];
        notes.push(`A lacuna de ${h.size} KB (${h.start}–${h.end}) é pequena para cargas maiores e tende a gerar fragmentação externa.`);
    }
    if (Array.isArray(metrics.rejectedProcesses) && metrics.rejectedProcesses.length > 0) {
        notes.push(`${metrics.rejectedProcesses.join(", ")} terminou a execução sem alocação (na fila de espera ou rejeitado).`);
    }
    if (notes.length === 0) {
        notes.push("Todos os processos solicitados foram atendidos com sucesso dentro da área disponível.");
    }

    el.memoryNote.textContent = notes.join(" ");
    el.memoryNote.hidden = false;
}

function renderCompactionCard(trail, withoutCompaction) {
    if (!withoutCompaction) {
        el.compactionCard.hidden = true;
        return;
    }

    el.compactionCard.hidden = false;
    const withM = trail.metrics;
    const withoutM = withoutCompaction.metrics;

    // Total bytes moved across all compaction steps
    const movedBytes = trail.steps.reduce((acc, step) => {
        if (step.outcome !== "compacted" || !Array.isArray(step.moved)) return acc;
        return (
            acc +
            step.moved.reduce((sum, move) => {
                const blk = step.blocks?.find((b) => b.process === move.process);
                return sum + (blk ? blk.size : Math.abs(move.to - move.from));
            }, 0)
        );
    }, 0);

    const fmtRejected = (list) => {
        if (!Array.isArray(list) || list.length === 0) return "Nenhum";
        return list
            .map((pid) => {
                const ev = appState.config.events.find((e) => e.type === "allocate" && e.process === pid);
                return ev ? `${pid} (${ev.size} KB)` : pid;
            })
            .join(", ");
    };

    const withoutRej = fmtRejected(withoutM.rejectedProcesses);
    const withRej = fmtRejected(withM.rejectedProcesses);

    el.compactionSummary.textContent =
        `Sem compactação, ${withoutRej} ficava de fora. Após compactar (${movedBytes} KB movidos na memória), ` +
        `a utilização passou de ${formatPercent(withoutM.finalMemoryUtilization)} para ${formatPercent(withM.finalMemoryUtilization)}.`;

    const rows = [
        { label: "Processo recusado", before: withoutRej, after: withRej },
        {
            label: "Utilização final",
            before: formatPercent(withoutM.finalMemoryUtilization),
            after: formatPercent(withM.finalMemoryUtilization),
            afterClass: withM.finalMemoryUtilization >= withoutM.finalMemoryUtilization ? "res-cmp-highlight" : ""
        },
        {
            label: "Memória livre",
            before: `${Math.round(withoutM.freeMemory)} KB`,
            after: `${Math.round(withM.freeMemory)} KB`
        },
        {
            label: "Maior lacuna",
            before: `${Math.round(withoutM.largestHole)} KB`,
            after: `${Math.round(withM.largestHole)} KB`
        },
        {
            label: "Nº de lacunas",
            before: String(withoutM.holeCount),
            after: String(withM.holeCount)
        },
        {
            label: "Fragmentação externa",
            before: formatPercent(withoutM.externalFragmentation),
            after: formatPercent(withM.externalFragmentation)
        },
        {
            label: "Memória movida",
            before: "0 KB",
            after: `${movedBytes} KB`,
            afterClass: movedBytes > 0 ? "res-cmp-warn" : ""
        }
    ];

    el.compactionBody.innerHTML = rows
        .map(
            (r) => `
            <tr>
                <td>${escapeHtml(r.label)}</td>
                <td>${escapeHtml(r.before)}</td>
                <td class="${r.afterClass ?? ""}">${escapeHtml(r.after)}</td>
            </tr>
        `
        )
        .join("");
}

function renderHistoryTable(steps) {
    if (!Array.isArray(steps) || steps.length === 0) {
        el.historyBody.innerHTML = `
            <tr>
                <td colspan="6" class="empty-table-cell">Nenhum evento executado.</td>
            </tr>
        `;
        return;
    }

    el.historyBody.innerHTML = steps
        .map((step) => {
            const statusText = OUTCOME_LABELS[step.outcome] ?? step.outcome;
            const addresses = formatStepAddresses(step);
            const freeAfter = `${Math.round(step.metrics?.freeMemory ?? 0)} KB`;
            const largestHole = `${Math.round(step.metrics?.largestHole ?? 0)} KB`;

            return `
                <tr>
                    <td><strong>${escapeHtml(step.label)}</strong></td>
                    <td>${escapeHtml(formatEventDescription(step))}</td>
                    <td><span class="res-badge res-badge--${escapeHtml(step.outcome)}">${escapeHtml(statusText)}</span></td>
                    <td>${escapeHtml(addresses)}</td>
                    <td>${escapeHtml(freeAfter)}</td>
                    <td>${escapeHtml(largestHole)}</td>
                </tr>
            `;
        })
        .join("");
}

function renderFixedComparisonCard(fixedComparison, hadCompaction, alreadyFixed) {
    if (alreadyFixed || !fixedComparison) {
        el.fixedCard.hidden = alreadyFixed;
        return;
    }

    el.fixedCard.hidden = false;
    el.fixedEmpty.hidden = true;
    el.fixedContent.hidden = false;
    el.fixedNote.hidden = !hadCompaction;

    const { partitions, result } = fixedComparison;
    const totalMemory = Number(appState.config.totalMemory) || 896;

    el.fixedSubtitle.textContent =
        `Partições de ${partitions.join(", ")} KB com First Fit. O espaço que sobra dentro de cada partição ocupada é fragmentação interna.`;

    el.fixedBar.innerHTML = result.blocks
        .map((block) => {
            const classes = ["memory-segment"];
            const styles = [`--size: ${block.size}`];
            const name = block.isUnused ? "Não particionado" : block.isFree ? "Livre" : block.process;

            if (block.isFree) {
                classes.push("is-free");
            } else if (block.isUnused) {
                classes.push("is-unused");
            } else {
                styles.push(`--segment-color: ${getProcessColor(block.process, appState.config)}`);
                if (block.used != null) {
                    styles.push(`--used: ${((block.used / block.size) * 100).toFixed(2)}%`);
                }
            }

            const sizeText = !block.isFree && !block.isUnused && block.used != null
                ? `${block.used} / ${block.size} KB`
                : `${block.size} KB`;

            return `
                <div class="${classes.join(" ")}" style="${styles.join("; ")}">
                    ${block.partition ? `<span class="cmp-seg-part">Partição ${block.partition}</span>` : ""}
                    <strong>${escapeHtml(name)}</strong>
                    <span class="cmp-seg-size">${escapeHtml(sizeText)}</span>
                    <span class="cmp-seg-range">${block.start}-${block.end}</span>
                </div>
            `;
        })
        .join("");

    const ticks = [0, 0.25, 0.5, 0.75].map((f) => String(Math.round(totalMemory * f)));
    ticks.push(`${totalMemory} KB`);
    el.fixedRuler.innerHTML = ticks.map((t) => `<span>${t}</span>`).join("");

    const partitionBlocks = result.blocks.filter((b) => b.partition != null);
    el.fixedBody.innerHTML = partitionBlocks
        .map((b) => {
            const procLabel = b.isFree ? "Livre" : `${b.process} (${b.used} KB)`;
            const internalKb = b.isFree ? 0 : b.size - (b.used ?? b.size);
            return `
                <tr>
                    <td>${b.partition} · ${b.size} KB</td>
                    <td>${b.start}-${b.end}</td>
                    <td>${escapeHtml(procLabel)}</td>
                    <td>${internalKb} KB</td>
                </tr>
            `;
        })
        .join("");

    el.fixedInternal.textContent = `${Math.round(result.metrics.internalFragmentation)} KB`;
    el.fixedUtil.textContent = formatPercent(result.metrics.finalMemoryUtilization);
    const refusedList = result.metrics.rejectedProcesses ?? [];
    el.fixedRefused.textContent = refusedList.length > 0 ? refusedList.join(", ") : "Nenhum";
}

function renderFormulas(metrics, blocks, totalMemory, fixed) {
    const usedMemory = blocks
        .filter((b) => !b.isFree && !b.isUnused)
        .reduce((acc, b) => acc + (b.used ?? b.size), 0);

    el.formulaUtil.textContent = `${Math.round(usedMemory)} ÷ ${totalMemory} = ${formatPercent(metrics.finalMemoryUtilization)}`;
    el.formulaUtil.classList.remove("is-empty");

    if (fixed) {
        el.formulaExt.textContent = "0,0% (não se aplica a partições fixas)";
    } else if (metrics.freeMemory > 0) {
        el.formulaExt.textContent = `1 - (${Math.round(metrics.largestHole)} ÷ ${Math.round(metrics.freeMemory)}) = ${formatPercent(metrics.externalFragmentation)}`;
    } else {
        el.formulaExt.textContent = "0,0% (memória 100% ocupada)";
    }
    el.formulaExt.classList.remove("is-empty");

    el.formulaInt.textContent = fixed
        ? `${Math.round(metrics.internalFragmentation)} KB desperdiçados nas partições`
        : "0 KB (partições dinâmicas não têm sobra interna)";
    el.formulaInt.classList.remove("is-empty");

    el.formulaRate.textContent = `${metrics.allocatedProcesses} ÷ ${metrics.totalProcesses} = ${formatPercent(metrics.allocationRate)}`;
    el.formulaRate.classList.remove("is-empty");
}

function updateSegmentSizes() {
    document.querySelectorAll("#tab-results .memory-segment").forEach((segment) => {
        const width = segment.offsetWidth;
        segment.classList.toggle("is-tiny", width < 28);
        segment.classList.toggle("is-narrow", width >= 28 && width < 68);
        segment.classList.toggle("is-no-range", width >= 68 && width < 96);
    });
}

/* ------------------------------------------------------------------ */
/* CSV Export                                                          */
/* ------------------------------------------------------------------ */

function exportResultsCsv() {
    if (!latestBundle?.trail || !appState.config) return;

    const { trail } = latestBundle;
    const m = trail.metrics;
    const algLabel = ALGORITHM_LABELS[currentAlgorithm()] || currentAlgorithm();

    const lines = [
        ["MemSim - Relatório de Resultados"],
        ["Algoritmo", algLabel],
        ["Particionamento", appState.config.partitionType === "fixed" ? "Fixo" : "Dinâmico"],
        ["Memória Total (KB)", appState.config.totalMemory],
        [],
        ["Métrica", "Valor"],
        ["Processos alocados", `${m.allocatedProcesses} de ${m.totalProcesses}`],
        ["Taxa de alocação (%)", String(m.allocationRate).replace(".", ",")],
        ["Processos recusados", m.rejectedProcesses.length > 0 ? m.rejectedProcesses.join(" | ") : "Nenhum"],
        ["Utilização final (%)", String(m.finalMemoryUtilization).replace(".", ",")],
        ["Memória livre (KB)", m.freeMemory],
        ["Maior lacuna (KB)", m.largestHole],
        ["Fragmentação externa (%)", String(m.externalFragmentation).replace(".", ",")],
        ["Fragmentação interna (KB)", m.internalFragmentation],
        [],
        ["Histórico de Eventos"],
        ["#", "Evento", "Resultado", "Endereços", "Livre após (KB)", "Maior lacuna (KB)"]
    ];

    trail.steps.forEach((step) => {
        lines.push([
            step.label,
            formatEventDescription(step),
            OUTCOME_LABELS[step.outcome] ?? step.outcome,
            formatStepAddresses(step),
            step.metrics?.freeMemory ?? 0,
            step.metrics?.largestHole ?? 0
        ]);
    });

    const csvContent =
        "\uFEFF" +
        lines
            .map((row) =>
                row
                    .map((cell) => `"${String(cell ?? "").replace(/"/g, '""')}"`)
                    .join(";")
            )
            .join("\n");

    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `memsim-resultados-${currentAlgorithm()}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
}

/* ------------------------------------------------------------------ */
/* Init & Event Listeners                                              */
/* ------------------------------------------------------------------ */

function cacheElements() {
    const byId = (id) => document.getElementById(id);
    el.section = byId("tab-results");
    el.subtitle = byId("res-subtitle");
    el.btnExport = byId("res-btn-export");
    el.btnSecondary = byId("res-btn-secondary");
    el.emptyBanner = byId("res-empty-banner");
    el.emptyMessage = byId("res-empty-message");
    el.btnRunNow = byId("res-btn-run-now");
    el.kpis = byId("res-kpis");
    el.memoryLegend = byId("res-memory-legend");
    el.memoryEmpty = byId("res-memory-empty");
    el.memoryMap = byId("res-memory-map");
    el.memoryBar = byId("res-memory-bar");
    el.memoryRuler = byId("res-memory-ruler");
    el.memoryNote = byId("res-memory-note");
    el.compactionCard = byId("res-compaction-card");
    el.compactionSummary = byId("res-compaction-summary");
    el.compactionBody = byId("res-compaction-body");
    el.historyBody = byId("res-history-body");
    el.fixedCard = byId("res-fixed-card");
    el.fixedSubtitle = byId("res-fixed-subtitle");
    el.fixedNote = byId("res-fixed-compaction-note");
    el.fixedEmpty = byId("res-fixed-empty");
    el.fixedContent = byId("res-fixed-content");
    el.fixedBar = byId("res-fixed-bar");
    el.fixedRuler = byId("res-fixed-ruler");
    el.fixedBody = byId("res-fixed-body");
    el.fixedInternal = byId("res-fixed-internal");
    el.fixedUtil = byId("res-fixed-util");
    el.fixedRefused = byId("res-fixed-refused");
    el.formulaUtil = byId("res-formula-util");
    el.formulaExt = byId("res-formula-ext");
    el.formulaInt = byId("res-formula-int");
    el.formulaRate = byId("res-formula-rate");
}

function bindEvents() {
    el.btnExport.addEventListener("click", exportResultsCsv);

    el.btnRunNow.addEventListener("click", () => {
        syncResultsData({ forceExecute: true });
    });

    el.btnSecondary.addEventListener("click", () => {
        if (el.btnSecondary.dataset.goTab === "compare") {
            switchTab("compare");
            window.dispatchEvent(new CustomEvent("memsim:request-comparison"));
        }
    });

    window.addEventListener("memsim:config-updated", () => {
        latestBundle = null;
        if (getActiveTab() === "results") {
            syncResultsData();
        }
    });

    window.addEventListener("memsim:simulation-updated", () => {
        if (getActiveTab() === "results") {
            syncResultsData();
        }
    });

    window.addEventListener("memsim:tab-changed", (event) => {
        if (event.detail?.tabName === "results") {
            restartAnimation(el.section, "is-entering");
            setTimeout(() => el.section.classList.remove("is-entering"), 800);
            syncResultsData();
        }
    });

    window.addEventListener("resize", updateSegmentSizes);
}

function initResultsTab() {
    cacheElements();
    if (!el.section) return;
    bindEvents();
    syncResultsData();
}

if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initResultsTab);
} else {
    initResultsTab();
}