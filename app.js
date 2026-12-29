/**
 * app.js — UI controller & state management for Notes App.
 *
 * Architecture:
 * - A single `appState` object is the source of truth; UI sections render from state.
 * - Event delegation handles note selection in the sidebar list.
 * - No inline styles or inline event handlers; non-Markdown text always uses textContent.
 */
(function () {
  "use strict";

  const Storage = window.NotesStorage;
  const Markdown = window.NotesMarkdown;

  const PREVIEW_DEBOUNCE_MS = 180;
  const STATUS_TIMEOUT_MS = 4500;
  const EXPORT_FILENAME_PREFIX = "notes-backup";
  const THEME_STORAGE_KEY = "notes-app:theme";
  const MARKDOWN_UNAVAILABLE_MESSAGE =
    "Markdown renderer failed to load. Notes are displayed safely as plain text.";

  const THEME = Object.freeze({
    LIGHT: "light",
    DARK: "dark"
  });

  const MODE = Object.freeze({
    VIEW: "view",
    EDIT: "edit",
    NEW: "new"
  });

  const EDITOR_TAB = Object.freeze({
    WRITE: "write",
    PREVIEW: "preview",
    SPLIT: "split"
  });

  const dateFormatter = new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short"
  });

  /** Single source of truth for the UI */
  const appState = {
    notes: [],
    selectedId: null,
    mode: MODE.VIEW,
    dirty: false,
    searchTerm: "",
    editorTab: window.innerWidth <= 820 ? EDITOR_TAB.WRITE : EDITOR_TAB.SPLIT,
    editorSnapshot: { title: "", body: "", updatedAt: null },
    storageWarning: null,
    markdownWarning: Markdown.isMarkdownAvailable() ? null : MARKDOWN_UNAVAILABLE_MESSAGE,
    pendingDeleteId: null,
    pendingConflict: null,
    pendingImport: null,
    pendingDiscardCallback: null
  };

  let previewTimerId = null;
  let statusTimerId = null;

  const dom = {
    appShell: document.getElementById("app-shell"),
    newNoteBtn: document.getElementById("new-note-btn"),
    emptyNewNoteBtn: document.getElementById("empty-new-note-btn"),
    exportBtn: document.getElementById("export-btn"),
    importBtn: document.getElementById("import-btn"),
    themeToggleBtn: document.getElementById("theme-toggle-btn"),
    importFileInput: document.getElementById("import-file-input"),
    storageBanner: document.getElementById("storage-banner"),
    storageBannerText: document.getElementById("storage-banner-text"),
    markdownBanner: document.getElementById("markdown-banner"),
    markdownBannerText: document.getElementById("markdown-banner-text"),
    statusRegion: document.getElementById("status-region"),
    alertRegion: document.getElementById("alert-region"),
    searchInput: document.getElementById("search-input"),
    clearSearchBtn: document.getElementById("clear-search-btn"),
    listSummary: document.getElementById("list-summary"),
    noteList: document.getElementById("note-list"),
    sidebarEmpty: document.getElementById("sidebar-empty"),
    sidebarEmptyText: document.getElementById("sidebar-empty-text"),
    backToListBtn: document.getElementById("back-to-list-btn"),
    emptyView: document.getElementById("empty-view"),
    emptyViewHeading: document.getElementById("empty-view-heading"),
    emptyViewBody: document.getElementById("empty-view-body"),
    noteView: document.getElementById("note-view"),
    viewNoteTitle: document.getElementById("view-note-title"),
    viewCreatedTime: document.getElementById("view-created-time"),
    viewEditedWrapper: document.getElementById("view-edited-wrapper"),
    viewUpdatedTime: document.getElementById("view-updated-time"),
    editNoteBtn: document.getElementById("edit-note-btn"),
    deleteNoteBtn: document.getElementById("delete-note-btn"),
    deleteConfirmPanel: document.getElementById("delete-confirm-panel"),
    deleteConfirmHeading: document.getElementById("delete-confirm-heading"),
    confirmDeleteBtn: document.getElementById("confirm-delete-btn"),
    cancelDeleteBtn: document.getElementById("cancel-delete-btn"),
    noteViewBody: document.getElementById("note-view-body"),
    noteViewEmptyBody: document.getElementById("note-view-empty-body"),
    noteEditor: document.getElementById("note-editor"),
    tabConflictBanner: document.getElementById("tab-conflict-banner"),
    tabConflictText: document.getElementById("tab-conflict-text"),
    conflictReloadBtn: document.getElementById("conflict-reload-btn"),
    conflictDismissBtn: document.getElementById("conflict-dismiss-btn"),
    discardConfirmPanel: document.getElementById("discard-confirm-panel"),
    confirmDiscardBtn: document.getElementById("confirm-discard-btn"),
    cancelDiscardBtn: document.getElementById("cancel-discard-btn"),
    editorForm: document.getElementById("editor-form"),
    noteTitleInput: document.getElementById("note-title-input"),
    titleCounter: document.getElementById("title-counter"),
    saveNoteBtn: document.getElementById("save-note-btn"),
    cancelEditBtn: document.getElementById("cancel-edit-btn"),
    tabWriteBtn: document.getElementById("tab-write-btn"),
    tabPreviewBtn: document.getElementById("tab-preview-btn"),
    tabSplitBtn: document.getElementById("tab-split-btn"),
    editorPanes: document.getElementById("editor-panes"),
    noteBodyInput: document.getElementById("note-body-input"),
    bodyCounter: document.getElementById("body-counter"),
    livePreviewContent: document.getElementById("live-preview-content"),
    importConflictPanel: document.getElementById("import-conflict-panel"),
    importConflictText: document.getElementById("import-conflict-text"),
    importConflictList: document.getElementById("import-conflict-list"),
    importReplaceBtn: document.getElementById("import-replace-btn"),
    importSkipBtn: document.getElementById("import-skip-btn"),
    importCancelBtn: document.getElementById("import-cancel-btn")
  };

  function formatDate(isoString) {
    if (!isoString) return "";
    const date = new Date(isoString);
    if (Number.isNaN(date.getTime())) return "";
    return dateFormatter.format(date);
  }

  function setTimeElement(timeEl, isoString) {
    timeEl.setAttribute("datetime", isoString || "");
    timeEl.setAttribute("title", isoString || "");
    timeEl.textContent = formatDate(isoString);
  }

  /**
   * Announce status or error feedback via accessible live regions.
   */
  function showMessage(text, isError) {
    if (statusTimerId) {
      clearTimeout(statusTimerId);
      statusTimerId = null;
    }

    dom.statusRegion.hidden = true;
    dom.alertRegion.hidden = true;

    if (!text) return;

    const target = isError ? dom.alertRegion : dom.statusRegion;
    target.textContent = text;
    target.hidden = false;

    statusTimerId = setTimeout(() => {
      target.hidden = true;
      target.textContent = "";
      statusTimerId = null;
    }, STATUS_TIMEOUT_MS);
  }

  function renderBanners() {
    if (appState.storageWarning) {
      dom.storageBannerText.textContent = appState.storageWarning;
      dom.storageBanner.hidden = false;
    } else {
      dom.storageBanner.hidden = true;
    }

    if (appState.markdownWarning) {
      dom.markdownBannerText.textContent = appState.markdownWarning;
      dom.markdownBanner.hidden = false;
    } else {
      dom.markdownBanner.hidden = true;
    }
  }

  /**
   * Render Markdown safely into a container.
   * This is the ONLY place `innerHTML` is used in the application, and only
   * when `Markdown.isMarkdownAvailable()` guarantees DOMPurify sanitized output.
   */
  function renderSafeMarkdownInto(container, markdownSource) {
    if (Markdown.isMarkdownAvailable()) {
      container.innerHTML = Markdown.renderMarkdown(markdownSource);
    } else {
      container.textContent = markdownSource;
    }
  }

  function getFilteredNotes() {
    const query = appState.searchTerm.trim().toLowerCase();
    if (!query) return appState.notes;

    return appState.notes.filter((note) => {
      return (
        note.title.toLowerCase().includes(query) ||
        note.body.toLowerCase().includes(query)
      );
    });
  }

  function getSelectedNote() {
    if (!appState.selectedId) return null;
    return appState.notes.find((n) => n.id === appState.selectedId) || null;
  }

  function renderNoteList() {
    const filtered = getFilteredNotes();
    const total = appState.notes.length;
    const isSearching = appState.searchTerm.trim() !== "";

    dom.clearSearchBtn.hidden = !isSearching;

    if (isSearching) {
      dom.listSummary.textContent = `Showing ${filtered.length} of ${total} ${total === 1 ? "note" : "notes"}`;
    } else {
      dom.listSummary.textContent = `${total} ${total === 1 ? "note" : "notes"}`;
    }

    dom.noteList.textContent = "";

    if (filtered.length === 0) {
      dom.sidebarEmpty.hidden = false;
      dom.sidebarEmptyText.textContent = isSearching
        ? "No matching notes found."
        : "No notes yet. Create your first note to get started.";
      return;
    }

    dom.sidebarEmpty.hidden = true;
    const fragment = document.createDocumentFragment();

    for (const note of filtered) {
      const li = document.createElement("li");
      li.className = "note-list-item";

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "note-list-btn";
      btn.dataset.noteId = note.id;
      if (note.id === appState.selectedId && appState.mode !== MODE.NEW) {
        btn.setAttribute("aria-current", "true");
      }

      const titleSpan = document.createElement("span");
      titleSpan.className = "note-item-title";
      titleSpan.textContent = note.title;

      const previewSpan = document.createElement("span");
      previewSpan.className = "note-item-preview";
      previewSpan.textContent = Markdown.makePreview(note.body, 80) || "Empty note";

      const timeEl = document.createElement("time");
      timeEl.className = "note-item-date";
      setTimeElement(timeEl, note.createdAt);

      btn.appendChild(titleSpan);
      btn.appendChild(previewSpan);
      btn.appendChild(timeEl);
      li.appendChild(btn);
      fragment.appendChild(li);
    }

    dom.noteList.appendChild(fragment);
  }

  function renderNoteView() {
    const isDetailMobile =
      appState.mode === MODE.EDIT ||
      appState.mode === MODE.NEW ||
      Boolean(getSelectedNote()) ||
      Boolean(appState.pendingImport);
    dom.appShell.classList.toggle("mobile-detail", isDetailMobile);

    dom.importConflictPanel.hidden = !appState.pendingImport;
    if (appState.pendingImport) {
      const conflicts = appState.pendingImport.conflicts;
      dom.importConflictText.textContent =
        `${conflicts.length} imported ${conflicts.length === 1 ? "note shares an ID" : "notes share IDs"} with existing notes. Choose whether to replace them or skip conflicts.`;
      dom.importConflictList.textContent = "";
      for (const item of conflicts.slice(0, 10)) {
        const li = document.createElement("li");
        li.textContent = item.title;
        dom.importConflictList.appendChild(li);
      }
      if (conflicts.length > 10) {
        const li = document.createElement("li");
        li.textContent = `...and ${conflicts.length - 10} more`;
        dom.importConflictList.appendChild(li);
      }
    }

    if (appState.mode === MODE.EDIT || appState.mode === MODE.NEW) {
      dom.emptyView.hidden = true;
      dom.noteView.hidden = true;
      dom.noteEditor.hidden = false;
      renderEditorChrome();
      return;
    }

    dom.noteEditor.hidden = true;
    const note = getSelectedNote();

    if (!note) {
      dom.noteView.hidden = true;
      dom.emptyView.hidden = false;
      if (appState.notes.length === 0) {
        dom.emptyViewHeading.textContent = "No notes yet";
        dom.emptyViewBody.textContent =
          "Create your first Markdown note. Notes are saved locally in your browser.";
      } else {
        dom.emptyViewHeading.textContent = "Select a note";
        dom.emptyViewBody.textContent =
          "Choose a note from the sidebar or create a new one.";
      }
      return;
    }

    dom.emptyView.hidden = true;
    dom.noteView.hidden = false;

    dom.viewNoteTitle.textContent = note.title;
    setTimeElement(dom.viewCreatedTime, note.createdAt);

    const wasEdited = note.updatedAt && note.updatedAt !== note.createdAt;
    dom.viewEditedWrapper.hidden = !wasEdited;
    if (wasEdited) {
      setTimeElement(dom.viewUpdatedTime, note.updatedAt);
    }

    if (note.body.trim() === "") {
      dom.noteViewBody.textContent = "";
      dom.noteViewBody.hidden = true;
      dom.noteViewEmptyBody.hidden = false;
    } else {
      dom.noteViewEmptyBody.hidden = true;
      dom.noteViewBody.hidden = false;
      renderSafeMarkdownInto(dom.noteViewBody, note.body);
    }

    const showDeleteConfirm = appState.pendingDeleteId === note.id;
    dom.deleteConfirmPanel.hidden = !showDeleteConfirm;
    if (showDeleteConfirm) {
      dom.deleteConfirmHeading.textContent = `Delete "${note.title}"? This action cannot be undone.`;
    }
  }

  function renderEditorChrome() {
    dom.editorPanes.classList.remove("mode-write", "mode-preview", "mode-split");
    dom.editorPanes.classList.add(`mode-${appState.editorTab}`);

    dom.tabWriteBtn.setAttribute("aria-selected", String(appState.editorTab === EDITOR_TAB.WRITE));
    dom.tabPreviewBtn.setAttribute("aria-selected", String(appState.editorTab === EDITOR_TAB.PREVIEW));
    dom.tabSplitBtn.setAttribute("aria-selected", String(appState.editorTab === EDITOR_TAB.SPLIT));

    dom.titleCounter.textContent = `${dom.noteTitleInput.value.length} / ${Storage.TITLE_MAX_LENGTH}`;
    dom.bodyCounter.textContent =
      `${dom.noteBodyInput.value.length.toLocaleString()} / ${Storage.BODY_MAX_LENGTH.toLocaleString()}`;

    dom.discardConfirmPanel.hidden = !appState.pendingDiscardCallback;

    if (appState.pendingConflict) {
      dom.tabConflictText.textContent = appState.pendingConflict.message;
      dom.tabConflictBanner.hidden = false;
      dom.conflictReloadBtn.hidden = appState.pendingConflict.deletedElsewhere;
    } else {
      dom.tabConflictBanner.hidden = true;
    }
  }

  function renderLivePreview() {
    const md = dom.noteBodyInput.value;
    if (md.trim() === "") {
      dom.livePreviewContent.textContent = "Nothing to preview yet.";
      return;
    }
    renderSafeMarkdownInto(dom.livePreviewContent, md);
  }

  function scheduleLivePreview() {
    if (previewTimerId) {
      clearTimeout(previewTimerId);
    }
    previewTimerId = setTimeout(() => {
      previewTimerId = null;
      renderLivePreview();
    }, PREVIEW_DEBOUNCE_MS);
  }

  function updateDirtyFlag() {
    const titleChanged = dom.noteTitleInput.value !== appState.editorSnapshot.title;
    const bodyChanged = dom.noteBodyInput.value !== appState.editorSnapshot.body;
    appState.dirty = titleChanged || bodyChanged;
    renderEditorChrome();
  }

  /**
   * Guard navigation when the editor has unsaved changes.
   * Uses an in-page confirmation bar instead of window.confirm().
   */
  function guardUnsavedChanges(onProceed) {
    if ((appState.mode !== MODE.EDIT && appState.mode !== MODE.NEW) || !appState.dirty) {
      onProceed();
      return;
    }

    appState.pendingDiscardCallback = onProceed;
    renderEditorChrome();
    dom.confirmDiscardBtn.focus();
  }

  function openEditor(mode, note) {
    appState.mode = mode;
    appState.dirty = false;
    appState.pendingDeleteId = null;
    appState.pendingDiscardCallback = null;
    appState.pendingConflict = null;

    if (mode === MODE.NEW) {
      appState.editorSnapshot = { title: "", body: "", updatedAt: null };
      dom.noteTitleInput.value = "";
      dom.noteBodyInput.value = "";
    } else if (note) {
      appState.selectedId = note.id;
      appState.editorSnapshot = {
        title: note.title,
        body: note.body,
        updatedAt: note.updatedAt
      };
      dom.noteTitleInput.value = note.title;
      dom.noteBodyInput.value = note.body;
    }

    renderNoteList();
    renderNoteView();
    renderLivePreview();
    dom.noteTitleInput.focus();
  }

  function saveNote() {
    const title = dom.noteTitleInput.value;
    const body = dom.noteBodyInput.value;

    const result =
      appState.mode === MODE.NEW
        ? Storage.createNote({ title, body })
        : Storage.updateNote(appState.selectedId, { title, body });

    if (result.storageAvailable === false && result.error) {
      appState.storageWarning = result.error;
      renderBanners();
    }

    // If storage failed due to quota/block, the note was still kept in memory for the session.
    if (!result.ok && !result.note) {
      showMessage(result.error, true);
      return;
    }

    if (result.notes) {
      appState.notes = result.notes;
    } else if (result.note) {
      const idx = appState.notes.findIndex((n) => n.id === result.note.id);
      if (idx >= 0) {
        appState.notes[idx] = result.note;
      } else {
        appState.notes.unshift(result.note);
      }
    }

    appState.selectedId = result.note.id;
    appState.mode = MODE.VIEW;
    appState.dirty = false;
    appState.pendingConflict = null;
    appState.pendingDiscardCallback = null;

    renderNoteList();
    renderNoteView();

    if (result.ok) {
      showMessage(`Saved "${result.note.title}".`, false);
    } else {
      showMessage(`Saved in memory only: ${result.error}`, true);
    }

    dom.editNoteBtn.focus();
  }

  function confirmDelete(noteId) {
    if (!noteId) return;
    appState.pendingDeleteId = noteId;
    renderNoteView();
    dom.confirmDeleteBtn.focus();
  }

  function executeDelete(noteId) {
    const visibleBefore = getFilteredNotes();
    const deletedIndex = visibleBefore.findIndex((n) => n.id === noteId);
    const deletedNote = appState.notes.find((n) => n.id === noteId);

    const result = Storage.deleteNote(noteId);
    appState.pendingDeleteId = null;

    if (result.storageAvailable === false && result.error) {
      appState.storageWarning = result.error;
      renderBanners();
    }

    if (!result.ok && !result.deletedId) {
      showMessage(result.error, true);
      return;
    }

    appState.notes = result.notes || appState.notes.filter((n) => n.id !== noteId);

    // Choose the next note in the list (or previous if the last item was deleted).
    const remainingVisible = getFilteredNotes();
    if (remainingVisible.length > 0) {
      const nextIndex = Math.min(Math.max(deletedIndex, 0), remainingVisible.length - 1);
      appState.selectedId = remainingVisible[nextIndex].id;
    } else if (appState.notes.length > 0) {
      appState.selectedId = appState.notes[0].id;
    } else {
      appState.selectedId = null;
    }

    appState.mode = MODE.VIEW;
    renderNoteList();
    renderNoteView();

    const deletedTitle = deletedNote ? deletedNote.title : "note";
    showMessage(
      result.ok ? `Deleted "${deletedTitle}".` : `Deleted in memory only: ${result.error}`,
      !result.ok
    );

    if (appState.selectedId) {
      const nextBtn = dom.noteList.querySelector(`[data-note-id="${CSS.escape(appState.selectedId)}"]`);
      if (nextBtn) {
        nextBtn.focus();
        return;
      }
    }
    dom.newNoteBtn.focus();
  }

  function handleExport() {
    const res = Storage.exportJSON();
    if (!res.ok) {
      showMessage(res.error || "Could not export notes.", true);
      return;
    }

    const blob = new Blob([res.json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const dateStamp = new Date().toISOString().slice(0, 10);

    const link = document.createElement("a");
    link.href = url;
    link.download = `${EXPORT_FILENAME_PREFIX}-${dateStamp}.json`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);

    // Defer revocation briefly so browsers finish initiating the download stream.
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showMessage(`Exported ${res.count} ${res.count === 1 ? "note" : "notes"}.`, false);
  }

  function applyImportResult(res) {
    if (res.storageAvailable === false && res.error) {
      appState.storageWarning = res.error;
      renderBanners();
    }

    if (res.notes) {
      appState.notes = res.notes;
      if (!getSelectedNote() && appState.notes.length > 0) {
        appState.selectedId = appState.notes[0].id;
      }
    }

    appState.pendingImport = null;
    renderNoteList();
    renderNoteView();

    if (!res.ok && !res.notes) {
      showMessage(res.error || "Import failed.", true);
      return;
    }

    const summary = `Import complete: ${res.added} added, ${res.updated} updated, ${res.skipped} skipped.`;
    showMessage(res.ok ? summary : `${summary} (${res.error})`, !res.ok);
  }

  async function handleImportFile(file) {
    if (!file) return;
    if (file.size > Storage.IMPORT_MAX_BYTES) {
      showMessage(Storage.MESSAGES.IMPORT_TOO_LARGE, true);
      return;
    }

    let text;
    try {
      text = await file.text();
    } catch (_err) {
      showMessage("Could not read the selected file.", true);
      return;
    }

    const res = Storage.importJSON(text);
    if (res.needsConfirmation) {
      appState.pendingImport = {
        text,
        conflicts: res.conflicts,
        pendingNewCount: res.pendingNewCount,
        skipped: res.skipped
      };
      renderNoteView();
      dom.importReplaceBtn.focus();
      return;
    }

    applyImportResult(res);
  }

  function getSystemTheme() {
    if (typeof window.matchMedia === "function" && window.matchMedia("(prefers-color-scheme: dark)").matches) {
      return THEME.DARK;
    }
    return THEME.LIGHT;
  }

  function readStoredTheme() {
    try {
      const saved = window.localStorage ? window.localStorage.getItem(THEME_STORAGE_KEY) : null;
      return saved === THEME.LIGHT || saved === THEME.DARK ? saved : null;
    } catch (_err) {
      return null;
    }
  }

  function writeStoredTheme(theme) {
    try {
      if (window.localStorage) {
        window.localStorage.setItem(THEME_STORAGE_KEY, theme);
      }
    } catch (_err) {
      // Theme still applies for the current session when storage is blocked or full.
    }
  }

  function applyTheme(theme, persist) {
    const resolved = theme === THEME.DARK ? THEME.DARK : THEME.LIGHT;
    document.documentElement.dataset.theme = resolved;
    const isDark = resolved === THEME.DARK;
    dom.themeToggleBtn.setAttribute("aria-pressed", String(isDark));
    dom.themeToggleBtn.textContent = isDark ? "Light theme" : "Dark theme";
    if (persist) {
      writeStoredTheme(resolved);
    }
  }

  function initTheme() {
    const saved = readStoredTheme();
    if (saved) {
      applyTheme(saved, false);
    } else {
      const isSystemDark = getSystemTheme() === THEME.DARK;
      dom.themeToggleBtn.setAttribute("aria-pressed", String(isSystemDark));
      dom.themeToggleBtn.textContent = isSystemDark ? "Light theme" : "Dark theme";
    }
  }

  function toggleTheme() {
    const current = document.documentElement.dataset.theme || getSystemTheme();
    const next = current === THEME.DARK ? THEME.LIGHT : THEME.DARK;
    applyTheme(next, true);
  }

  /**
   * Sync notes when another browser tab modifies localStorage.
   * Never silently overwrites an open editor; warns the user in-page instead.
   */
  function handleStorageEvent(event) {
    if (event.key === THEME_STORAGE_KEY) {
      if (event.newValue === THEME.LIGHT || event.newValue === THEME.DARK) {
        applyTheme(event.newValue, false);
      }
      return;
    }

    if (event.key !== Storage.STORAGE_KEY && event.key !== null) {
      return;
    }

    const loadRes = Storage.loadNotes();
    appState.notes = loadRes.notes || [];

    if (!loadRes.ok && loadRes.error) {
      appState.storageWarning = loadRes.error;
    } else if (loadRes.warning) {
      appState.storageWarning = loadRes.warning;
    }
    renderBanners();

    if (appState.mode === MODE.EDIT && appState.selectedId) {
      const updatedRemote = appState.notes.find((n) => n.id === appState.selectedId);
      if (!updatedRemote) {
        appState.pendingConflict = {
          deletedElsewhere: true,
          message:
            "This note was deleted in another tab. Saving will keep your copy, or Cancel to discard."
        };
      } else if (
        updatedRemote.updatedAt !== appState.editorSnapshot.updatedAt ||
        updatedRemote.title !== appState.editorSnapshot.title ||
        updatedRemote.body !== appState.editorSnapshot.body
      ) {
        appState.pendingConflict = {
          deletedElsewhere: false,
          remoteNote: updatedRemote,
          message:
            "This note was modified in another tab. Load the latest version or keep editing yours."
        };
      }
      renderNoteList();
      renderEditorChrome();
      return;
    }

    if (appState.mode === MODE.VIEW && appState.selectedId && !getSelectedNote()) {
      appState.selectedId = appState.notes.length > 0 ? appState.notes[0].id : null;
      showMessage("The open note was deleted in another tab.", false);
    } else if (appState.mode === MODE.VIEW && !appState.selectedId && appState.notes.length > 0) {
      appState.selectedId = appState.notes[0].id;
    }

    renderNoteList();
    renderNoteView();
  }

  function setEditorTab(tabName) {
    appState.editorTab = tabName;
    if (tabName === EDITOR_TAB.PREVIEW || tabName === EDITOR_TAB.SPLIT) {
      renderLivePreview();
    }
    renderEditorChrome();
  }

  function wireEvents() {
    dom.newNoteBtn.addEventListener("click", () => {
      guardUnsavedChanges(() => openEditor(MODE.NEW, null));
    });

    dom.emptyNewNoteBtn.addEventListener("click", () => {
      openEditor(MODE.NEW, null);
    });

    // Event delegation on the note list
    dom.noteList.addEventListener("click", (event) => {
      const btn = event.target.closest("[data-note-id]");
      if (!btn) return;
      const targetId = btn.dataset.noteId;

      guardUnsavedChanges(() => {
        appState.selectedId = targetId;
        appState.mode = MODE.VIEW;
        appState.dirty = false;
        appState.pendingDeleteId = null;
        appState.pendingDiscardCallback = null;
        renderNoteList();
        renderNoteView();
      });
    });

    dom.backToListBtn.addEventListener("click", () => {
      guardUnsavedChanges(() => {
        appState.selectedId = null;
        appState.mode = MODE.VIEW;
        appState.dirty = false;
        appState.pendingDeleteId = null;
        appState.pendingDiscardCallback = null;
        renderNoteList();
        renderNoteView();
      });
    });

    dom.searchInput.addEventListener("input", () => {
      appState.searchTerm = dom.searchInput.value;
      renderNoteList();
    });

    dom.clearSearchBtn.addEventListener("click", () => {
      appState.searchTerm = "";
      dom.searchInput.value = "";
      renderNoteList();
      dom.searchInput.focus();
    });

    dom.editNoteBtn.addEventListener("click", () => {
      const note = getSelectedNote();
      if (note) openEditor(MODE.EDIT, note);
    });

    dom.deleteNoteBtn.addEventListener("click", () => {
      if (appState.selectedId) confirmDelete(appState.selectedId);
    });

    dom.confirmDeleteBtn.addEventListener("click", () => {
      if (appState.pendingDeleteId) executeDelete(appState.pendingDeleteId);
    });

    dom.cancelDeleteBtn.addEventListener("click", () => {
      appState.pendingDeleteId = null;
      renderNoteView();
      dom.deleteNoteBtn.focus();
    });

    dom.editorForm.addEventListener("submit", (event) => {
      event.preventDefault();
      saveNote();
    });

    dom.cancelEditBtn.addEventListener("click", () => {
      const wasNew = appState.mode === MODE.NEW;
      guardUnsavedChanges(() => {
        appState.mode = MODE.VIEW;
        appState.dirty = false;
        appState.pendingDiscardCallback = null;
        appState.pendingConflict = null;
        renderNoteList();
        renderNoteView();
        if (wasNew && !getSelectedNote()) {
          dom.newNoteBtn.focus();
        } else if (getSelectedNote()) {
          dom.editNoteBtn.focus();
        }
      });
    });

    dom.confirmDiscardBtn.addEventListener("click", () => {
      const cb = appState.pendingDiscardCallback;
      appState.pendingDiscardCallback = null;
      appState.dirty = false;
      if (typeof cb === "function") cb();
    });

    dom.cancelDiscardBtn.addEventListener("click", () => {
      appState.pendingDiscardCallback = null;
      renderEditorChrome();
      dom.noteBodyInput.focus();
    });

    dom.noteTitleInput.addEventListener("input", updateDirtyFlag);
    dom.noteBodyInput.addEventListener("input", () => {
      updateDirtyFlag();
      scheduleLivePreview();
    });

    dom.tabWriteBtn.addEventListener("click", () => setEditorTab(EDITOR_TAB.WRITE));
    dom.tabPreviewBtn.addEventListener("click", () => setEditorTab(EDITOR_TAB.PREVIEW));
    dom.tabSplitBtn.addEventListener("click", () => setEditorTab(EDITOR_TAB.SPLIT));

    dom.conflictReloadBtn.addEventListener("click", () => {
      if (appState.pendingConflict && appState.pendingConflict.remoteNote) {
        openEditor(MODE.EDIT, appState.pendingConflict.remoteNote);
        showMessage("Loaded latest version from another tab.", false);
      }
    });

    dom.conflictDismissBtn.addEventListener("click", () => {
      appState.pendingConflict = null;
      renderEditorChrome();
      dom.noteBodyInput.focus();
    });

    dom.exportBtn.addEventListener("click", handleExport);
    dom.importBtn.addEventListener("click", () => {
      guardUnsavedChanges(() => dom.importFileInput.click());
    });
    dom.themeToggleBtn.addEventListener("click", toggleTheme);

    dom.importFileInput.addEventListener("change", () => {
      const file = dom.importFileInput.files && dom.importFileInput.files[0];
      dom.importFileInput.value = "";
      if (file) handleImportFile(file);
    });

    dom.importReplaceBtn.addEventListener("click", () => {
      if (!appState.pendingImport) return;
      const res = Storage.importJSON(appState.pendingImport.text, { overwriteConflicts: true });
      applyImportResult(res);
    });

    dom.importSkipBtn.addEventListener("click", () => {
      if (!appState.pendingImport) return;
      const res = Storage.importJSON(appState.pendingImport.text, { overwriteConflicts: false });
      applyImportResult(res);
    });

    dom.importCancelBtn.addEventListener("click", () => {
      appState.pendingImport = null;
      renderNoteView();
      showMessage("Import cancelled.", false);
    });

    // Keyboard shortcut: Ctrl/Cmd+S saves when editing without trapping Tab
    document.addEventListener("keydown", (event) => {
      const isSaveShortcut = (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s";
      if (isSaveShortcut && (appState.mode === MODE.EDIT || appState.mode === MODE.NEW)) {
        event.preventDefault();
        saveNote();
      }
    });

    window.addEventListener("storage", handleStorageEvent);

    window.addEventListener("beforeunload", (event) => {
      if ((appState.mode === MODE.EDIT || appState.mode === MODE.NEW) && appState.dirty) {
        event.preventDefault();
        event.returnValue = "";
      }
    });
  }

  function init() {
    initTheme();
    const loadResult = Storage.loadNotes();
    appState.notes = loadResult.notes || [];

    if (!loadResult.ok && loadResult.error) {
      appState.storageWarning = loadResult.error;
    } else if (loadResult.warning) {
      appState.storageWarning = loadResult.warning;
    }

    if (appState.notes.length > 0 && window.innerWidth > 820) {
      appState.selectedId = appState.notes[0].id;
    }

    wireEvents();
    renderBanners();
    renderNoteList();
    renderNoteView();
  }

  init();
})();
