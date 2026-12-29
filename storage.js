/**
 * storage.js — Pure data & persistence layer for Notes App (zero DOM usage).
 *
 * Why a classic script + UMD-style export:
 * - Works directly via <script src="storage.js"> when opening index.html over file://
 *   (ES modules often fail over file:// due to CORS restrictions in browsers).
 * - Exposes `module.exports` when `module` is defined so Node's built-in test runner
 *   can import and test it with a fake in-memory storage object.
 */
(function (root, factory) {
  "use strict";
  const api = factory(root);
  if (typeof module === "object" && module !== null && typeof module.exports === "object") {
    module.exports = api;
  }
  root.NotesStorage = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function (root) {
  "use strict";

  const STORAGE_KEY = "notes-app:v1";
  const CORRUPT_BACKUP_KEY = "notes-app:v1:corrupt-backup";
  const SCHEMA_VERSION = 1;
  const DEFAULT_TITLE = "Untitled";
  const TITLE_MAX_LENGTH = 120;
  const BODY_MAX_LENGTH = 50000;
  const IMPORT_MAX_BYTES = 5 * 1024 * 1024; // 5 MiB safety limit for imported JSON files

  const MESSAGES = Object.freeze({
    EMPTY_NOTE: "Add a title or some content before saving.",
    TITLE_TOO_LONG: `Title cannot exceed ${TITLE_MAX_LENGTH} characters.`,
    BODY_TOO_LONG: `Note body cannot exceed ${BODY_MAX_LENGTH.toLocaleString()} characters.`,
    NOTE_NOT_FOUND: "That note no longer exists.",
    INVALID_NOTE_ID: "Note ID must be a non-empty string.",
    CORRUPT_DATA:
      "Saved notes data was corrupted and could not be read. A raw backup was preserved and a fresh list was started.",
    UNSUPPORTED_VERSION:
      "Saved notes use a newer format version that this app cannot safely read. Data was left untouched to avoid data loss.",
    STORAGE_UNAVAILABLE:
      "Browser storage is unavailable or blocked. Changes work in memory for this session only and will not be saved.",
    QUOTA_EXCEEDED:
      "Storage quota exceeded. Changes work in memory for this session only and could not be saved to disk.",
    IMPORT_TOO_LARGE: `Import file exceeds the ${Math.round(IMPORT_MAX_BYTES / (1024 * 1024))} MB size limit.`,
    IMPORT_INVALID_JSON: "Import failed: file does not contain valid JSON.",
    IMPORT_INVALID_STRUCTURE:
      "Import failed: expected a JSON object with a numeric version and a notes array.",
    IMPORT_CONFLICT:
      "Some imported notes share IDs with existing notes. Confirm whether to replace them."
  });

  /**
   * Migration hooks keyed by source schema version.
   * Each handler upgrades `{ version: v, notes: [...] }` to `v + 1`.
   */
  const MIGRATIONS = {
    0: function migrateV0ToV1(payload) {
      return {
        version: 1,
        notes: Array.isArray(payload.notes) ? payload.notes : []
      };
    }
  };

  /**
   * Generate a unique note ID using crypto.randomUUID() when available,
   * with a RFC-4122 v4 fallback using crypto.getRandomValues or Math.random.
   */
  function generateId() {
    const cryptoObj = typeof root !== "undefined" ? root.crypto : undefined;
    if (cryptoObj && typeof cryptoObj.randomUUID === "function") {
      return cryptoObj.randomUUID();
    }

    // Fallback: crypto.getRandomValues produces strong random bytes in older browsers/environments.
    if (cryptoObj && typeof cryptoObj.getRandomValues === "function") {
      const bytes = new Uint8Array(16);
      cryptoObj.getRandomValues(bytes);
      bytes[6] = (bytes[6] & 0x0f) | 0x40; // version 4
      bytes[8] = (bytes[8] & 0x3f) | 0x80; // variant 1
      const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
      return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
    }

    // Last-resort fallback when Web Crypto is absent.
    const randomPart = Math.random().toString(16).slice(2, 10);
    return `note-${Date.now().toString(36)}-${randomPart}`;
  }

  function isPlainObject(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
  }

  function isQuotaError(err) {
    if (!err) return false;
    return (
      err.name === "QuotaExceededError" ||
      err.name === "NS_ERROR_DOM_QUOTA_REACHED" ||
      err.code === 22 ||
      err.code === 1014
    );
  }

  function toValidIsoString(value, fallbackIso) {
    if (typeof value !== "string" || value.trim() === "") {
      return fallbackIso;
    }
    const ms = Date.parse(value);
    if (Number.isNaN(ms)) {
      return fallbackIso;
    }
    return new Date(ms).toISOString();
  }

  function cloneNote(note) {
    return {
      id: note.id,
      title: note.title,
      body: note.body,
      createdAt: note.createdAt,
      updatedAt: note.updatedAt
    };
  }

  function sortNotesDescending(notes) {
    return notes.slice().sort((a, b) => {
      const diff = (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0);
      if (diff !== 0) return diff;
      return (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0);
    });
  }

  function coerceTitle(rawTitle) {
    if (typeof rawTitle === "string") {
      const trimmed = rawTitle.trim();
      return trimmed === "" ? DEFAULT_TITLE : trimmed.slice(0, TITLE_MAX_LENGTH);
    }
    if (typeof rawTitle === "number" || typeof rawTitle === "boolean") {
      return String(rawTitle).slice(0, TITLE_MAX_LENGTH);
    }
    return DEFAULT_TITLE;
  }

  /**
   * Validate and sanitize an untrusted entry loaded from storage or JSON import.
   * Never trust stored types: drops non-objects and entries without recognizable
   * note fields, and coerces missing/mismatched fields safely.
   */
  function sanitizeLoadedEntry(entry, strictForImport) {
    if (!isPlainObject(entry)) {
      return null;
    }

    const hasKnownField =
      "id" in entry ||
      "title" in entry ||
      "body" in entry ||
      "createdAt" in entry ||
      "updatedAt" in entry;
    if (!hasKnownField) {
      return null;
    }

    // Reject entries whose title or body is a non-primitive object/array.
    if (entry.title !== undefined && entry.title !== null && typeof entry.title === "object") {
      return null;
    }
    if (entry.body !== undefined && entry.body !== null && typeof entry.body === "object") {
      return null;
    }

    if (strictForImport) {
      if (typeof entry.title === "string" && entry.title.trim().length > TITLE_MAX_LENGTH) {
        return null;
      }
      if (typeof entry.body === "string" && entry.body.length > BODY_MAX_LENGTH) {
        return null;
      }
    }

    const nowIso = new Date().toISOString();
    const id =
      typeof entry.id === "string" && entry.id.trim() !== "" ? entry.id.trim() : generateId();
    const title = coerceTitle(entry.title);
    const body =
      typeof entry.body === "string"
        ? entry.body.slice(0, BODY_MAX_LENGTH)
        : typeof entry.body === "number" || typeof entry.body === "boolean"
          ? String(entry.body)
          : "";

    if (strictForImport && title === DEFAULT_TITLE && entry.title === undefined && body.trim() === "") {
      return null;
    }

    const createdAt = toValidIsoString(entry.createdAt, nowIso);
    const updatedAt = toValidIsoString(entry.updatedAt, createdAt);

    return { id, title, body, createdAt, updatedAt };
  }

  function validateNoteInput(input) {
    const rawTitle = isPlainObject(input) && typeof input.title === "string" ? input.title : "";
    const rawBody = isPlainObject(input) && typeof input.body === "string" ? input.body : "";

    const trimmedTitle = rawTitle.trim();
    if (trimmedTitle === "" && rawBody.trim() === "") {
      return { ok: false, error: MESSAGES.EMPTY_NOTE };
    }
    if (trimmedTitle.length > TITLE_MAX_LENGTH) {
      return { ok: false, error: MESSAGES.TITLE_TOO_LONG };
    }
    if (rawBody.length > BODY_MAX_LENGTH) {
      return { ok: false, error: MESSAGES.BODY_TOO_LONG };
    }

    return {
      ok: true,
      title: trimmedTitle === "" ? DEFAULT_TITLE : trimmedTitle,
      body: rawBody
    };
  }

  /**
   * Run schema migration hooks and validate envelope structure.
   */
  function migratePayload(parsed) {
    if (!isPlainObject(parsed)) {
      return { ok: false, reason: "invalid_structure", error: MESSAGES.IMPORT_INVALID_STRUCTURE };
    }
    if (typeof parsed.version !== "number" || !Number.isInteger(parsed.version) || parsed.version < 0) {
      return { ok: false, reason: "invalid_structure", error: MESSAGES.IMPORT_INVALID_STRUCTURE };
    }
    if (parsed.version > SCHEMA_VERSION) {
      return {
        ok: false,
        reason: "unknown_version",
        version: parsed.version,
        error: `${MESSAGES.UNSUPPORTED_VERSION} (Found v${parsed.version}, supported v${SCHEMA_VERSION}.)`
      };
    }

    let current = { version: parsed.version, notes: parsed.notes };
    while (current.version < SCHEMA_VERSION) {
      const hook = MIGRATIONS[current.version];
      if (typeof hook !== "function") {
        return { ok: false, reason: "invalid_structure", error: MESSAGES.IMPORT_INVALID_STRUCTURE };
      }
      current = hook(current);
    }

    if (!Array.isArray(current.notes)) {
      return { ok: false, reason: "invalid_structure", error: MESSAGES.IMPORT_INVALID_STRUCTURE };
    }

    return { ok: true, payload: current };
  }

  function getDefaultStorage() {
    // Accessing window.localStorage itself can throw SecurityError in strict privacy modes.
    try {
      return root && root.localStorage ? root.localStorage : null;
    } catch (_err) {
      return null;
    }
  }

  /**
   * Create an isolated storage controller backed by the injected storage object
   * (or an in-memory fallback if storage is null/blocked/full).
   */
  function createStore(injectedStorage) {
    const backend = arguments.length > 0 ? injectedStorage : getDefaultStorage();
    let inMemoryNotes = [];
    let storageAvailable = Boolean(
      backend && typeof backend.getItem === "function" && typeof backend.setItem === "function"
    );
    let persistentWarning = storageAvailable ? null : MESSAGES.STORAGE_UNAVAILABLE;
    // Prevent overwriting an unknown future schema version stored on disk.
    let preserveUnknownSchemaOnDisk = false;

    function readRaw(key) {
      if (!storageAvailable) {
        return { ok: false, error: MESSAGES.STORAGE_UNAVAILABLE };
      }
      try {
        return { ok: true, value: backend.getItem(key) };
      } catch (_err) {
        storageAvailable = false;
        persistentWarning = MESSAGES.STORAGE_UNAVAILABLE;
        return { ok: false, error: MESSAGES.STORAGE_UNAVAILABLE };
      }
    }

    function writeRaw(key, value) {
      if (!storageAvailable) {
        return { ok: false, error: persistentWarning || MESSAGES.STORAGE_UNAVAILABLE };
      }
      try {
        backend.setItem(key, value);
        return { ok: true };
      } catch (err) {
        if (isQuotaError(err)) {
          // Keep in-memory state working for this session; warn the user data is not persisted.
          storageAvailable = false;
          persistentWarning = MESSAGES.QUOTA_EXCEEDED;
          return { ok: false, error: MESSAGES.QUOTA_EXCEEDED, quotaExceeded: true };
        }
        storageAvailable = false;
        persistentWarning = MESSAGES.STORAGE_UNAVAILABLE;
        return { ok: false, error: MESSAGES.STORAGE_UNAVAILABLE };
      }
    }

    function persistNotes(notes) {
      if (preserveUnknownSchemaOnDisk) {
        return { ok: false, error: MESSAGES.UNSUPPORTED_VERSION };
      }
      const envelope = JSON.stringify({
        version: SCHEMA_VERSION,
        notes: notes.map(cloneNote)
      });
      return writeRaw(STORAGE_KEY, envelope);
    }

    function loadNotes() {
      const readResult = readRaw(STORAGE_KEY);
      if (!readResult.ok) {
        return {
          ok: false,
          notes: inMemoryNotes.map(cloneNote),
          error: readResult.error,
          storageAvailable: false
        };
      }

      if (readResult.value === null || readResult.value === undefined || readResult.value === "") {
        inMemoryNotes = [];
        return {
          ok: true,
          notes: [],
          storageAvailable: true
        };
      }

      let parsed;
      try {
        parsed = JSON.parse(readResult.value);
      } catch (_parseErr) {
        // Never silently wipe unreadable data: preserve raw string under a backup key first.
        writeRaw(CORRUPT_BACKUP_KEY, readResult.value);
        inMemoryNotes = [];
        return {
          ok: false,
          notes: [],
          error: MESSAGES.CORRUPT_DATA,
          backedUpCorruptData: true,
          storageAvailable
        };
      }

      const migrated = migratePayload(parsed);
      if (!migrated.ok) {
        if (migrated.reason === "unknown_version") {
          preserveUnknownSchemaOnDisk = true;
          inMemoryNotes = [];
          return {
            ok: false,
            notes: [],
            error: migrated.error,
            unknownVersion: migrated.version,
            storageAvailable
          };
        }

        // Unrecognized structure in storage: back it up rather than losing it silently.
        writeRaw(CORRUPT_BACKUP_KEY, readResult.value);
        inMemoryNotes = [];
        return {
          ok: false,
          notes: [],
          error: MESSAGES.CORRUPT_DATA,
          backedUpCorruptData: true,
          storageAvailable
        };
      }

      const seenIds = new Set();
      const sanitized = [];
      let droppedCount = 0;

      for (const entry of migrated.payload.notes) {
        const clean = sanitizeLoadedEntry(entry, false);
        if (!clean || seenIds.has(clean.id)) {
          droppedCount += 1;
          continue;
        }
        seenIds.add(clean.id);
        sanitized.push(clean);
      }

      inMemoryNotes = sortNotesDescending(sanitized);

      const result = {
        ok: true,
        notes: inMemoryNotes.map(cloneNote),
        storageAvailable
      };

      if (droppedCount > 0) {
        result.droppedCount = droppedCount;
        result.warning = `Skipped ${droppedCount} malformed note ${droppedCount === 1 ? "entry" : "entries"} while loading.`;
      }

      return result;
    }

    function createNote(input) {
      const validation = validateNoteInput(input);
      if (!validation.ok) {
        return { ok: false, error: validation.error };
      }

      const nowIso = new Date().toISOString();
      const note = {
        id: generateId(),
        title: validation.title,
        body: validation.body,
        createdAt: nowIso,
        updatedAt: nowIso
      };

      inMemoryNotes = sortNotesDescending([note, ...inMemoryNotes]);
      const writeResult = persistNotes(inMemoryNotes);

      if (!writeResult.ok) {
        return {
          ok: false,
          error: writeResult.error,
          note: cloneNote(note),
          storageAvailable: false
        };
      }

      return {
        ok: true,
        note: cloneNote(note),
        notes: inMemoryNotes.map(cloneNote)
      };
    }

    function updateNote(id, input) {
      if (typeof id !== "string" || id.trim() === "") {
        return { ok: false, error: MESSAGES.INVALID_NOTE_ID };
      }

      const index = inMemoryNotes.findIndex((n) => n.id === id);
      if (index === -1) {
        return { ok: false, error: MESSAGES.NOTE_NOT_FOUND };
      }

      const validation = validateNoteInput(input);
      if (!validation.ok) {
        return { ok: false, error: validation.error };
      }

      const existing = inMemoryNotes[index];
      // Ensure updatedAt strictly advances even if two edits occur in the same millisecond.
      const nowMs = Date.now();
      const prevMs = Date.parse(existing.updatedAt) || 0;
      const nextUpdatedAt = new Date(Math.max(nowMs, prevMs + 1)).toISOString();

      const updated = {
        id: existing.id,
        title: validation.title,
        body: validation.body,
        createdAt: existing.createdAt,
        updatedAt: nextUpdatedAt
      };

      const nextList = inMemoryNotes.slice();
      nextList[index] = updated;
      inMemoryNotes = sortNotesDescending(nextList);

      const writeResult = persistNotes(inMemoryNotes);
      if (!writeResult.ok) {
        return {
          ok: false,
          error: writeResult.error,
          note: cloneNote(updated),
          storageAvailable: false
        };
      }

      return {
        ok: true,
        note: cloneNote(updated),
        notes: inMemoryNotes.map(cloneNote)
      };
    }

    function deleteNote(id) {
      if (typeof id !== "string" || id.trim() === "") {
        return { ok: false, error: MESSAGES.INVALID_NOTE_ID };
      }

      const index = inMemoryNotes.findIndex((n) => n.id === id);
      if (index === -1) {
        return { ok: false, error: MESSAGES.NOTE_NOT_FOUND };
      }

      const removed = inMemoryNotes[index];
      inMemoryNotes = inMemoryNotes.filter((n) => n.id !== id);

      const writeResult = persistNotes(inMemoryNotes);
      if (!writeResult.ok) {
        return {
          ok: false,
          error: writeResult.error,
          deletedId: removed.id,
          storageAvailable: false
        };
      }

      return {
        ok: true,
        deletedId: removed.id,
        notes: inMemoryNotes.map(cloneNote)
      };
    }

    function exportJSON() {
      const payload = {
        version: SCHEMA_VERSION,
        notes: inMemoryNotes.map(cloneNote)
      };
      return {
        ok: true,
        json: JSON.stringify(payload, null, 2),
        count: inMemoryNotes.length
      };
    }

    function importJSON(text, options) {
      const opts = isPlainObject(options) ? options : {};

      if (typeof text !== "string" || text.trim() === "") {
        return { ok: false, error: MESSAGES.IMPORT_INVALID_JSON };
      }

      const byteLength =
        typeof TextEncoder === "function" ? new TextEncoder().encode(text).length : text.length;
      if (byteLength > IMPORT_MAX_BYTES) {
        return { ok: false, error: MESSAGES.IMPORT_TOO_LARGE };
      }

      let parsed;
      try {
        parsed = JSON.parse(text);
      } catch (_err) {
        return { ok: false, error: MESSAGES.IMPORT_INVALID_JSON };
      }

      const migrated = migratePayload(parsed);
      if (!migrated.ok) {
        return { ok: false, error: migrated.error };
      }

      const existingById = new Map(inMemoryNotes.map((n) => [n.id, n]));
      const seenInImport = new Set();
      const incomingNew = [];
      const incomingConflicts = [];
      let skipped = 0;

      for (const entry of migrated.payload.notes) {
        const clean = sanitizeLoadedEntry(entry, true);
        if (!clean || seenInImport.has(clean.id)) {
          skipped += 1;
          continue;
        }
        seenInImport.add(clean.id);

        if (existingById.has(clean.id)) {
          incomingConflicts.push(clean);
        } else {
          incomingNew.push(clean);
        }
      }

      // Never silently overwrite conflicting notes unless caller/user explicitly chooses.
      if (incomingConflicts.length > 0 && typeof opts.overwriteConflicts !== "boolean") {
        return {
          ok: false,
          needsConfirmation: true,
          conflicts: incomingConflicts.map((n) => ({ id: n.id, title: n.title })),
          pendingNewCount: incomingNew.length,
          skipped,
          error: MESSAGES.IMPORT_CONFLICT
        };
      }

      const mergedById = new Map(inMemoryNotes.map((n) => [n.id, cloneNote(n)]));
      let added = 0;
      let updated = 0;

      for (const note of incomingNew) {
        mergedById.set(note.id, note);
        added += 1;
      }

      for (const note of incomingConflicts) {
        if (opts.overwriteConflicts === true) {
          mergedById.set(note.id, note);
          updated += 1;
        } else {
          skipped += 1;
        }
      }

      inMemoryNotes = sortNotesDescending(Array.from(mergedById.values()));
      const writeResult = persistNotes(inMemoryNotes);

      if (!writeResult.ok) {
        return {
          ok: false,
          error: writeResult.error,
          added,
          updated,
          skipped,
          notes: inMemoryNotes.map(cloneNote),
          storageAvailable: false
        };
      }

      return {
        ok: true,
        added,
        updated,
        skipped,
        notes: inMemoryNotes.map(cloneNote)
      };
    }

    function getStatus() {
      return {
        storageAvailable,
        warning: persistentWarning,
        noteCount: inMemoryNotes.length
      };
    }

    return {
      loadNotes,
      createNote,
      updateNote,
      deleteNote,
      exportJSON,
      importJSON,
      getStatus
    };
  }

  let defaultStore = null;
  function getDefaultStore() {
    if (!defaultStore) {
      defaultStore = createStore(getDefaultStorage());
    }
    return defaultStore;
  }

  return {
    STORAGE_KEY,
    CORRUPT_BACKUP_KEY,
    SCHEMA_VERSION,
    DEFAULT_TITLE,
    TITLE_MAX_LENGTH,
    BODY_MAX_LENGTH,
    IMPORT_MAX_BYTES,
    MESSAGES,
    createStore,
    generateId,
    loadNotes: () => getDefaultStore().loadNotes(),
    createNote: (input) => getDefaultStore().createNote(input),
    updateNote: (id, input) => getDefaultStore().updateNote(id, input),
    deleteNote: (id) => getDefaultStore().deleteNote(id),
    exportJSON: () => getDefaultStore().exportJSON(),
    importJSON: (text, options) => getDefaultStore().importJSON(text, options),
    getStatus: () => getDefaultStore().getStatus()
  };
});
