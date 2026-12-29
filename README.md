# 📝 Local Markdown Notes

![Zero Dependencies](https://img.shields.io/badge/build-zero--step-brightgreen?style=flat-square)
![Vanilla JS](https://img.shields.io/badge/vanilla-HTML%20%7C%20CSS%20%7C%20JS-F7DF1E?style=flat-square&logo=javascript&logoColor=000)
![Offline Ready](https://img.shields.io/badge/offline-100%25%20local--first-blue?style=flat-square)
![Security](https://img.shields.io/badge/XSS%20protection-DOMPurify-success?style=flat-square)
![Tests](https://img.shields.io/badge/tests-8%2F8%20passing-brightgreen?style=flat-square&logo=node.js&logoColor=fff)
![License](https://img.shields.io/badge/license-MIT-lightgrey?style=flat-square)

A fast, **local-first Markdown notes app** built with pure HTML, CSS, and JavaScript — no frameworks, no bundler, no backend, and **zero external runtime CDN requests**. Everything is stored locally in your browser's `localStorage`, sanitized with `DOMPurify`, and works even when opened directly over `file://`.

---

## 📚 Table of Contents

- [✨ Features](#-features)
- [🛡️ Security & Privacy](#️-security--privacy)
- [🚀 Quick Start](#-quick-start)
- [⌨️ Keyboard Shortcuts & Limits](#️-keyboard-shortcuts--limits)
- [🗂️ Project Structure](#️-project-structure)
- [🧱 Architecture & Data Schema](#-architecture--data-schema)
- [🧪 Running Tests](#-running-tests)
- [♿ Accessibility](#-accessibility)
- [🌐 Browser Support](#-browser-support)
- [🤝 Contributing](#-contributing)
- [📄 License](#-license)

---

## ✨ Features

- **📝 Full CRUD Management** — Create, view, edit, and delete Markdown notes with unique IDs (`crypto.randomUUID()` with RFC-4122 v4 fallback), immutable `createdAt`, and automatically updated `updatedAt` timestamps.
- **👀 Live Markdown Editor** — Switch seamlessly between **Write**, **Preview**, and **Split** modes (automatically adapts to Write mode on screens `≤ 820px`) with debounced preview rendering (`180ms`).
- **🔍 Instant Search** — Filter saved notes in real time by title or content, with a one-click clear button and live result summary.
- **🌗 Light & Dark Theme** — Toggle between light and dark themes; preference is saved locally under `notes-app:theme`.
- **📦 JSON Export & Import** — Back up and restore your notes as validated JSON files (up to `5 MiB`) with an in-page conflict resolution panel: **Replace conflicting**, **Skip conflicts**, or **Cancel import**.
- **🔄 Cross-Tab Conflict Detection** — Listens for `storage` events across browser tabs and warns you when the note you're editing changes elsewhere (**Load latest** or **Keep editing mine**).
- **💾 Resilient Persistence** — Handles corrupted JSON by preserving a raw backup (`notes-app:v1:corrupt-backup`), preserves unknown future schema versions untouched, and degrades gracefully to in-memory mode if storage is unavailable or hits `QuotaExceededError`.
- **⚠️ Unsaved Changes Guard** — In-page discard confirmation dialog plus browser `beforeunload` warning when closing or refreshing with unsaved edits.
- **📱 Responsive Layout** — Desktop split sidebar/workspace and mobile-friendly single-pane navigation (`← All notes`).

---

## 🛡️ Security & Privacy

> **Privacy Notice:** Notes are stored **locally in your browser (`localStorage`), unencrypted, per-origin**. Avoid storing passwords, API keys, or sensitive secrets.

- **Strict XSS Protection** — Markdown is parsed with **Marked** (GFM + line breaks) and **always sanitized with DOMPurify** using a strict allowlist before rendering:
  - Forbidden tags include `<script>`, `<style>`, `<iframe>`, `<object>`, `<embed>`, `<form>`, `<svg>`, and `<math>`.
  - Allowed URL schemes are restricted strictly to `http:`, `https:`, and `mailto:` (blocking `javascript:`, `data:`, and `vbscript:`).
  - Data attributes (`data-*`) and unknown protocols are disallowed.
- **Safe Links & Privacy-Friendly Images** — A DOMPurify hook enforces:
  - `target="_blank"` and `rel="noopener noreferrer"` on all `<a>` links to prevent reverse-tabnabbing.
  - `referrerpolicy="no-referrer"` and `loading="lazy"` on all `<img>` elements.
- **Safe Fallback** — If either `marked` or `DOMPurify` fails to load, `NotesMarkdown.isMarkdownAvailable()` returns `false` and notes safely render as escaped plain text (never unsanitized HTML).
- **Zero External Requests** — Both `marked.min.js` and `purify.min.js` are vendored locally inside `vendor/`.

---

## 🚀 Quick Start

No installation or build step is required!

### Option 1: Open directly in your browser
Clone the repository and open `index.html`:

```bash
git clone https://github.com/pabitralenka07/Local-markdown-notes.git
cd Local-markdown-notes
```

Then double-click `index.html` (or open it directly from your browser). Classic UMD-style scripts are used specifically so everything works cleanly over `file://` without ES module CORS issues.

### Option 2: Run with a local static server
```bash
# Using Python 3
python3 -m http.server 8080

# Or using Node.js (npx)
npx serve .
```

Visit `http://localhost:8080` in your browser.

---

## ⌨️ Keyboard Shortcuts & Limits

| Action / Rule | Details |
| --- | --- |
| **Save Note** | `Ctrl + S` (Windows/Linux) or `Cmd + S` (macOS) while editing |
| **Title Limit** | Max `120` characters (defaults to `"Untitled"` if empty when body has content) |
| **Body Limit** | Max `50,000` characters |
| **Empty Note Check** | Rejects saving when both title and body are blank/whitespace |
| **Import File Limit** | Max `5 MiB` (`.json` / `application/json`) |
| **Preview Debounce** | `180 ms` |

---

## 🗂️ Project Structure

```text
Local-markdown-notes/
├── index.html              # Semantic, accessible app shell & views
├── styles.css              # Responsive layout, light/dark themes & Markdown styles
├── app.js                  # UI controller, single state object & event delegation
├── markdown.js             # Marked + DOMPurify wrapper, allowlist & preview helper
├── storage.js              # Pure data & localStorage persistence layer (zero DOM)
├── tests/
│   └── storage.test.js     # Unit tests using Node's built-in test runner
├── vendor/
│   ├── marked.min.js       # Vendored Markdown parser (no runtime CDN)
│   └── purify.min.js       # Vendored HTML sanitizer (no runtime CDN)
└── .gitignore              # Ignores OS metadata (.DS_Store)
```

---

## 🧱 Architecture & Data Schema

The codebase follows a clean separation of concerns using UMD-style classic scripts that work in both browsers (`window.NotesStorage`, `window.NotesMarkdown`) and Node.js (`module.exports`):

```text
┌──────────────────────────────────────────────────────────┐
│                        index.html                        │
│     (Semantic landmarks, live regions, editor & views)   │
└────────────────────────────┬─────────────────────────────┘
                             │
┌────────────────────────────▼─────────────────────────────┐
│                          app.js                          │
│  Single `appState` source of truth + event delegation    │
└──────────────┬───────────────────────────┬───────────────┘
               │                           │
┌──────────────▼──────────────┐  ┌─────────▼───────────────┐
│          storage.js         │  │       markdown.js       │
│  Pure CRUD, validation,     │  │  Marked (GFM) +         │
│  migrations & backup logic  │  │  DOMPurify allowlist    │
└──────────────┬──────────────┘  └─────────────────────────┘
               │
┌──────────────▼──────────────┐
│    browser localStorage     │
│  notes-app:v1               │
│  notes-app:v1:corrupt-backup│
│  notes-app:theme            │
└─────────────────────────────┘
```

### Storage Format (`notes-app:v1`)

```json
{
  "version": 1,
  "notes": [
    {
      "id": "550e8400-e29b-41d4-a716-446655440000",
      "title": "Welcome",
      "body": "# Hello World\n\nWritten in **Markdown**.",
      "createdAt": "2026-12-29T13:25:00.000Z",
      "updatedAt": "2026-12-29T13:25:00.000Z"
    }
  ]
}
```

- **Schema Migrations:** Includes a `MIGRATIONS` hook map (currently supporting `v0 → v1`) for safe future upgrades.
- **Data Integrity:** Malformed entries are cleanly dropped or coerced, duplicate IDs are deduplicated, and unknown future schema versions are left untouched.

---

## 🧪 Running Tests

Unit tests use **Node.js's built-in test runner** (`node:test`) with zero `npm` dependencies:

```bash
node --test tests/storage.test.js
```

What's covered (`8/8` passing):
- ✅ Create, update, and delete notes with unique IDs and immutable `createdAt`
- ✅ Persistence across fresh store instances on the same storage
- ✅ Corrupt JSON backup and recovery reporting
- ✅ Dropping/coercing malformed entries and preserving unknown future versions
- ✅ Graceful `QuotaExceededError` and unavailable storage handling
- ✅ Title (`120`) and body (`50,000`) maximum length enforcement
- ✅ Export/import round-trip, conflict detection/confirmation, and structure validation
- ✅ Safe Markdown-to-plain-text preview stripping and Unicode/emoji-safe truncation

---

## ♿ Accessibility

- **Skip link** (`Skip to main workspace`) for keyboard navigation.
- **Semantic HTML5** landmarks (`<header>`, `<aside>`, `<main>`, `<article>`, `<section>`).
- **ARIA live regions** (`role="status"` polite and `role="alert"` assertive) for screen-reader feedback.
- **Accessible controls** with `role="tablist"` / `role="tab"`, `aria-selected`, `aria-pressed`, and screen-reader labels.
- **Non-trapping keyboard support** — `Tab` behaves naturally across the entire editor.

---

## 🌐 Browser Support

Works in all modern evergreen browsers:
- Chrome / Edge / Brave
- Firefox
- Safari

---

## 🤝 Contributing

Contributions are welcome!

1. Fork the repository
2. Create a feature branch (`git checkout -b feat/your-feature`)
3. Run the unit tests (`node --test tests/storage.test.js`)
4. Commit your changes (`git commit -m "feat: add your feature"`)
5. Push to your branch (`git push origin feat/your-feature`)
6. Open a Pull Request

---

## 📄 License

This project is open source and available under the [MIT License](https://opensource.org/licenses/MIT).
