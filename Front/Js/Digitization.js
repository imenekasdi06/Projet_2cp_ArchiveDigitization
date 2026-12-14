
(function () {
  var MAX_FILE_BYTES = 100 * 1024 * 1024;
  var BACKEND_CHECK_TIMEOUT = 1800;
  var EXTRACTION_TIMEOUT_MS = 20 * 60 * 1000;
  var EXTRACTION_REQUEST_MAX_RETRIES = 5;
  var EXTRACTION_RETRY_BASE_DELAY_MS = 2500;
  var STALE_PROCESSING_HOURS = 12;
  var DOCUMENTS_STORAGE_KEY = 'digitizationDocuments';
  var COMPLETED_EXTRACTIONS_STORAGE_KEY = 'completedExtractions';
  var VALIDATION_SELECTION_STORAGE_KEY = 'validationSelection';
  var idCounter = 0;

  var api = new window.DigitizationApiClient();
  var backendAvailable = false;
  var listElement = document.getElementById('recentDocumentsList');
  var fileInput = document.getElementById('fileInput');
  var dropZone = document.querySelector('.drop-zone');
  var fileLayoutTypeSelect = document.getElementById('fileLayoutType');
  var totalDocsElement = document.getElementById('digitizationTotalDocs');
  var processedDocsElement = document.getElementById('digitizationProcessedDocs');
  var pendingDocsElement = document.getElementById('digitizationPendingDocs');
  var successRateElement = document.getElementById('digitizationSuccessRate');
  var totalTrendElement = document.getElementById('digitizationTotalTrend');
  var processedTrendElement = document.getElementById('digitizationProcessedTrend');
  var pendingTrendElement = document.getElementById('digitizationPendingTrend');
  var successTrendElement = document.getElementById('digitizationSuccessTrend');

  var progressIntervals = {};
  var recoveryIntervalId = null;
  function seedDocuments() {
    return [];
  }

  function normalizeStatusValue(rawStatus) {
    var value = String(rawStatus || '').trim().toLowerCase();

    if (!value) return 'pending';
    if (value === 'completed' || value === 'complete' || value === 'done' || value === 'success' || value === 'ok') return 'completed';
    if (value === 'processing' || value === 'running' || value === 'in_progress' || value === 'in-progress') return 'processing';
    if (value === 'pending' || value === 'queued' || value === 'waiting') return 'pending';
    if (value === 'cancelled' || value === 'canceled') return 'cancelled';
    if (value === 'failed' || value === 'error') return 'failed';

    return 'pending';
  }

  function getEffectiveStatus(doc) {
    var normalized = normalizeStatusValue(doc && doc.status);
    var summary = doc && doc.extractionSummary;

    if (normalized === 'failed' && summary) {
      var totalPages = Number(summary.totalPages || 0);
      var okPages = Number(summary.okPages || 0);
      var failedPages = Number(summary.failedPages || 0);
      if (totalPages > 0 && failedPages === 0 && okPages >= totalPages) {
        return 'completed';
      }
    }

    return normalized;
  }

  function formatCount(value) {
    var num = Number(value || 0);
    if (!Number.isFinite(num)) {
      return '0';
    }
    return String(Math.round(num)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }

  function computeDigitizationStats() {
    var total = documents.length;
    var completed = 0;
    var pending = 0;
    var processing = 0;
    var failed = 0;
    var cancelled = 0;

    documents.forEach(function (doc) {
      var status = getEffectiveStatus(doc);
      if (status === 'completed') {
        completed += 1;
      } else if (status === 'processing') {
        processing += 1;
      } else if (status === 'pending') {
        pending += 1;
      } else if (status === 'failed') {
        failed += 1;
      } else if (status === 'cancelled') {
        cancelled += 1;
      }
    });

    var pendingTotal = pending + processing;
    var successRate = total > 0 ? Math.round((completed / total) * 100) : 0;

    return {
      total: total,
      processed: completed,
      pending: pendingTotal,
      successRate: successRate,
      completed: completed,
      processing: processing,
      failed: failed,
      cancelled: cancelled,
    };
  }

  function updateTrendElement(element, tone, label) {
    if (!element) {
      return;
    }

    element.innerHTML = '<span class="' + tone + '">' + label + '</span> status';
  }

  function updateDigitizationStats() {
    var stats = computeDigitizationStats();
    var trendLabel = backendAvailable ? 'Live' : 'Local';

    if (totalDocsElement) {
      totalDocsElement.textContent = formatCount(stats.total);
    }

    if (processedDocsElement) {
      processedDocsElement.textContent = formatCount(stats.processed);
    }

    if (pendingDocsElement) {
      pendingDocsElement.textContent = formatCount(stats.pending);
    }

    if (successRateElement) {
      successRateElement.textContent = String(stats.successRate) + '%';
    }

    updateTrendElement(totalTrendElement, 'trend-up', trendLabel);
    updateTrendElement(processedTrendElement, stats.processed ? 'trend-up' : 'trend-down', trendLabel);
    updateTrendElement(pendingTrendElement, stats.pending ? 'trend-down' : 'trend-up', trendLabel);
    updateTrendElement(successTrendElement, stats.successRate >= 90 ? 'trend-up' : 'trend-down', trendLabel);
  }

  function normalizeDocument(raw) {
    var doc = raw || {};
    var status = normalizeStatusValue(doc.status);

    return {
      id: doc.id || nextId(),
      name: doc.name || 'Unknown.pdf',
      pages: typeof doc.pages === 'number' && doc.pages > 0 ? doc.pages : 1,
      uploadedAt: doc.uploadedAt || toUploadedDate(),
      status: status,
      progress: typeof doc.progress === 'number' ? Math.max(0, Math.min(100, doc.progress)) : 0,
      error: doc.error || null,
      source: doc.source || 'upload',
      operationId: doc.operationId || null,
      extractionSummary: doc.extractionSummary || null,
    };
  }

  function getCompletionPercent(totalPages, okPages, failedPages) {
    var total = Number(totalPages || 0);
    var ok = Number(okPages || 0);
    var failed = Number(failedPages || 0);
    var completed = ok + failed;
    if (total <= 0) {
      return 0;
    }
    return Math.max(0, Math.min(100, Math.round((completed / total) * 100)));
  }

  function parseUploadedAtMs(uploadedAt) {
    if (!uploadedAt) {
      return null;
    }

    var raw = String(uploadedAt).trim();
    if (!raw) {
      return null;
    }

    // Legacy records may only store YYYY-MM-DD; assume end-of-day to avoid false stale marks.
    if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
      raw = raw + 'T23:59:59';
    }

    var parsed = new Date(raw);
    if (Number.isNaN(parsed.getTime())) {
      return null;
    }

    return parsed.getTime();
  }

  function formatUploadedDate(uploadedAt) {
    var ts = parseUploadedAtMs(uploadedAt);
    if (ts === null) {
      return String(uploadedAt || 'unknown');
    }

    var parsed = new Date(ts);
    var yyyy = String(parsed.getFullYear());
    var mm = String(parsed.getMonth() + 1).padStart(2, '0');
    var dd = String(parsed.getDate()).padStart(2, '0');
    return yyyy + '-' + mm + '-' + dd;
  }

  function isStaleUploadDate(uploadedAt) {
    var uploadedAtMs = parseUploadedAtMs(uploadedAt);
    if (uploadedAtMs === null) {
      return false;
    }

    var ageMs = Date.now() - uploadedAtMs;
    return ageMs > (STALE_PROCESSING_HOURS * 60 * 60 * 1000);
  }

  function expireStaleProcessingDocuments() {
    var changed = false;

    documents.forEach(function (doc) {
      if (!doc) {
        return;
      }

      if (getEffectiveStatus(doc) !== 'processing') {
        return;
      }

      if (!isStaleUploadDate(doc.uploadedAt)) {
        return;
      }

      doc.status = 'failed';
      doc.operationId = null;
      doc.error = doc.error || 'This extraction became stale and was marked as failed. Re-process to run it again.';
      changed = true;
    });

    if (changed) {
      renderDocuments();
    }
  }

  function saveDocuments() {
    try {
      window.localStorage.setItem(DOCUMENTS_STORAGE_KEY, JSON.stringify(documents));
    } catch (_err) {
      // ignore storage errors
    }
  }

  function syncIdCounterFromDocuments(items) {
    items.forEach(function (doc) {
      var id = String(doc.id || '');
      var parts = id.split('_');
      var last = Number(parts[parts.length - 1]);
      if (Number.isFinite(last) && last > idCounter) {
        idCounter = last;
      }
    });
  }

  function loadDocuments() {
    try {
      var raw = window.localStorage.getItem(DOCUMENTS_STORAGE_KEY);
      if (!raw) {
        return null;
      }

      var parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) {
        return null;
      }

      var normalized = parsed
        .map(normalizeDocument)
        .filter(function (doc) { return doc.source !== 'seed'; });
      syncIdCounterFromDocuments(normalized);
      return normalized;
    } catch (_err) {
      return null;
    }
  }

  var documents = loadDocuments() || seedDocuments();
  expireStaleProcessingDocuments();

  function buildDocumentFromCompletedRecord(record) {
    var totalPages = Number(record.total_pages || 0);
    var okPages = Number(record.ok_pages || 0);
    var failedPages = Number(record.failed_pages || 0);
    var processedPercent = getCompletionPercent(totalPages, okPages, failedPages);
    var isCompleted = failedPages === 0 && totalPages > 0 && okPages >= totalPages;
    var recordStatus = normalizeStatusValue(record && record.status);
    var explicitError = String(record && record.error || '').trim();
    var derivedFailureMessage = buildPartialFailureMessage(okPages, totalPages, explicitError);
    var status = isCompleted ? 'completed' : 'failed';
    if (recordStatus === 'cancelled') {
      status = 'cancelled';
    } else if (recordStatus === 'failed') {
      status = 'failed';
    } else if (recordStatus === 'completed') {
      status = 'completed';
    }
    var errorMessage = null;
    if (status === 'cancelled') {
      errorMessage = explicitError || 'Extraction cancelled by user.';
    } else if (status === 'failed') {
      errorMessage = explicitError ? derivedFailureMessage : derivedFailureMessage;
    }

    return {
      id: (record.id || nextId()),
      name: record.file_name || 'Unknown.pdf',
      pages: Math.max(1, totalPages || 1),
      uploadedAt: toUploadedDate(),
      status: status,
      progress: Math.max(0, Math.min(100, processedPercent)),
      error: errorMessage,
      source: 'upload',
      operationId: null,
      extractionSummary: {
        totalPages: totalPages,
        okPages: okPages,
        failedPages: failedPages,
        batchId: record.batch_id || null,
      }
    };
  }

  function mergeDocumentsFromCompletedRecords(records) {
    if (!Array.isArray(records) || !records.length) {
      return;
    }

    var changed = false;
    var indexByName = {};
    var indexByRecordId = {};
    documents.forEach(function (doc, idx) {
      indexByName[String(doc.name || '').toLowerCase()] = idx;
      var id = String(doc.id || '').trim();
      if (id && id.indexOf('::') !== -1) {
        indexByRecordId[id] = idx;
      }
    });

    records.forEach(function (record) {
      var recordId = String(record && record.id ? record.id : '').trim();
      var fileName = String(record && record.file_name ? record.file_name : '').toLowerCase();
      if (!fileName) {
        return;
      }

      var nextDoc = buildDocumentFromCompletedRecord(record);
      var existingIndex = (recordId && typeof indexByRecordId[recordId] === 'number')
        ? indexByRecordId[recordId]
        : indexByName[fileName];

      if (typeof existingIndex === 'number') {
        var existingDoc = documents[existingIndex];
        var existingStatus = getEffectiveStatus(existingDoc);
        if (existingDoc && existingStatus === 'processing' && existingDoc.operationId) {
          return;
        }
        documents[existingIndex] = Object.assign({}, documents[existingIndex], nextDoc, {
          id: nextDoc.id || documents[existingIndex].id,
          name: documents[existingIndex].name || nextDoc.name,
          operationId: null,
        });
        changed = true;
      } else {
        documents.unshift(nextDoc);
        indexByName[fileName] = 0;
        changed = true;
      }
    });

    if (changed) {
      renderDocuments();
    }
  }

  function nextId() {
    idCounter += 1;
    return 'doc_' + Date.now() + '_' + idCounter;
  }

  function showToast(message, tone) {
    var toast = document.createElement('div');
    toast.className = 'dig-toast ' + (tone || 'info');
    toast.textContent = message;
    document.body.appendChild(toast);

    requestAnimationFrame(function () {
      toast.classList.add('visible');
    });

    setTimeout(function () {
      toast.classList.remove('visible');
      setTimeout(function () {
        if (toast.parentNode) {
          toast.remove();
        }
      }, 220);
    }, 2400);
  }

  function safePagesCount(fileOrResult) {
    if (!fileOrResult) {
      return 1;
    }

    if (typeof fileOrResult.pages === 'number' && fileOrResult.pages > 0) {
      return fileOrResult.pages;
    }

    if (fileOrResult.extraction && typeof fileOrResult.extraction.total_pages === 'number') {
      return Math.max(1, fileOrResult.extraction.total_pages);
    }

    return 1;
  }

  function extractFirstFailureError(extraction) {
    var pages = extraction && Array.isArray(extraction.pages) ? extraction.pages : [];
    for (var i = 0; i < pages.length; i += 1) {
      var page = pages[i] || {};
      if (String(page.status || '').toLowerCase() !== 'failed') {
        continue;
      }
      var err = String(page.error || '').trim();
      if (err) {
        return err;
      }
    }
    return '';
  }

  function buildPartialFailureMessage(processedPages, totalPages, detail) {
    var base = 'Only ' + processedPages + '/' + totalPages + ' pages processed. Please review failed pages in Validation.';
    var extra = String(detail || '').trim();
    return extra ? (base + ' Reason: ' + extra) : base;
  }

  function fileMetaText(doc) {
    return doc.pages + ' pages • Uploaded on ' + formatUploadedDate(doc.uploadedAt);
  }

  function docIconSvg(doc) {
    var failed = getEffectiveStatus(doc) === 'failed';

    if (failed) {
      return '<svg fill="none" stroke="#5a7898" stroke-width="1.6" viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="12" y1="12" x2="12" y2="16"/><circle cx="12" cy="18.5" r="0.5" fill="#5a7898"/></svg>';
    }

    return '<svg fill="none" stroke="#5a7898" stroke-width="1.6" viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>';
  }

  function statusClass(status) {
    status = normalizeStatusValue(status);
    if (status === 'completed') return 'status-completed';
    if (status === 'processing') return 'status-processing';
    if (status === 'pending') return 'status-pending';
    if (status === 'cancelled') return 'status-failed';
    return 'status-failed';
  }

  function statusLabel(status) {
    status = normalizeStatusValue(status);
    if (status === 'completed') return 'Completed';
    if (status === 'processing') return 'Processing';
    if (status === 'pending') return 'Pending';
    if (status === 'cancelled') return 'Cancelled';
    return 'Failed';
  }

  function progressSection(doc) {
    var status = getEffectiveStatus(doc);
    if (status !== 'processing' && status !== 'pending') {
      return '';
    }

    var label = status === 'processing' ? 'Processing...' : 'Waiting...';
    var pulse = status === 'processing' ? 'pulsing' : '';

    return [
      '<div class="progress-section">',
      '<div class="progress-labels"><span class="' + pulse + '">' + label + '</span><span>' + doc.progress + '%</span></div>',
      '<div class="progress-track"><div class="progress-fill" style="width:' + doc.progress + '%"></div></div>',
      '</div>'
    ].join('');
  }

  function actionButtons(doc) {
    var status = getEffectiveStatus(doc);

    if (status === 'completed') {
      return [
        '<button class="doc-btn doc-btn-primary" data-action="show-results" data-id="' + doc.id + '">Show Results</button>',
        '<button class="doc-btn doc-btn-outline" data-action="reprocess" data-id="' + doc.id + '">Re-process</button>'
      ].join('');
    }

    if (status === 'processing') {
      return [
        '<button class="doc-btn doc-btn-outline" data-action="view-progress" data-id="' + doc.id + '">View Progress</button>',
        '<button class="doc-btn doc-btn-danger" data-action="cancel" data-id="' + doc.id + '">Cancel</button>'
      ].join('');
    }

    if (status === 'pending') {
      return '<button class="doc-btn doc-btn-outline" data-action="start" data-id="' + doc.id + '">Start Extraction</button>';
    }

    if (status === 'cancelled') {
      return [
        '<button class="doc-btn doc-btn-primary" data-action="show-results" data-id="' + doc.id + '">Show Results</button>',
        '<button class="doc-btn doc-btn-outline" data-action="retry" data-id="' + doc.id + '">Retry</button>'
      ].join('');
    }

    return [
      '<button class="doc-btn doc-btn-primary" data-action="show-results" data-id="' + doc.id + '">Show Results</button>',
      '<button class="doc-btn doc-btn-danger" data-action="view-error" data-id="' + doc.id + '">View Error</button>',
      '<button class="doc-btn doc-btn-primary" data-action="retry" data-id="' + doc.id + '">Retry</button>'
    ].join('');
  }

  function docRowHtml(doc) {
    var displayStatus = getEffectiveStatus(doc);

    return [
      '<div class="doc-row" data-doc-id="' + doc.id + '">',
      '<div class="doc-main-row">',
      '<div class="doc-info">',
      '<div class="doc-icon">' + docIconSvg(doc) + '</div>',
      '<div><div class="doc-name">' + escapeHtml(doc.name) + '</div><div class="doc-meta">' + fileMetaText(doc) + '</div></div>',
      '</div>',
      '<div class="doc-status ' + statusClass(displayStatus) + '">' + statusLabel(displayStatus) + '</div>',
      '</div>',
      progressSection(doc),
      (doc.error ? ('<div class="doc-meta" style="margin:6px 0 8px;color:#B42318;">' + escapeHtml(doc.error) + '</div>') : ''),
      '<div class="doc-actions">' + actionButtons(doc) + '</div>',
      '</div>'
    ].join('');
  }

  function escapeHtml(text) {
    return String(text || '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#39;');
  }

  function renderDocuments() {
    if (!listElement) {
      updateDigitizationStats();
      return;
    }

    if (!documents.length) {
      listElement.innerHTML = '<div class="doc-row"><div class="doc-empty">No documents yet. Upload a PDF to start extraction.</div></div>';
      updateDigitizationStats();
      return;
    }

    listElement.innerHTML = documents.map(docRowHtml).join('');
    saveDocuments();
    updateDigitizationStats();
  }

  function resolveRecordIdForDocument(doc) {
    function isBackendCompletedRecordId(value) {
      var text = String(value || '').trim();
      if (!text || text.indexOf('::') === -1) {
        return false;
      }
      var lowered = text.toLowerCase();
      if (lowered.indexOf('manual::') === 0) {
        return false;
      }
      if (lowered.indexOf('batch_local::') === 0) {
        return false;
      }
      return true;
    }

    var rawId = String(doc && doc.id || '').trim();
    if (isBackendCompletedRecordId(rawId)) {
      return rawId;
    }

    var batchId = String(doc && doc.extractionSummary && doc.extractionSummary.batchId || '').trim();
    var fileName = String(doc && doc.name || '').trim();
    if (batchId && fileName) {
      return batchId + '::' + fileName;
    }

    try {
      var raw = window.localStorage.getItem(COMPLETED_EXTRACTIONS_STORAGE_KEY);
      var records = raw ? JSON.parse(raw) : [];
      var normalizedName = fileName.toLowerCase();
      if (Array.isArray(records) && normalizedName) {
        var matched = records.find(function (record) {
          return String(record && record.file_name || '').trim().toLowerCase() === normalizedName;
        });

        if (matched) {
          var recordId = String(matched.id || '').trim();
          if (isBackendCompletedRecordId(recordId)) {
            return recordId;
          }

          var matchedBatchId = String(matched.batch_id || '').trim();
          if (matchedBatchId) {
            return matchedBatchId + '::' + fileName;
          }
        }
      }
    } catch (_err) {
      // ignore local storage parse errors
    }

    return rawId;
  }

  function readCompletedExtractionsFromStorage() {
    try {
      var raw = window.localStorage.getItem(COMPLETED_EXTRACTIONS_STORAGE_KEY);
      var parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch (_err) {
      return [];
    }
  }

  function writeCompletedExtractionsToStorage(records) {
    try {
      window.localStorage.setItem(
        COMPLETED_EXTRACTIONS_STORAGE_KEY,
        JSON.stringify(Array.isArray(records) ? records : [])
      );
    } catch (_err) {
      // ignore storage errors
    }
  }

  function buildManualMissingPages(totalPages, errorMessage) {
    var pageCount = Math.max(1, Number(totalPages || 0));
    var pages = [];
    for (var i = 1; i <= pageCount; i += 1) {
      pages.push({
        page_number: i,
        status: 'missing',
        image_path: null,
        result: null,
        error: errorMessage || 'Page was not processed; please enter data manually.',
      });
    }
    return pages;
  }

  function buildManualRecordFromDocument(doc, statusOverride, errorOverride) {
    function isBackendCompletedRecordId(value) {
      var text = String(value || '').trim();
      if (!text || text.indexOf('::') === -1) {
        return false;
      }
      var lowered = text.toLowerCase();
      if (lowered.indexOf('manual::') === 0) {
        return false;
      }
      if (lowered.indexOf('batch_local::') === 0) {
        return false;
      }
      return true;
    }

    var target = doc || {};
    var summary = target.extractionSummary && typeof target.extractionSummary === 'object' ? target.extractionSummary : {};
    var fileName = String(target.name || '').trim() || 'Unknown.pdf';
    var batchId = String(summary.batchId || '').trim();
    var resolvedId = String(resolveRecordIdForDocument(target) || '').trim();
    var backendResolvedId = isBackendCompletedRecordId(resolvedId) ? resolvedId : '';
    var recordId = backendResolvedId || (batchId ? (batchId + '::' + fileName) : ('manual::' + fileName));
    var totalPages = Math.max(1, Number(summary.totalPages || target.pages || 1));
    var okPages = Math.max(0, Number(summary.okPages || 0));
    var failedPages = Math.max(0, Number(summary.failedPages || 0));
    var statusValue = String(statusOverride || target.status || 'cancelled').toLowerCase();
    var errorMessage = String(
      errorOverride ||
      target.error ||
      (statusValue === 'cancelled'
        ? 'Extraction cancelled by user. Open this record in Validation and fill data manually.'
        : 'Extraction did not complete. Open this record in Validation and fill data manually.')
    ).trim();

    return {
      id: recordId,
      batch_id: batchId || null,
      file_name: fileName,
      processed_at: new Date().toISOString(),
      status: statusValue,
      error: errorMessage,
      total_pages: totalPages,
      ok_pages: okPages,
      failed_pages: failedPages,
      pages: buildManualMissingPages(totalPages, 'Page was not processed; please enter data manually.'),
    };
  }

  function upsertCompletedExtractionRecord(record) {
    if (!record || typeof record !== 'object') {
      return;
    }

    var list = readCompletedExtractionsFromStorage();
    var recordId = String(record.id || '').trim();
    var fileName = String(record.file_name || '').trim().toLowerCase();
    var next = list.filter(function (item) {
      var currentId = String(item && item.id || '').trim();
      var currentFile = String(item && item.file_name || '').trim().toLowerCase();
      if (recordId && currentId && currentId === recordId) {
        return false;
      }
      if (!recordId && fileName && currentFile && currentFile === fileName) {
        return false;
      }
      return true;
    });

    next.unshift(record);
    writeCompletedExtractionsToStorage(next.slice(0, 200));
  }

  function findCompletedRecordForDocument(doc, records) {
    var list = Array.isArray(records) ? records : [];
    var fileName = String(doc && doc.name || '').trim().toLowerCase();
    var directId = String(doc && doc.id || '').trim();
    var resolvedId = String(resolveRecordIdForDocument(doc) || '').trim();
    var batchId = String(doc && doc.extractionSummary && doc.extractionSummary.batchId || '').trim();

    return list.find(function (record) {
      var recordId = String(record && record.id || '').trim();
      var recordFileName = String(record && record.file_name || '').trim().toLowerCase();
      var recordBatchId = String(record && record.batch_id || '').trim();

      if (resolvedId && recordId === resolvedId) {
        return true;
      }
      if (directId && recordId === directId) {
        return true;
      }
      if (fileName && recordFileName && fileName === recordFileName) {
        return true;
      }
      if (batchId && fileName && recordBatchId === batchId && recordFileName === fileName) {
        return true;
      }
      return false;
    }) || null;
  }

  function hasRecordPreviewImages(record) {
    var pages = Array.isArray(record && record.pages) ? record.pages : [];
    return pages.some(function (page) {
      return Boolean(page && page.image_path);
    });
  }

  function cacheValidationSelection(doc) {
    if (!doc) {
      return;
    }

    var records = readCompletedExtractionsFromStorage();
    var matched = findCompletedRecordForDocument(doc, records);

    var payload = {
      recordId: String(resolveRecordIdForDocument(doc) || '').trim(),
      fileName: String(doc && doc.name || '').trim(),
      batchId: String(doc && doc.extractionSummary && doc.extractionSummary.batchId || '').trim(),
      selectedAt: new Date().toISOString(),
      record: matched || null,
    };

    try {
      window.sessionStorage.setItem(VALIDATION_SELECTION_STORAGE_KEY, JSON.stringify(payload));
    } catch (_err) {
      // ignore storage errors
    }
  }

  function cacheValidationSelectionFromLegacyRow(row) {
    var rowNameEl = row ? row.querySelector('.doc-name') : null;
    var fileName = String(rowNameEl && rowNameEl.textContent || '').trim();
    if (!fileName) {
      return;
    }

    try {
      window.sessionStorage.setItem(VALIDATION_SELECTION_STORAGE_KEY, JSON.stringify({
        recordId: '',
        fileName: fileName,
        batchId: '',
        selectedAt: new Date().toISOString(),
        record: null,
      }));
    } catch (_err) {
      // ignore storage errors
    }
  }

  function buildValidationUrl(doc) {
    var validationUrl = buildValidationBaseUrl();
    var recordId = resolveRecordIdForDocument(doc);
    var fileName = String(doc && doc.name || '').trim();

    if (recordId) {
      validationUrl.searchParams.set('record_id', recordId);
    }

    if (fileName) {
      validationUrl.searchParams.set('file_name', fileName);
    }

    return validationUrl.toString();
  }

  function buildValidationUrlFromLegacyRow(row) {
    var validationUrl = buildValidationBaseUrl();
    var rowNameEl = row ? row.querySelector('.doc-name') : null;
    var fileName = String(rowNameEl && rowNameEl.textContent || '').trim();

    if (fileName) {
      validationUrl.searchParams.set('file_name', fileName);
    }

    return validationUrl.toString();
  }

  function buildValidationBaseUrl() {
    var current = new URL(window.location.href);
    if (/\/Digitization\.html$/i.test(current.pathname)) {
      current.pathname = current.pathname.replace(/Digitization\.html$/i, 'Validation.html');
    } else {
      current.pathname = '/Html/Validation.html';
    }
    current.search = '';
    current.hash = '';
    return current;
  }

  function inferActionFromButton(button) {
    var action = String(button && button.getAttribute('data-action') || '').trim().toLowerCase();
    if (action) {
      return action;
    }

    var label = String(button && button.textContent || '').trim().toLowerCase();
    if (label.indexOf('show results') !== -1) return 'show-results';
    if (label.indexOf('view results') !== -1) return 'view-results';
    if (label.indexOf('view progress') !== -1) return 'view-progress';
    if (label.indexOf('view error') !== -1) return 'view-error';
    if (label.indexOf('re-process') !== -1 || label.indexOf('reprocess') !== -1) return 'reprocess';
    if (label.indexOf('retry') !== -1) return 'retry';
    if (label.indexOf('cancel') !== -1) return 'cancel';
    if (label.indexOf('start') !== -1) return 'start';

    return '';
  }

  function resolveDocumentFromActionButton(button) {
    var directId = String(button && button.getAttribute('data-id') || '').trim();
    if (directId) {
      var byId = documents.find(function (item) { return String(item.id) === directId; });
      if (byId) {
        return byId;
      }
    }

    var row = button && button.closest('.doc-row');
    if (!row) {
      return null;
    }

    var rowDocId = String(row.getAttribute('data-doc-id') || '').trim();
    if (rowDocId) {
      var rowDoc = documents.find(function (item) { return String(item.id) === rowDocId; });
      if (rowDoc) {
        return rowDoc;
      }
    }

    var nameEl = row.querySelector('.doc-name');
    var name = String(nameEl && nameEl.textContent || '').trim().toLowerCase();
    if (!name) {
      return null;
    }

    return documents.find(function (item) {
      return String(item && item.name || '').trim().toLowerCase() === name;
    }) || null;
  }

  function setDocumentState(docId, patch) {
    var doc = documents.find(function (item) { return item.id === docId; });
    if (!doc) {
      return;
    }

    Object.assign(doc, patch || {});
    renderDocuments();
  }

  function setUploadItemsFailed(uploadItems, reason) {
    uploadItems.forEach(function (uploadItem) {
      stopProgress(uploadItem.doc.id);
      setDocumentState(uploadItem.doc.id, {
        status: 'failed',
        progress: 0,
        error: reason || 'Extraction failed.',
      });
    });
  }

  function withTimeout(promise, timeoutMs, timeoutMessage) {
    var timeoutId = null;

    var timeoutPromise = new Promise(function (_resolve, reject) {
      timeoutId = setTimeout(function () {
        reject(new Error(timeoutMessage || 'Operation timed out.'));
      }, timeoutMs);
    });

    return Promise.race([promise, timeoutPromise]).finally(function () {
      clearTimeout(timeoutId);
    });
  }

  function sleep(ms) {
    return new Promise(function (resolve) {
      setTimeout(resolve, ms);
    });
  }

  function isRetryableExtractionRequestError(err) {
    var message = String((err && err.message) || '').toLowerCase();
    if (!message) {
      return false;
    }

    return (
      message.indexOf('timed out') !== -1 ||
      message.indexOf('timeout') !== -1 ||
      message.indexOf('taking too long') !== -1 ||
      message.indexOf('failed to fetch') !== -1 ||
      message.indexOf('networkerror') !== -1 ||
      message.indexOf('backend request failed') !== -1 ||
      message.indexOf('temporary sync issue') !== -1
    );
  }

  async function runExtractionRequestWithRetries(requestFactory, options) {
    var opts = options || {};
    var maxAttempts = Math.max(1, Number(opts.maxAttempts || EXTRACTION_REQUEST_MAX_RETRIES));
    var baseDelayMs = Math.max(250, Number(opts.baseDelayMs || EXTRACTION_RETRY_BASE_DELAY_MS));
    var onRetry = typeof opts.onRetry === 'function' ? opts.onRetry : null;
    var lastError = null;

    for (var attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        return await requestFactory(attempt, maxAttempts);
      } catch (err) {
        lastError = err;
        var retryable = isRetryableExtractionRequestError(err);
        if (!retryable || attempt >= maxAttempts) {
          throw err;
        }

        var waitMs = Math.min(baseDelayMs * Math.pow(2, attempt - 1), 15000);
        if (onRetry) {
          try {
            onRetry({
              attempt: attempt,
              nextAttempt: attempt + 1,
              maxAttempts: maxAttempts,
              error: err,
              waitMs: waitMs,
            });
          } catch (_onRetryErr) {
            // Ignore retry callback errors.
          }
        }

        await sleep(waitMs);
      }
    }

    throw lastError || new Error('Extraction failed.');
  }

  function stopProgress(docId) {
    if (progressIntervals[docId]) {
      clearInterval(progressIntervals[docId]);
      delete progressIntervals[docId];
    }
  }

  function startProgressLoop(docId, operationId) {
    stopProgress(docId);

    if (!operationId || !backendAvailable) {
      return;
    }

    var inFlight = false;
    var pollingFailures = 0;
    var timeoutNoticeShown = false;
    var pollingWarningShown = false;

    progressIntervals[docId] = setInterval(function () {
      if (inFlight) {
        return;
      }

      var doc = documents.find(function (item) { return item.id === docId; });
      if (!doc) {
        stopProgress(docId);
        return;
      }

      if (getEffectiveStatus(doc) !== 'processing') {
        stopProgress(docId);
        return;
      }

      inFlight = true;
      api.getExtractionProgress(operationId)
        .then(function (progress) {
          pollingFailures = 0;
          if (!progress) {
            return;
          }

          var totalPages = Number(progress.total_pages || 0);
          var processedPages = Number(progress.processed_pages || 0);
          var failedPages = Number(progress.failed_pages || 0);
          var processedPercentage = Number(progress.processed_percentage || 0);
          var nextProgress = Math.max(0, Math.min(100, Math.round(processedPercentage)));

          var patch = {
            pages: Math.max(1, totalPages || doc.pages || 1),
            progress: nextProgress,
            error: (progress.status === 'processing' && progress.error) ? progress.error : null,
            operationId: operationId,
            extractionSummary: Object.assign({}, doc.extractionSummary || {}, {
              totalPages: totalPages,
              okPages: processedPages,
              failedPages: failedPages,
              batchId: progress.batch_id || (doc.extractionSummary && doc.extractionSummary.batchId) || null,
            }),
          };

          if (progress.status === 'processing' && progress.error && !timeoutNoticeShown) {
            showToast(progress.error, 'info');
            timeoutNoticeShown = true;
          }
          if (progress.status === 'processing') {
            patch.uploadedAt = toUploadedDate();
          }

          if (progress.status === 'failed') {
            patch.status = 'failed';
            patch.error = progress.error || 'Extraction failed.';
            patch.operationId = null;
            stopProgress(docId);
          } else if (progress.status === 'cancelled' || progress.status === 'canceled') {
            patch.status = 'cancelled';
            patch.error = progress.error || 'Extraction cancelled by user.';
            patch.operationId = null;
            stopProgress(docId);
          } else if (progress.status === 'completed') {
            var failureDetail = String((doc && doc.extractionSummary && doc.extractionSummary.failureDetail) || '').trim();
            patch.status = failedPages > 0 ? 'failed' : 'completed';
            patch.error = failedPages > 0
              ? buildPartialFailureMessage(processedPages, totalPages, failureDetail)
              : null;
            patch.progress = 100;
            patch.operationId = null;
            stopProgress(docId);
          }

          setDocumentState(docId, patch);
        })
        .catch(function (err) {
          pollingFailures += 1;
          var message = (err && err.message) || '';

          if (/unknown operation_id/i.test(message)) {
            var currentDoc = documents.find(function (item) { return item.id === docId; });
            if (currentDoc && getEffectiveStatus(currentDoc) === 'cancelled') {
              stopProgress(docId);
              return;
            }
            stopProgress(docId);
            setDocumentState(docId, {
              status: 'failed',
              operationId: null,
              error: 'This operation no longer exists on the backend. Re-process to run it again.',
            });
            hydrateCompletedExtractionsIntoDocuments();
            return;
          }

          if (pollingFailures >= 8) {
            setDocumentState(docId, {
              status: 'processing',
              uploadedAt: toUploadedDate(),
              operationId: operationId,
              error: 'Temporary sync issue while polling progress. Still retrying...'
            });

            if (!pollingWarningShown) {
              showToast((err && err.message) || 'Temporary sync issue while polling progress. Still retrying...', 'info');
              pollingWarningShown = true;
            }
          }
        })
        .finally(function () {
          inFlight = false;
        });
    }, 900);
  }

  function toUploadedDate() {
    return new Date().toISOString();
  }

  function validateFiles(fileList) {
    return Array.from(fileList || []).filter(function (file) {
      var lower = String(file.name || '').toLowerCase();
      var isPdf = file.type === 'application/pdf' || lower.endsWith('.pdf');

      if (!isPdf) {
        showToast('Only PDF files are allowed.', 'error');
        return false;
      }

      if (file.size > MAX_FILE_BYTES) {
        showToast(file.name + ' is too large (max 100MB).', 'error');
        return false;
      }

      return true;
    });
  }

  function addUploadingDocuments(files) {
    var created = files.map(function (file) {
      var doc = {
        id: nextId(),
        name: file.name,
        pages: 1,
        uploadedAt: toUploadedDate(),
        status: 'processing',
        progress: 5,
        error: null,
        source: 'upload',
        operationId: null,
      };

      return { doc: doc, file: file };
    });

    documents = created.map(function (item) { return item.doc; }).concat(documents);
    renderDocuments();

    return created;
  }

  async function uploadWithBackend(uploadItems) {
    var fileLayoutType = getSelectedFileLayoutType();
    var responses = await Promise.all(uploadItems.map(async function (uploadItem) {
      var operationId = 'op_' + uploadItem.doc.id + '_' + Date.now();
      setDocumentState(uploadItem.doc.id, { operationId: operationId });
      startProgressLoop(uploadItem.doc.id, operationId);

      var response = null;
      try {
        response = await runExtractionRequestWithRetries(
          function (attempt, maxAttempts) {
            return withTimeout(
              api.extractPdf(uploadItem.file, operationId, fileLayoutType),
              EXTRACTION_TIMEOUT_MS,
              'Extraction is taking too long (attempt ' + attempt + '/' + maxAttempts + ').'
            );
          },
          {
            maxAttempts: EXTRACTION_REQUEST_MAX_RETRIES,
            onRetry: function (meta) {
              setDocumentState(uploadItem.doc.id, {
                status: 'processing',
                uploadedAt: toUploadedDate(),
                operationId: operationId,
                error: 'Extraction is taking longer than expected. Retrying (' + meta.nextAttempt + '/' + meta.maxAttempts + ')...',
              });
              showToast(
                'Extraction retry ' + meta.nextAttempt + '/' + meta.maxAttempts + ' for ' + uploadItem.doc.name + '.',
                'info'
              );
            },
          }
        );
      } catch (err) {
        stopProgress(uploadItem.doc.id);
        setDocumentState(uploadItem.doc.id, {
          status: 'failed',
          progress: 0,
          operationId: null,
          error: (err && err.message) || 'Extraction failed after retries.',
        });
        return { response: null, uploadItem: uploadItem, result: null, error: err };
      }

      var results = Array.isArray(response.results) ? response.results : [];
      var result = results[0] || null;
      var backendRecordId = response.batch_id ? (String(response.batch_id) + '::' + uploadItem.doc.name) : uploadItem.doc.id;

      if (!result) {
        setDocumentState(uploadItem.doc.id, {
          id: backendRecordId,
          status: 'failed',
          progress: 0,
          operationId: null,
          error: 'No extraction result for this file.',
          extractionSummary: {
            totalPages: 0,
            okPages: 0,
            failedPages: 0,
            failureDetail: 'No extraction result for this file.',
            batchId: response.batch_id || null,
          }
        });
        return { response: response, uploadItem: uploadItem, result: null };
      }

      if (result.status === 'ok') {
        stopProgress(uploadItem.doc.id);
        var extraction = result.extraction || {};
        var progress = result.processing_progress || {};
        var totalPages = Number(extraction.total_pages || progress.total_pages || 0);
        var processedPages = Number(progress.processed_pages || extraction.ok_pages || 0);
        var failedPages = Number(progress.failed_pages || extraction.failed_pages || 0);
        var processedPercentage = Number(progress.processed_percentage);
        if (!Number.isFinite(processedPercentage)) {
          processedPercentage = totalPages > 0 ? (processedPages / totalPages) * 100 : 0;
        }
        processedPercentage = Math.max(0, Math.min(100, Math.round(processedPercentage)));

        var isFullyCompleted = (failedPages === 0) && (totalPages > 0) && (processedPages >= totalPages);
        var status = isFullyCompleted ? 'completed' : 'failed';
        var failureDetail = extractFirstFailureError(extraction);
        var errorMessage = isFullyCompleted
          ? null
          : buildPartialFailureMessage(processedPages, totalPages, failureDetail);

        setDocumentState(uploadItem.doc.id, {
          id: backendRecordId,
          pages: Math.max(1, totalPages || safePagesCount({ extraction: extraction })),
          progress: Math.max(processedPercentage, isFullyCompleted ? 100 : processedPercentage),
          status: status,
          operationId: null,
          error: errorMessage,
          extractionSummary: {
            totalPages: totalPages,
            okPages: processedPages,
            failedPages: failedPages,
            failureDetail: failureDetail || null,
            batchId: response.batch_id || null,
          }
        });
      } else if (result.status === 'processing') {
        setDocumentState(uploadItem.doc.id, {
          status: 'processing',
          uploadedAt: toUploadedDate(),
          operationId: operationId,
          error: result.error || 'Extraction is still running in background.',
          extractionSummary: Object.assign({}, uploadItem.doc.extractionSummary || {}, {
            batchId: response.batch_id || null,
          }),
        });
        if (result.error) {
          showToast(result.error, 'info');
        }
      } else if (result.status === 'cancelled' || result.status === 'canceled') {
        stopProgress(uploadItem.doc.id);
        var cancelledProgress = result.processing_progress || {};
        var cancelledDoc = documents.find(function (item) { return item.id === uploadItem.doc.id; }) || uploadItem.doc;
        setDocumentState(uploadItem.doc.id, {
          id: backendRecordId,
          status: 'cancelled',
          progress: Math.max(0, Math.min(100, Math.round(Number(cancelledProgress.processed_percentage || cancelledDoc.progress || 0)))),
          operationId: null,
          error: result.error || 'Extraction cancelled by user.',
          extractionSummary: Object.assign({}, cancelledDoc.extractionSummary || {}, {
            totalPages: Number(cancelledProgress.total_pages || cancelledDoc.pages || 1),
            okPages: Number(cancelledProgress.processed_pages || 0),
            failedPages: Number(cancelledProgress.failed_pages || 0),
            batchId: response.batch_id || (cancelledDoc.extractionSummary && cancelledDoc.extractionSummary.batchId) || null,
          }),
        });
        var cancelledUpdatedDoc = documents.find(function (item) { return item.id === backendRecordId || item.id === uploadItem.doc.id; }) || cancelledDoc;
        upsertCompletedExtractionRecord(buildManualRecordFromDocument(cancelledUpdatedDoc, 'cancelled', result.error || 'Extraction cancelled by user. Open this record in Validation and fill data manually.'));
        showToast('Extraction cancelled. You can open Show Results and fill data manually.', 'info');
      } else {
        stopProgress(uploadItem.doc.id);
        var failedExtraction = result.extraction || {};
        var failedProgress = result.processing_progress || {};
        var failedTotalPages = Number(failedExtraction.total_pages || failedProgress.total_pages || 0);
        var failedOkPages = Number(failedProgress.processed_pages || failedExtraction.ok_pages || 0);
        var failedPagesCount = Number(failedProgress.failed_pages || failedExtraction.failed_pages || 0);
        var failureDetail = result.error || extractFirstFailureError(failedExtraction) || 'Extraction failed.';

        setDocumentState(uploadItem.doc.id, {
          id: backendRecordId,
          status: 'failed',
          progress: 0,
          operationId: null,
          error: failureDetail,
          extractionSummary: {
            totalPages: failedTotalPages,
            okPages: failedOkPages,
            failedPages: failedPagesCount,
            failureDetail: failureDetail,
            batchId: response.batch_id || null,
          }
        });
      }

      return { response: response, uploadItem: uploadItem, result: result };
    }));

    responses.forEach(function (item) {
      if (!item || !item.response) {
        return;
      }
      persistCompletedExtractions(item.response, [item.uploadItem], [item.result]);
    });
  }

  async function reprocessDocument(doc) {
    var targetDoc = doc;
    var recordId = resolveRecordIdForDocument(targetDoc);
    var canUseRecordId = Boolean(recordId && recordId.indexOf('::') !== -1);

    if (!canUseRecordId) {
      await hydrateCompletedExtractionsIntoDocuments();
      var refreshed = documents.find(function (item) {
        return String(item.id || '').trim() === String(targetDoc && targetDoc.id || '').trim()
          || String(item.name || '').trim().toLowerCase() === String(targetDoc && targetDoc.name || '').trim().toLowerCase();
      });
      if (refreshed) {
        targetDoc = refreshed;
        recordId = resolveRecordIdForDocument(targetDoc);
        canUseRecordId = Boolean(recordId && recordId.indexOf('::') !== -1);
      }
    }

    var operationId = 'op_reprocess_' + targetDoc.id + '_' + Date.now();
    setDocumentState(targetDoc.id, {
      status: 'processing',
      progress: 1,
      uploadedAt: toUploadedDate(),
      operationId: operationId,
      error: null,
    });
    startProgressLoop(targetDoc.id, operationId);

    try {
      var response = await runExtractionRequestWithRetries(
        function (attempt, maxAttempts) {
          return withTimeout(
            api.reprocessExtraction({
              record_id: canUseRecordId ? recordId : null,
              file_name: String(targetDoc && targetDoc.name || '').trim() || null,
              batch_id: String(targetDoc && targetDoc.extractionSummary && targetDoc.extractionSummary.batchId || '').trim() || null,
              operation_id: operationId,
            }),
            EXTRACTION_TIMEOUT_MS,
            'Re-process is taking too long (attempt ' + attempt + '/' + maxAttempts + ').'
          );
        },
        {
          maxAttempts: EXTRACTION_REQUEST_MAX_RETRIES,
          onRetry: function (meta) {
            setDocumentState(targetDoc.id, {
              status: 'processing',
              uploadedAt: toUploadedDate(),
              operationId: operationId,
              error: 'Re-process is taking longer than expected. Retrying (' + meta.nextAttempt + '/' + meta.maxAttempts + ')...',
            });
            showToast('Re-process retry ' + meta.nextAttempt + '/' + meta.maxAttempts + '.', 'info');
          },
        }
      );

      var results = Array.isArray(response.results) ? response.results : [];
      var result = results[0] || null;
      if (!result) {
        setDocumentState(targetDoc.id, {
          status: 'failed',
          progress: 0,
          error: 'No extraction result returned by re-process.',
        });
        stopProgress(targetDoc.id);
        return;
      }

      if (result.status === 'ok') {
        stopProgress(targetDoc.id);
        var extraction = result.extraction || {};
        var progress = result.processing_progress || {};
        var totalPages = Number(extraction.total_pages || progress.total_pages || targetDoc.pages || 0);
        var processedPages = Number(progress.processed_pages || extraction.ok_pages || 0);
        var failedPages = Number(progress.failed_pages || extraction.failed_pages || 0);
        var isFullyCompleted = failedPages === 0 && totalPages > 0 && processedPages >= totalPages;
        var failureDetail = extractFirstFailureError(extraction);

        setDocumentState(targetDoc.id, {
          id: recordId,
          pages: Math.max(1, totalPages || targetDoc.pages || 1),
          progress: 100,
          status: isFullyCompleted ? 'completed' : 'failed',
          operationId: null,
          error: isFullyCompleted ? null : buildPartialFailureMessage(processedPages, totalPages, failureDetail),
          extractionSummary: {
            totalPages: totalPages,
            okPages: processedPages,
            failedPages: failedPages,
            failureDetail: failureDetail || null,
            batchId: response.batch_id || null,
          }
        });
        showToast(isFullyCompleted ? 'Re-process completed successfully.' : 'Re-process completed with failed pages.', isFullyCompleted ? 'success' : 'info');
      } else if (result.status === 'processing') {
        setDocumentState(targetDoc.id, {
          status: 'processing',
          uploadedAt: toUploadedDate(),
          operationId: operationId,
          error: result.error || 'Re-process is still running in background.',
        });
        if (result.error) {
          showToast(result.error, 'info');
        }
      } else if (result.status === 'cancelled' || result.status === 'canceled') {
        stopProgress(targetDoc.id);
        setDocumentState(targetDoc.id, {
          status: 'cancelled',
          progress: Number(targetDoc.progress || 0),
          operationId: null,
          error: result.error || 'Re-process cancelled by user.',
        });
        var cancelledReprocessDoc = documents.find(function (item) { return item.id === targetDoc.id; }) || targetDoc;
        upsertCompletedExtractionRecord(buildManualRecordFromDocument(cancelledReprocessDoc, 'cancelled', result.error || 'Re-process cancelled by user. Open this record in Validation and fill data manually.'));
        showToast('Re-process cancelled. You can open Show Results and fill data manually.', 'info');
      } else {
        stopProgress(targetDoc.id);
        setDocumentState(targetDoc.id, {
          status: 'failed',
          progress: 0,
          operationId: null,
          error: result.error || 'Re-process failed.',
        });
      }

      persistCompletedExtractions(response, [{ doc: targetDoc, file: { name: targetDoc.name } }], [result]);
    } catch (err) {
      var message = String((err && err.message) || '').trim();
      if (/completed extraction record not found/i.test(message)) {
        try {
          await hydrateCompletedExtractionsIntoDocuments();
        } catch (_hydrateErr) {
          // keep graceful fallback below
        }
        var refreshedDoc = documents.find(function (item) {
          return String(item && item.id || '').trim() === String(targetDoc && targetDoc.id || '').trim()
            || String(item && item.name || '').trim().toLowerCase() === String(targetDoc && targetDoc.name || '').trim().toLowerCase();
        }) || targetDoc;
        setDocumentState(refreshedDoc.id, {
          status: getEffectiveStatus(refreshedDoc) === 'processing' ? 'processing' : 'cancelled',
          progress: Number(refreshedDoc.progress || 0),
          operationId: null,
          error: 'Record not ready yet after cancel. Wait a few seconds, then click Retry again.',
        });
        showToast('Record is still being finalized after cancel. Retry again in a few seconds.', 'info');
        return;
      }

      stopProgress(targetDoc.id);
      setDocumentState(targetDoc.id, {
        status: 'failed',
        progress: 0,
        operationId: null,
        error: message || 'Re-process failed.',
      });
      showToast(message || 'Re-process failed.', 'error');
    }
  }

  function hasProcessingDocuments() {
    return documents.some(function (doc) {
      return doc && getEffectiveStatus(doc) === 'processing' && !!doc.operationId;
    });
  }

  function ensureProgressLoopsForProcessingDocuments() {
    if (!backendAvailable) {
      return;
    }

    documents.forEach(function (doc) {
      if (!doc) {
        return;
      }

      if (getEffectiveStatus(doc) !== 'processing' || !doc.operationId) {
        stopProgress(doc.id);
        return;
      }

      if (!progressIntervals[doc.id]) {
        startProgressLoop(doc.id, doc.operationId);
      }
    });
  }

  function startProcessingRecoveryLoop() {
    if (recoveryIntervalId) {
      clearInterval(recoveryIntervalId);
      recoveryIntervalId = null;
    }

    recoveryIntervalId = setInterval(function () {
      expireStaleProcessingDocuments();

      ensureProgressLoopsForProcessingDocuments();

      if (!backendAvailable || !hasProcessingDocuments()) {
        return;
      }

      hydrateCompletedExtractionsIntoDocuments();
    }, 8000);
  }

  function persistCompletedExtractions(response, uploadItems, results) {
    var batchId = response && response.batch_id ? response.batch_id : null;

    try {
      var existing = readCompletedExtractionsFromStorage();

      var additions = [];

      uploadItems.forEach(function (uploadItem, index) {
        var result = results[index] || null;
        if (!result) {
          return;
        }

        var extraction = result.extraction || {};
        var progress = result.processing_progress || {};
        var fileName = uploadItem.file && uploadItem.file.name ? uploadItem.file.name : uploadItem.doc.name;
        var totalPages = Number(extraction.total_pages || progress.total_pages || 0);
        var okPages = Number(extraction.ok_pages || progress.processed_pages || 0);
        var failedPages = Number(extraction.failed_pages || progress.failed_pages || 0);
        var firstFailure = extractFirstFailureError(extraction);

        additions.push({
          id: (batchId || 'batch_local') + '::' + fileName,
          batch_id: batchId,
          file_name: fileName,
          processed_at: new Date().toISOString(),
          status: result.status || 'failed',
          error: result.error || firstFailure || null,
          total_pages: totalPages,
          ok_pages: okPages,
          failed_pages: failedPages,
          pages: Array.isArray(extraction.pages) ? extraction.pages : [],
        });
      });

      if (!additions.length) {
        return;
      }

      var merged = additions.concat(existing).slice(0, 200);
      writeCompletedExtractionsToStorage(merged);
    } catch (_err) {
      // ignore storage errors
    }
  }

  async function hydrateCompletedExtractionsIntoDocuments() {
    var records = [];

    if (backendAvailable) {
      try {
        var response = await api.getCompletedExtractions(100);
        records = Array.isArray(response.records) ? response.records : [];
      } catch (_err) {
        records = [];
      }
    }

    if (!records.length) {
      records = readCompletedExtractionsFromStorage();
    } else {
      writeCompletedExtractionsToStorage(records);
    }

    mergeDocumentsFromCompletedRecords(records);
  }

  async function processSelectedFiles(files) {
    var fileLayoutType = getSelectedFileLayoutType();
    if (!fileLayoutType) {
      showToast('Please choose the file type before uploading.', 'error');
      return;
    }

    var validFiles = validateFiles(files);
    if (!validFiles.length) {
      return;
    }

    var uploadItems = addUploadingDocuments(validFiles);
    showToast(validFiles.length + ' file(s) added to recent documents.', 'success');

    if (!backendAvailable) {
      await checkBackendAvailability();
    }

    if (!backendAvailable) {
      setUploadItemsFailed(uploadItems, 'Backend is not reachable. Start uvicorn and try again.');
      showToast('Backend is not reachable. Start uvicorn and retry.', 'error');
      return;
    }

    try {
      await uploadWithBackend(uploadItems);
      var stillProcessing = uploadItems.some(function (item) {
        var doc = documents.find(function (candidate) { return candidate.id === item.doc.id; });
        return doc && doc.status === 'processing';
      });

      if (stillProcessing) {
        showToast('Upload accepted. Extraction is still running in background.', 'info');
      } else {
        showToast('Extraction finished for uploaded file(s).', 'success');
      }
    } catch (err) {
      setUploadItemsFailed(uploadItems, (err && err.message) || 'Upload failed.');
      showToast((err && err.message) || 'Upload failed.', 'error');
    }
  }

  async function checkBackendAvailability() {
    try {
      await Promise.race([
        api.health(),
        new Promise(function (_, reject) {
          setTimeout(function () {
            reject(new Error('timeout'));
          }, BACKEND_CHECK_TIMEOUT);
        })
      ]);

      backendAvailable = true;
      ensureProgressLoopsForProcessingDocuments();
      showToast('Backend connected.', 'success');
    } catch (_err) {
      backendAvailable = false;
      showToast('Backend not reachable. Demo mode enabled.', 'info');
    }

    await hydrateCompletedExtractionsIntoDocuments();
    ensureProgressLoopsForProcessingDocuments();
    updateDigitizationStats();
  }

  async function onActionClick(event) {
    var button = event.target.closest('button');
    if (!button || !listElement.contains(button)) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();

    var action = inferActionFromButton(button);
    if (!action) {
      return;
    }

    var doc = resolveDocumentFromActionButton(button);

    if (action === 'show-results' || action === 'view-results') {
      if (!doc) {
        var row = button.closest('.doc-row');
        cacheValidationSelectionFromLegacyRow(row);
        window.location.assign(buildValidationUrlFromLegacyRow(row));
        return;
      }

      if (getEffectiveStatus(doc) === 'cancelled') {
        for (var attempt = 0; attempt < 3; attempt += 1) {
          try {
            await hydrateCompletedExtractionsIntoDocuments();
          } catch (_hydrateErr) {
            // Keep fallback path below.
          }
          var records = readCompletedExtractionsFromStorage();
          var matched = findCompletedRecordForDocument(doc, records);
          if (matched && hasRecordPreviewImages(matched)) {
            break;
          }
          if (attempt < 2) {
            await sleep(700);
          }
        }
      }

      cacheValidationSelection(doc);
      window.location.assign(buildValidationUrl(doc));
      return;
    }

    if (!doc) {
      return;
    }

    if (action === 'view-progress') {
      alert(doc.name + '\nExtraction progress: ' + doc.progress + '%');
      return;
    }

    if (action === 'view-error') {
      alert(doc.name + '\nError: ' + (doc.error || 'Unknown error'));
      return;
    }

    if (action === 'reprocess' || action === 'retry' || action === 'start') {
      reprocessDocument(doc);
      return;
    }

    if (action === 'cancel') {
      if (!doc.operationId) {
        showToast('No running operation to cancel for this document.', 'info');
        return;
      }

      try {
        await api.cancelExtraction(doc.operationId);
        stopProgress(doc.id);
        setDocumentState(doc.id, {
          status: 'cancelled',
          operationId: null,
          error: 'Extraction cancelled by user.',
        });
        var cancelledDoc = documents.find(function (item) { return item.id === doc.id; }) || doc;
        upsertCompletedExtractionRecord(buildManualRecordFromDocument(cancelledDoc, 'cancelled', 'Extraction cancelled by user. Open this record in Validation and fill data manually.'));
        showToast('Extraction cancelled. You can open Show Results and fill data manually.', 'info');
      } catch (err) {
        showToast((err && err.message) || 'Unable to cancel extraction.', 'error');
      }
    }
  }

  function setDate() {
    var days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    var months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    var now = new Date();
    var element = document.getElementById('headerDate');

    if (element) {
      element.textContent = days[now.getDay()] + ', ' + months[now.getMonth()] + ' ' + now.getDate() + ', ' + now.getFullYear();
    }
  }

  function setupSidebar() {
    var collapseBtn = document.getElementById('collapseBtn');
    var sidebar = document.getElementById('sidebar');
    var logoRow = sidebar ? sidebar.querySelector('.sidebar-logo') : null;

    if (collapseBtn && sidebar) {
      collapseBtn.addEventListener('click', function (event) {
        event.preventDefault();
        event.stopPropagation();
        sidebar.classList.toggle('collapsed');
      });
    }

    if (logoRow && sidebar) {
      logoRow.style.cursor = 'pointer';
      logoRow.addEventListener('click', function (event) {
        if (collapseBtn && (event.target === collapseBtn || collapseBtn.contains(event.target))) {
          return;
        }
        if (sidebar.classList.contains('collapsed')) {
          sidebar.classList.remove('collapsed');
        }
      });
    }
  }

  function syncSidebarActiveByPath() {
    var current = (window.location.pathname.split('/').pop() || 'Dashboard.html').toLowerCase();
    document.querySelectorAll('.nav-item').forEach(function (item) {
      item.classList.remove('active');
      var link = item.closest('a[href]');
    var href = String(link ? link.getAttribute('href') : '').toLowerCase();
    href = href.split('?')[0].replace(/^\.\//, '').replace(/^\.\.\//, '');
    if (href && (current === href || current.indexOf(href) !== -1)) {
        item.classList.add('active');
      }
    });
  }

  function setActive(el) {
    document.querySelectorAll('.nav-item').forEach(function (navItem) {
      navItem.classList.remove('active');
      var svg = navItem.querySelector('svg');

      if (svg) {
        if (svg.getAttribute('fill') && svg.getAttribute('fill') !== 'none') {
          svg.setAttribute('fill', '#266FA3');
        }

        svg.setAttribute('stroke', svg.getAttribute('stroke') !== 'none' ? '#266FA3' : 'none');
        svg.querySelectorAll('path, circle, ellipse, line, polyline, rect, polygon').forEach(function (child) {
          if (child.getAttribute('stroke') && child.getAttribute('stroke') !== 'none') {
            child.setAttribute('stroke', '#266FA3');
          }
          if (child.getAttribute('fill') && child.getAttribute('fill') !== 'none') {
            child.setAttribute('fill', '#266FA3');
          }
        });
      }
    });

    el.classList.add('active');
    var activeSvg = el.querySelector('svg');

    if (activeSvg) {
      if (activeSvg.getAttribute('fill') && activeSvg.getAttribute('fill') !== 'none') {
        activeSvg.setAttribute('fill', 'white');
      }

      if (activeSvg.getAttribute('stroke') && activeSvg.getAttribute('stroke') !== 'none') {
        activeSvg.setAttribute('stroke', 'white');
      }

      activeSvg.querySelectorAll('path, circle, ellipse, line, polyline, rect, polygon').forEach(function (child) {
        if (child.getAttribute('stroke') && child.getAttribute('stroke') !== 'none') {
          child.setAttribute('stroke', 'white');
        }
        if (child.getAttribute('fill') && child.getAttribute('fill') !== 'none') {
          child.setAttribute('fill', 'white');
        }
      });
    }
  }

  window.setActive = setActive;

  function setupUploadHandlers() {
    if (fileInput) {
      fileInput.addEventListener('change', function (event) {
        processSelectedFiles(event.target.files);
        fileInput.value = '';
      });
    }

    if (dropZone) {
      dropZone.addEventListener('drop', function (event) {
        event.preventDefault();
        dropZone.classList.remove('drag-over');
        processSelectedFiles(event.dataTransfer.files);
      });
    }
  }

  function getSelectedFileLayoutType() {
    if (!fileLayoutTypeSelect) {
      return 'multi_student_page';
    }
    var value = String(fileLayoutTypeSelect.value || '').trim();
    if (value === 'single_student_page' || value === 'multi_student_page') {
      return value;
    }
    return '';
  }

  function setupActions() {
    if (!listElement) {
      return;
    }

    listElement.addEventListener('click', onActionClick);
  }

  setDate();
  setupSidebar();
  syncSidebarActiveByPath();

  var activeItem = document.querySelector('.nav-item.active');
  if (activeItem) {
    setActive(activeItem);
  }

  renderDocuments();
  setupUploadHandlers();
  setupActions();
  startProcessingRecoveryLoop();

  checkBackendAvailability();
})();
