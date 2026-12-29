/**
 * markdown.js — Safe Markdown rendering + sanitization wrapper and preview helper.
 *
 * Security model:
 * - Markdown source is converted to HTML via `marked` and ALWAYS passed through
 *   `DOMPurify.sanitize()` with a strict allowlist before touching the DOM.
 * - Why `innerHTML` is only allowed with DOMPurify output: raw Markdown can contain
 *   embedded HTML (`<script>`, `<img onerror=...>`, `javascript:` links, etc.).
 *   Rendering untrusted HTML directly via `innerHTML` creates an XSS vulnerability.
 * - If either `marked` or `DOMPurify` failed to load, `isMarkdownAvailable()` returns
 *   false so the UI falls back to `textContent` (never unsanitized HTML).
 */
(function (root, factory) {
  "use strict";
  const api = factory(root);
  if (typeof module === "object" && module !== null && typeof module.exports === "object") {
    module.exports = api;
  }
  root.NotesMarkdown = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function (root) {
  "use strict";

  const ALLOWED_TAGS = Object.freeze([
    "h1", "h2", "h3", "h4", "h5", "h6",
    "p", "ul", "ol", "li",
    "blockquote", "pre", "code",
    "em", "strong", "del", "hr", "br",
    "a", "img",
    "table", "thead", "tbody", "tr", "th", "td"
  ]);

  const ALLOWED_ATTR = Object.freeze([
    "href", "title", "alt", "src", "target", "rel", "referrerpolicy", "loading"
  ]);

  const FORBID_TAGS = Object.freeze([
    "script", "style", "iframe", "object", "embed", "form", "svg", "math"
  ]);

  // Allow only http:, https:, and mailto: URLs; blocks javascript:, data:, vbscript:, etc.
  const ALLOWED_URI_REGEXP = /^(?:https?:|mailto:)/i;

  const SANITIZE_CONFIG = {
    ALLOWED_TAGS: ALLOWED_TAGS.slice(),
    ALLOWED_ATTR: ALLOWED_ATTR.slice(),
    FORBID_TAGS: FORBID_TAGS.slice(),
    ALLOWED_URI_REGEXP,
    ALLOW_DATA_ATTR: false,
    ALLOW_UNKNOWN_PROTOCOLS: false
  };

  let hookRegistered = false;
  let markedInstance = null;

  function getMarkedParser() {
    const markedGlobal = root && root.marked;
    if (!markedGlobal) return null;

    if (!markedInstance) {
      if (typeof markedGlobal.Marked === "function") {
        // Explicit options only; deprecated unsafe options (mangle, headerIds) stay disabled.
        markedInstance = new markedGlobal.Marked({
          gfm: true,
          breaks: true
        });
      } else if (typeof markedGlobal.parse === "function") {
        markedInstance = {
          parse: (md) => markedGlobal.parse(md, { gfm: true, breaks: true })
        };
      }
    }
    return markedInstance;
  }

  function getPurifier() {
    const purifier = root && root.DOMPurify;
    if (!purifier || typeof purifier.sanitize !== "function") {
      return null;
    }

    if (!hookRegistered && typeof purifier.addHook === "function") {
      purifier.addHook("afterSanitizeAttributes", function enforceSafeLinksAndImages(node) {
        if (!node || typeof node.tagName !== "string") return;
        const tag = node.tagName.toUpperCase();

        if (tag === "A") {
          // Force external links to open safely without reverse-tabnabbing access.
          node.setAttribute("target", "_blank");
          node.setAttribute("rel", "noopener noreferrer");
        } else if (tag === "IMG") {
          // Privacy/performance defaults: omit Referer header and lazy-load remote images.
          node.setAttribute("referrerpolicy", "no-referrer");
          node.setAttribute("loading", "lazy");
        }
      });
      hookRegistered = true;
    }

    return purifier;
  }

  function isMarkdownAvailable() {
    return Boolean(getMarkedParser() && getPurifier());
  }

  function escapeHtml(text) {
    return String(text)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  /**
   * Parse Markdown and sanitize the resulting HTML with DOMPurify.
   * Always returns a safe HTML string. If parser/sanitizer failed to load,
   * returns escaped plain text (never unsanitized HTML).
   */
  function renderMarkdown(md) {
    const source = typeof md === "string" ? md : "";
    const parser = getMarkedParser();
    const purifier = getPurifier();

    if (!parser || !purifier) {
      return `<pre class="markdown-fallback">${escapeHtml(source)}</pre>`;
    }

    const rawHtml = parser.parse(source);
    return purifier.sanitize(rawHtml, SANITIZE_CONFIG);
  }

  /**
   * Strip Markdown formatting into a single-line plain-text preview and truncate
   * by Unicode code points so multi-byte characters (such as emoji) are never split.
   */
  function makePreview(md, maxLength) {
    const limit = typeof maxLength === "number" && maxLength > 0 ? Math.floor(maxLength) : 90;
    if (typeof md !== "string" || md.trim() === "") {
      return "";
    }

    const plain = md
      // Remove fenced code block delimiters while keeping inner text
      .replace(/```[^\n]*\n?/g, " ")
      .replace(/~~~[^\n]*\n?/g, " ")
      // Images: keep alt text
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
      // Links: keep label text
      .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
      // Inline code backticks
      .replace(/`([^`]*)`/g, "$1")
      // Headings, blockquotes, horizontal rules, list markers
      .replace(/^\s{0,3}(?:#{1,6}\s+|>\s?|[-*_]{3,}\s*$|[-*+]\s+|\d+\.\s+)/gm, "")
      // Bold, italic, strikethrough markers
      .replace(/(\*\*|__|~~|\*|_)/g, "")
      // Strip any raw HTML tags
      .replace(/<[^>]+>/g, "")
      // Collapse whitespace into single spaces
      .replace(/\s+/g, " ")
      .trim();

    if (!plain) return "";

    // Array.from splits by Unicode scalar value (code points) rather than UTF-16 code units.
    const codePoints = Array.from(plain);
    if (codePoints.length <= limit) {
      return plain;
    }

    const sliceLength = Math.max(1, limit - 1);
    return `${codePoints.slice(0, sliceLength).join("").trimEnd()}…`;
  }

  return {
    ALLOWED_TAGS,
    ALLOWED_ATTR,
    FORBID_TAGS,
    SANITIZE_CONFIG,
    isMarkdownAvailable,
    renderMarkdown,
    makePreview,
    escapeHtml
  };
});
