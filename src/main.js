/**
 * main.js  –  Application orchestrator
 *
 * Features:
 *  1. Load 3DGS file (.splat / .ply / .ksplat)
 *  2. Mouse navigation  (handled internally by GaussianSplats3D / OrbitControls)
 *  3. Click-to-place annotation pins (world-space, with HTML overlay labels)
 *  4. Per-annotation modal: title, comment, photo & PDF attachments
 *  5. Export annotations as JSON  (attachments base64-embedded)
 *  6. Import annotations from JSON
 */

import './style.css';
import { SplatViewer } from './viewer.js';

// ─────────────────────────────────────────────────────────────────────────────
// State
// ─────────────────────────────────────────────────────────────────────────────

/** @type {SplatViewer|null} */
let viewer = null;

/**
 * annotations: Map<id:string, AnnotationRecord>
 *
 * AnnotationRecord = {
 *   id:          string,
 *   num:         number,           // display number (1-based)
 *   position:    { x, y, z },
 *   title:       string,
 *   comment:     string,
 *   attachments: AttachmentRecord[],
 *   createdAt:   string,           // ISO-8601
 * }
 *
 * AttachmentRecord = {
 *   name: string,
 *   type: string,   // MIME
 *   data: string,   // base-64
 * }
 */
const annotations = new Map();
let nextNum       = 1;

// Modal state
let pendingPosition  = null;   // set when user clicks to place a new annotation
let editingId        = null;   // id of annotation currently open in modal
let pendingAttachments = [];   // attachments being edited in the modal

// ─────────────────────────────────────────────────────────────────────────────
// DOM references
// ─────────────────────────────────────────────────────────────────────────────

const $ = (id) => document.getElementById(id);

const elViewerContainer  = $('viewer-container');
const elViewerPlaceholder= $('viewer-placeholder');
const elAnnotateOverlay  = $('annotation-overlay');
const elAnnotateHint     = $('annotate-hint');
const elAnnotationList   = $('annotation-list');
const elAnnotationCount  = $('annotation-count');

const btnLoad            = $('btn-load');
const fileInput          = $('file-input');
const btnLoadPlaceholder = $('btn-load-placeholder');
const btnAnnotate        = $('btn-annotate');
const btnExport          = $('btn-export');
const btnImport          = $('btn-import');
const importInput        = $('import-input');

const btnCancelAnnotate  = $('btn-cancel-annotate');

const modalBackdrop      = $('modal-backdrop');
const modalHeading       = $('modal-heading');
const fieldTitle         = $('field-title');
const fieldComment       = $('field-comment');
const attachmentInput    = $('attachment-input');
const attachmentPreview  = $('attachment-preview');
const attachDropZone     = $('attachment-drop-zone');
const btnAttach          = $('btn-attach');
const modalClose         = $('modal-close');
const modalCancel        = $('modal-cancel');
const modalSave          = $('modal-save');
const modalDelete        = $('modal-delete');

const loadingOverlay     = $('loading-overlay');
const loadingMessage     = $('loading-message');

// ─────────────────────────────────────────────────────────────────────────────
// Utilities
// ─────────────────────────────────────────────────────────────────────────────

function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

function showLoading(msg = '処理中...') {
  loadingMessage.textContent = msg;
  loadingOverlay.classList.remove('hidden');
}

function hideLoading() {
  loadingOverlay.classList.add('hidden');
}

/** Read a File as base-64 data URL. */
function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload  = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

/** Trigger download of a blob/url with a given filename. */
function downloadFile(content, filename, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

// ─────────────────────────────────────────────────────────────────────────────
// Viewer initialisation
// ─────────────────────────────────────────────────────────────────────────────

function initViewer() {
  viewer = new SplatViewer(elViewerContainer);

  viewer.onAnnotationPlace = (position) => {
    // Store the pending position and open the modal to fill in details
    pendingPosition = position;
    openModal(null, position);
  };

  // Continuous label-position update loop
  function updateLabels() {
    if (viewer) {
      for (const [id, annot] of annotations) {
        const pinEl = document.getElementById(`pin-${id}`);
        if (!pinEl) continue;

        const screen = viewer.projectToScreen(annot.position);
        if (screen) {
          pinEl.style.left    = `${screen.x}px`;
          pinEl.style.top     = `${screen.y}px`;
          pinEl.style.display = '';
        } else {
          pinEl.style.display = 'none';
        }
      }
    }
    requestAnimationFrame(updateLabels);
  }
  requestAnimationFrame(updateLabels);
}

// ─────────────────────────────────────────────────────────────────────────────
// File loading
// ─────────────────────────────────────────────────────────────────────────────

async function loadSplatFile(file) {
  if (!viewer) initViewer();

  showLoading(`3DGSファイルを読み込み中: ${file.name}`);
  try {
    await viewer.loadFile(file);
    elViewerPlaceholder.classList.add('hidden');
    btnAnnotate.disabled = false;
    btnExport.disabled   = false;
  } catch (err) {
    console.error(err);
    alert(`ファイルの読み込みに失敗しました。\n\n${err.message ?? err}`);
  } finally {
    hideLoading();
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Annotation mode
// ─────────────────────────────────────────────────────────────────────────────

function setAnnotationMode(on) {
  viewer?.setAnnotationMode(on);
  btnAnnotate.classList.toggle('active', on);
  elAnnotateHint.classList.toggle('hidden', !on);
}

// ─────────────────────────────────────────────────────────────────────────────
// Annotation CRUD
// ─────────────────────────────────────────────────────────────────────────────

function addAnnotation(id, num, position, title, comment, attachments, createdAt) {
  const record = { id, num, position, title, comment, attachments, createdAt };
  annotations.set(id, record);
  _createPin(record);
  renderAnnotationList();
}

function updateAnnotation(id, title, comment, attachments) {
  const record = annotations.get(id);
  if (!record) return;
  record.title       = title;
  record.comment     = comment;
  record.attachments = attachments;
  _updatePin(record);
  renderAnnotationList();
}

function deleteAnnotation(id) {
  annotations.delete(id);
  const pin = document.getElementById(`pin-${id}`);
  if (pin) pin.remove();
  // Re-number remaining annotations
  let n = 1;
  for (const [, rec] of annotations) { rec.num = n++; }
  nextNum = n;
  renderAnnotationList();
  _refreshAllPins();
}

// ─────────────────────────────────────────────────────────────────────────────
// HTML pin overlay helpers
// ─────────────────────────────────────────────────────────────────────────────

function _createPin(record) {
  const pin = document.createElement('div');
  pin.className  = 'annotation-pin';
  pin.id         = `pin-${record.id}`;
  pin.innerHTML  = `
    <div class="pin-badge">
      <span class="pin-badge-num">${record.num}</span>
    </div>
    <div class="pin-label">${_escape(record.title || `アノテーション ${record.num}`)}</div>
  `;
  pin.addEventListener('click', () => openModal(record.id));
  elAnnotateOverlay.appendChild(pin);
}

function _updatePin(record) {
  const pin = document.getElementById(`pin-${record.id}`);
  if (!pin) return;
  pin.querySelector('.pin-badge-num').textContent = record.num;
  pin.querySelector('.pin-label').textContent     = record.title || `アノテーション ${record.num}`;
}

function _refreshAllPins() {
  for (const [, record] of annotations) _updatePin(record);
}

function _escape(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// ─────────────────────────────────────────────────────────────────────────────
// Annotation list panel
// ─────────────────────────────────────────────────────────────────────────────

function renderAnnotationList() {
  elAnnotationCount.textContent = annotations.size;

  if (annotations.size === 0) {
    elAnnotationList.innerHTML = `
      <p class="empty-state">
        アノテーションはありません<br/>
        <small>3DGSを読み込み後、アノテーション追加ボタンをクリックしてシーン上に配置できます。</small>
      </p>`;
    return;
  }

  elAnnotationList.innerHTML = '';
  for (const [, rec] of annotations) {
    const card = document.createElement('div');
    card.className = 'annotation-card';
    card.dataset.id = rec.id;

    const attachInfo = rec.attachments.length
      ? `<div class="card-attach-icon">📎 ${rec.attachments.length}件の添付</div>`
      : '';

    card.innerHTML = `
      <div class="card-num">${rec.num}</div>
      <div class="card-body">
        <div class="card-title">${_escape(rec.title || `アノテーション ${rec.num}`)}</div>
        <div class="card-comment">${_escape(rec.comment || '（コメントなし）')}</div>
        ${attachInfo}
      </div>
    `;
    card.addEventListener('click', () => openModal(rec.id));
    elAnnotationList.appendChild(card);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Modal
// ─────────────────────────────────────────────────────────────────────────────

function openModal(id, position = null) {
  editingId = id;

  if (id) {
    // Edit existing annotation
    const rec          = annotations.get(id);
    modalHeading.textContent = `アノテーション #${rec.num}`;
    fieldTitle.value         = rec.title;
    fieldComment.value       = rec.comment;
    pendingAttachments       = rec.attachments.map((a) => ({ ...a }));
    modalDelete.classList.remove('hidden');
  } else {
    // New annotation
    modalHeading.textContent = 'アノテーションを追加';
    fieldTitle.value         = '';
    fieldComment.value       = '';
    pendingAttachments       = [];
    modalDelete.classList.add('hidden');
  }

  renderAttachmentPreview();
  modalBackdrop.classList.remove('hidden');
  fieldTitle.focus();

  // Exit annotation mode while modal is open so OrbitControls works
  setAnnotationMode(false);
}

function closeModal() {
  modalBackdrop.classList.add('hidden');
  editingId          = null;
  pendingPosition    = null;
  pendingAttachments = [];
  attachmentPreview.innerHTML = '';
}

async function saveModal() {
  const title   = fieldTitle.value.trim();
  const comment = fieldComment.value.trim();

  if (editingId) {
    // Update
    updateAnnotation(editingId, title, comment, [...pendingAttachments]);
  } else if (pendingPosition) {
    // Create
    const id  = uid();
    const num = nextNum++;
    addAnnotation(id, num, pendingPosition, title, comment, [...pendingAttachments], new Date().toISOString());
  }

  closeModal();
}

// Attachment helpers ──────────────────────────────────────────────────────────

async function handleFiles(files) {
  const MAX_SIZE = 10 * 1024 * 1024; // 10 MB
  for (const file of files) {
    if (file.size > MAX_SIZE) {
      alert(`${file.name} は10MBを超えているため追加できません。`);
      continue;
    }
    const data = await fileToBase64(file);
    pendingAttachments.push({ name: file.name, type: file.type, data });
  }
  renderAttachmentPreview();
}

function renderAttachmentPreview() {
  attachmentPreview.innerHTML = '';
  pendingAttachments.forEach((att, idx) => {
    const wrap = document.createElement('div');
    wrap.className = 'attach-thumb';

    if (att.type.startsWith('image/')) {
      const img = document.createElement('img');
      img.src = att.data;
      img.alt = att.name;
      wrap.appendChild(img);
    } else {
      // PDF or other
      const icon = document.createElement('div');
      icon.className = 'pdf-icon';
      icon.textContent = '📄';
      const name = document.createElement('div');
      name.className = 'pdf-name';
      name.textContent = att.name;
      wrap.appendChild(icon);
      wrap.appendChild(name);
    }

    const removeBtn = document.createElement('button');
    removeBtn.className   = 'attach-remove';
    removeBtn.textContent = '×';
    removeBtn.title       = '削除';
    removeBtn.addEventListener('click', () => {
      pendingAttachments.splice(idx, 1);
      renderAttachmentPreview();
    });
    wrap.appendChild(removeBtn);
    attachmentPreview.appendChild(wrap);
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// Export
// ─────────────────────────────────────────────────────────────────────────────

function exportAnnotations() {
  if (annotations.size === 0) {
    alert('エクスポートするアノテーションがありません。');
    return;
  }

  const payload = {
    version:    '1.0',
    app:        'waVVV',
    exportedAt: new Date().toISOString(),
    annotations: [...annotations.values()],
  };

  const json = JSON.stringify(payload, null, 2);
  const ts   = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  downloadFile(json, `wavvv-annotations-${ts}.json`, 'application/json');
}

// ─────────────────────────────────────────────────────────────────────────────
// Import
// ─────────────────────────────────────────────────────────────────────────────

async function importAnnotations(file) {
  try {
    const text    = await file.text();
    const payload = JSON.parse(text);

    if (!Array.isArray(payload.annotations)) {
      throw new Error('annotations フィールドが見つかりません。');
    }

    const mode = annotations.size > 0
      ? confirm('既存のアノテーションに追加しますか？\n「キャンセル」を押すと既存のアノテーションをすべて削除して置き換えます。')
      : false;

    if (!mode) {
      // Clear all
      for (const id of [...annotations.keys()]) deleteAnnotation(id);
      nextNum = 1;
    }

    let imported = 0;
    for (const rec of payload.annotations) {
      if (!rec.id || !rec.position) continue;
      // Avoid duplicate IDs
      if (annotations.has(rec.id)) rec.id = uid();
      const num = nextNum++;
      addAnnotation(
        rec.id,
        num,
        rec.position,
        rec.title       ?? '',
        rec.comment     ?? '',
        rec.attachments ?? [],
        rec.createdAt   ?? new Date().toISOString(),
      );
      imported++;
    }

    if (!viewer?.isLoaded) {
      btnExport.disabled = false;
    }

    alert(`${imported}件のアノテーションをインポートしました。`);
  } catch (err) {
    console.error(err);
    alert(`インポートに失敗しました。\n\n${err.message}`);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Event wiring
// ─────────────────────────────────────────────────────────────────────────────

// Load file
btnLoad.addEventListener('click',            () => fileInput.click());
btnLoadPlaceholder.addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', (e) => {
  const file = e.target.files?.[0];
  if (file) loadSplatFile(file);
  e.target.value = '';
});

// Drag & drop onto viewer placeholder
elViewerPlaceholder.addEventListener('dragover', (e) => {
  e.preventDefault();
  elViewerPlaceholder.style.borderColor = 'var(--accent)';
});
elViewerPlaceholder.addEventListener('dragleave', () => {
  elViewerPlaceholder.style.borderColor = '';
});
elViewerPlaceholder.addEventListener('drop', (e) => {
  e.preventDefault();
  elViewerPlaceholder.style.borderColor = '';
  const file = e.dataTransfer?.files?.[0];
  if (file) loadSplatFile(file);
});

// Annotation mode toggle
btnAnnotate.addEventListener('click', () => {
  if (!viewer?.isLoaded) return;
  setAnnotationMode(!viewer.annotationMode);
});
btnCancelAnnotate.addEventListener('click', () => setAnnotationMode(false));

// Export
btnExport.addEventListener('click', exportAnnotations);

// Import
btnImport.addEventListener('click', () => importInput.click());
importInput.addEventListener('change', (e) => {
  const file = e.target.files?.[0];
  if (file) importAnnotations(file);
  e.target.value = '';
});

// Modal buttons
modalClose.addEventListener('click',  closeModal);
modalCancel.addEventListener('click', closeModal);
modalBackdrop.addEventListener('click', (e) => {
  if (e.target === modalBackdrop) closeModal();
});
modalSave.addEventListener('click', saveModal);
modalDelete.addEventListener('click', () => {
  if (!editingId) return;
  if (confirm('このアノテーションを削除しますか？')) {
    deleteAnnotation(editingId);
    closeModal();
  }
});

// Keyboard shortcut: Esc to close modal
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (!modalBackdrop.classList.contains('hidden')) {
      closeModal();
    } else if (viewer?.annotationMode) {
      setAnnotationMode(false);
    }
  }
});

// Attachment input
btnAttach.addEventListener('click', (e) => {
  e.preventDefault();
  attachmentInput.click();
});
attachmentInput.addEventListener('change', (e) => {
  if (e.target.files?.length) handleFiles([...e.target.files]);
  e.target.value = '';
});

// Attachment drag & drop on drop zone
attachDropZone.addEventListener('dragover', (e) => {
  e.preventDefault();
  attachDropZone.classList.add('drag-over');
});
attachDropZone.addEventListener('dragleave', () => {
  attachDropZone.classList.remove('drag-over');
});
attachDropZone.addEventListener('drop', (e) => {
  e.preventDefault();
  attachDropZone.classList.remove('drag-over');
  const files = [...(e.dataTransfer?.files ?? [])].filter(
    (f) => f.type.startsWith('image/') || f.type === 'application/pdf'
  );
  if (files.length) handleFiles(files);
});

// ─────────────────────────────────────────────────────────────────────────────
// Boot
// ─────────────────────────────────────────────────────────────────────────────

initViewer();
