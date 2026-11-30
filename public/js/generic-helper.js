/**
 * generic-helper.js
 * Centralization of generic utility functions (DOM, formatting, and animation).
 */

/**
 * Escapes HTML characters to prevent XSS vulnerabilities when inserting text into the DOM.
 */
export function escapeHtml(text) {
    const div = document.createElement("div");
    div.textContent = String(text ?? "");
    return div.innerHTML;
}

/**
 * Restarts a CSS animation on a DOM element by forcing a browser reflow.
 */
export function restartAnimation(node, className) {
    if (!node) {
        return;
    }
    node.classList.remove(className);
    void node.offsetWidth; // Forces reflow to restart the animation
    node.classList.add(className);
}

/**
 * Formats a numeric value as a percentage with 1 decimal place in the Brazilian standard (comma).
 */
export function formatPercent(value) {
    return `${Number(value ?? 0).toFixed(1).replace(".", ",")}%`;
}

/**
 * Formats a quantity string respecting singular and plural rules.
 */
export function plural(count, singular, pluralForm) {
    return `${count} ${count === 1 ? singular : pluralForm}`;
}