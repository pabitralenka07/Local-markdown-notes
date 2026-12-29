"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const NotesStorage = require("../storage.js");
const NotesMarkdown = require("../markdown.js");

function createFakeStorage(initialData = {}, options = {}) {
  const map = new Map(Object.entries(initialData));
  return {
    getItem(key) {
      if (options.throwOnGet) {
        throw options.throwOnGet;
      }
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      if (options.throwOnSet) {
        throw options.throwOnSet;
      }
      map.set(key, String(value));
    },
    _dump() {
      return Object.fromEntries(map.entries());
    }
  };
}

test("create, update, and delete notes with unique IDs and immutable createdAt", () => {
  const fake = createFakeStorage();
  const store = NotesStorage.createStore(fake);

  assert.equal(store.loadNotes().ok, true);
  assert.deepEqual(store.loadNotes().notes, []);

  // Rejects completely empty note
  const emptyRes = store.createNote({ title: "   ", body: "   " });
  assert.equal(emptyRes.ok, false);
  assert.match(emptyRes.error, /title or some content/i);

  // Empty title defaults to Untitled when body is present
  const first = store.createNote({ title: "", body: "# Hello\nWorld" });
  assert.equal(first.ok, true);
  assert.equal(first.note.title, "Untitled");
  assert.equal(first.note.body, "# Hello\nWorld");
  assert.ok(first.note.id);
  assert.equal(first.note.createdAt, first.note.updatedAt);

  const second = store.createNote({ title: "Second", body: "Body two" });
  assert.equal(second.ok, true);
  assert.notEqual(first.note.id, second.note.id);

  // Update preserves createdAt and advances updatedAt
  const updated = store.updateNote(first.note.id, { title: "First Renamed", body: "Updated body" });
  assert.equal(updated.ok, true);
  assert.equal(updated.note.createdAt, first.note.createdAt);
  assert.notEqual(updated.note.updatedAt, first.note.updatedAt);
  assert.equal(updated.note.title, "First Renamed");

  // Updating missing ID fails gracefully
  const missingUpdate = store.updateNote("does-not-exist", { title: "X", body: "Y" });
  assert.equal(missingUpdate.ok, false);

  // Deleting existing note removes it
  const delRes = store.deleteNote(second.note.id);
  assert.equal(delRes.ok, true);
  assert.equal(delRes.notes.length, 1);

  // Deleting missing ID fails gracefully
  const missingDel = store.deleteNote("does-not-exist");
  assert.equal(missingDel.ok, false);
});

test("persistence across fresh store instances on the same storage", () => {
  const fake = createFakeStorage();
  const storeA = NotesStorage.createStore(fake);
  storeA.loadNotes();
  const created = storeA.createNote({ title: "Persisted", body: "**Markdown**" });
  assert.equal(created.ok, true);

  const storeB = NotesStorage.createStore(fake);
  const loaded = storeB.loadNotes();
  assert.equal(loaded.ok, true);
  assert.equal(loaded.notes.length, 1);
  assert.equal(loaded.notes[0].id, created.note.id);
  assert.equal(loaded.notes[0].title, "Persisted");
  assert.equal(loaded.notes[0].body, "**Markdown**");
});

test("corrupt JSON is backed up, returns empty list, and reports the problem", () => {
  const corruptRaw = "{not valid json!!!";
  const fake = createFakeStorage({
    [NotesStorage.STORAGE_KEY]: corruptRaw
  });
  const store = NotesStorage.createStore(fake);

  const res = store.loadNotes();
  assert.equal(res.ok, false);
  assert.deepEqual(res.notes, []);
  assert.equal(res.backedUpCorruptData, true);
  assert.match(res.error, /corrupted/i);
  assert.equal(fake.getItem(NotesStorage.CORRUPT_BACKUP_KEY), corruptRaw);
});

test("malformed entries are dropped or coerced and unknown future versions are preserved", () => {
  const fake = createFakeStorage({
    [NotesStorage.STORAGE_KEY]: JSON.stringify({
      version: 1,
      notes: [
        null,
        "bad-string",
        42,
        { unrelated: true },
        { id: "n1", title: { nested: "bad" }, body: "bad" },
        { id: "n2", title: "Valid", body: "Body", createdAt: "2025-01-01T00:00:00.000Z" },
        { id: "n2", title: "Duplicate ID", body: "Should be dropped" },
        { id: "n3", title: 999, body: null, createdAt: "not-a-date" }
      ]
    })
  });

  const store = NotesStorage.createStore(fake);
  const res = store.loadNotes();
  assert.equal(res.ok, true);
  assert.equal(res.notes.length, 2);
  assert.equal(res.droppedCount, 6);
  assert.ok(res.warning);

  const n2 = res.notes.find((n) => n.id === "n2");
  assert.equal(n2.title, "Valid");
  assert.equal(n2.updatedAt, "2025-01-01T00:00:00.000Z");

  const n3 = res.notes.find((n) => n.id === "n3");
  assert.equal(n3.title, "999");
  assert.equal(n3.body, "");
  assert.ok(!Number.isNaN(Date.parse(n3.createdAt)));

  // Future schema version should not crash or overwrite stored payload
  const futurePayload = JSON.stringify({ version: 99, notes: [{ id: "future" }] });
  const futureFake = createFakeStorage({ [NotesStorage.STORAGE_KEY]: futurePayload });
  const futureStore = NotesStorage.createStore(futureFake);
  const futureRes = futureStore.loadNotes();
  assert.equal(futureRes.ok, false);
  assert.equal(futureRes.unknownVersion, 99);
  assert.deepEqual(futureRes.notes, []);
  assert.equal(futureFake.getItem(NotesStorage.STORAGE_KEY), futurePayload);
});

test("QuotaExceededError and unavailable storage return error without throwing", () => {
  const quotaErr = new Error("Quota exceeded");
  quotaErr.name = "QuotaExceededError";

  const fullStorage = createFakeStorage({}, { throwOnSet: quotaErr });
  const store = NotesStorage.createStore(fullStorage);
  assert.equal(store.loadNotes().ok, true);

  const writeRes = store.createNote({ title: "In Memory", body: "Works in session" });
  assert.equal(writeRes.ok, false);
  assert.equal(writeRes.storageAvailable, false);
  assert.match(writeRes.error, /quota exceeded/i);
  assert.equal(writeRes.note.title, "In Memory");

  // In-memory state stays usable for export during the session
  const exported = store.exportJSON();
  assert.equal(exported.ok, true);
  assert.equal(exported.count, 1);

  // Blocked / null storage
  const nullStore = NotesStorage.createStore(null);
  const nullLoad = nullStore.loadNotes();
  assert.equal(nullLoad.ok, false);
  assert.equal(nullLoad.storageAvailable, false);
  const nullCreate = nullStore.createNote({ title: "Temp", body: "Body" });
  assert.equal(nullCreate.ok, false);
  assert.equal(nullCreate.note.title, "Temp");
});

test("enforces title and body maximum lengths", () => {
  const store = NotesStorage.createStore(createFakeStorage());
  store.loadNotes();

  const longTitle = "a".repeat(NotesStorage.TITLE_MAX_LENGTH + 1);
  const titleRes = store.createNote({ title: longTitle, body: "ok" });
  assert.equal(titleRes.ok, false);
  assert.match(titleRes.error, /120/);

  const longBody = "b".repeat(NotesStorage.BODY_MAX_LENGTH + 1);
  const bodyRes = store.createNote({ title: "ok", body: longBody });
  assert.equal(bodyRes.ok, false);
  assert.match(bodyRes.error, /50,000/);
});

test("export/import round-trip, conflict confirmation, and validation", () => {
  const storeA = NotesStorage.createStore(createFakeStorage());
  storeA.loadNotes();
  const note1 = storeA.createNote({ title: "Alpha", body: "Original alpha" }).note;
  const note2 = storeA.createNote({ title: "Beta", body: "Original beta" }).note;

  const exported = storeA.exportJSON();
  assert.equal(exported.ok, true);
  assert.equal(exported.count, 2);

  // Round-trip into a fresh store
  const storeB = NotesStorage.createStore(createFakeStorage());
  storeB.loadNotes();
  const cleanImport = storeB.importJSON(exported.json);
  assert.equal(cleanImport.ok, true);
  assert.equal(cleanImport.added, 2);
  assert.equal(cleanImport.updated, 0);
  assert.equal(cleanImport.skipped, 0);

  // Modify note1 in exported payload and test conflict behavior
  const parsed = JSON.parse(exported.json);
  parsed.notes[0].body = "Modified in export";
  parsed.notes.push({
    id: "new-imported-id",
    title: "Gamma",
    body: "New note",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z"
  });
  const conflictJson = JSON.stringify(parsed);

  // Unconfirmed import must NOT overwrite
  const pending = storeB.importJSON(conflictJson);
  assert.equal(pending.ok, false);
  assert.equal(pending.needsConfirmation, true);
  assert.equal(pending.conflicts.length, 2);

  // Confirmed skip keeps existing conflicts and adds new notes
  const skipRes = storeB.importJSON(conflictJson, { overwriteConflicts: false });
  assert.equal(skipRes.ok, true);
  assert.equal(skipRes.added, 1);
  assert.equal(skipRes.updated, 0);
  assert.equal(skipRes.skipped, 2);

  // Confirmed overwrite replaces all conflicting notes (including Gamma added above)
  const overwriteRes = storeB.importJSON(conflictJson, { overwriteConflicts: true });
  assert.equal(overwriteRes.ok, true);
  assert.equal(overwriteRes.added, 0);
  assert.equal(overwriteRes.updated, 3);
  const reloadedModified = overwriteRes.notes.find((n) => n.id === parsed.notes[0].id);
  assert.equal(reloadedModified.body, "Modified in export");

  // Invalid JSON, wrong structure, and oversized input
  assert.equal(storeB.importJSON("{bad").ok, false);
  assert.equal(storeB.importJSON(JSON.stringify({ wrong: true })).ok, false);
  const oversized = "x".repeat(NotesStorage.IMPORT_MAX_BYTES + 10);
  const sizeRes = storeB.importJSON(oversized);
  assert.equal(sizeRes.ok, false);
  assert.match(sizeRes.error, /size limit/i);
});

test("makePreview strips Markdown syntax and truncates safely including emoji", () => {
  const md = "# Heading\n\nHere is **bold**, *italic*, [a link](https://example.com), and `code`.";
  const preview = NotesMarkdown.makePreview(md, 100);
  assert.equal(preview, "Heading Here is bold, italic, a link, and code.");

  // Emoji truncation must never split surrogate pairs into invalid UTF-16
  const emojiText = "🎉🚀🔥✨🌟🎈";
  const truncated = NotesMarkdown.makePreview(emojiText, 4);
  assert.equal(truncated, "🎉🚀🔥…");
  assert.equal(Array.from(truncated).length, 4);
  assert.equal(Buffer.from(truncated, "utf8").toString("utf8"), truncated);
});
