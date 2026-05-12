(function () {
  var api = new window.DigitizationApiClient();
  var COMPLETED_EXTRACTIONS_STORAGE_KEY = 'completedExtractions';
  var VALIDATION_SELECTION_STORAGE_KEY = 'validationSelection';
  var records = [];
  var selectedRecordIndex = 0;
  var currentPageIndex = 0;
  var editMode = false;

  var queueList = document.getElementById('queueList');
  var pageLabel = document.getElementById('pageLabel');
  var pageInfo = document.getElementById('pageInfo');
  var tableHead = document.getElementById('tableHead');
  var tableBody = document.getElementById('tableBody');
  var dataTable = document.getElementById('dataTable');
  var metaYear = document.getElementById('meta-year');
  var metaLevel = document.getElementById('meta-level');
  var metaSpec = document.getElementById('meta-spec');
  var metaTitle = document.getElementById('meta-title');
  var editBtn = document.getElementById('editBtn');
  var editBtnLabel = document.getElementById('editBtnLabel');
  var editBanner = document.getElementById('editBanner');
  var tableActions = document.getElementById('tableActions');
  var addStudentBtn = document.getElementById('addStudentBtn');
  var removeStudentBtn = document.getElementById('removeStudentBtn');
  var addModuleBtn = document.getElementById('addModuleBtn');
  var removeModuleBtn = document.getElementById('removeModuleBtn');
  var removeMatiereBtn = document.getElementById('removeMatiereBtn');
  var addMatiereBtn = document.getElementById('addMatiereBtn');
  var setStudentsPageBtn = document.getElementById('setStudentsPageBtn');
  var setMatieresPageBtn = document.getElementById('setMatieresPageBtn');
  var setResultatsPageBtn = document.getElementById('setResultatsPageBtn');
  var previewCard = document.querySelector('.pdf-placeholder');
  var previewSurface = document.getElementById('previewSurface');
  var previewModal = document.getElementById('previewModal');
  var previewModalImage = document.getElementById('previewModalImage');
  var previewModalClose = document.getElementById('previewModalClose');
  var warningBox = document.querySelector('.warning-box');
  var pageExtractionInfo = document.getElementById('pageExtractionInfo');
  var zoomValueEl = document.getElementById('zoomValue');
  var syncReportPanel = document.getElementById('syncReportPanel');
  var syncReportBadge = document.getElementById('syncReportBadge');
  var syncReportMeta = document.getElementById('syncReportMeta');
  var syncReportBody = document.getElementById('syncReportBody');
  var nameValidationBox = null;
  var activeSuggestionDropdown = null;
  var studentSuggestionsByRowKey = {};
  var latestValidationRunId = 0;
  var liveSuggestionTimersByRowKey = {};
  var liveSuggestionRunIdByRowKey = {};
  var liveSuggestionDebounceMs = 220;
  var previewZoom = 1;
  var previewHasImage = false;
  var previewOffsetX = 0;
  var previewOffsetY = 0;
  var previewDragging = false;
  var previewDragStartX = 0;
  var previewDragStartY = 0;
  var previewSuppressClick = false;
  var previewRotationByPageKey = {};
  var previewImageUrl = null;
  var previewModalOpen = false;
  var currentPageType = 'unknown';
  var moduleDragSourceIndex = null;
  var moduleDragTargetIndex = null;
  var moduleValidationHighlightCount = 0;
  var moduleValidationIssuesByPageKey = {};
  var autosaveDebounceMs = 350;
  var autosaveTimer = null;
  var autosaveRunning = false;
  var autosavePendingReason = null;
  var autosaveDrainPromise = Promise.resolve();
  var autosaveLastSignature = '';
  var isEditModeSaving = false;
  var isRejectingFile = false;

  function normalizeText(value) {
    return String(value || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim()
      .toUpperCase();
  }

  function setSyncReportStatus(kind, label) {
    if (!syncReportBadge) {
      return;
    }
    syncReportBadge.classList.remove('ok', 'error', 'pending');
    if (kind) {
      syncReportBadge.classList.add(kind);
    }
    syncReportBadge.textContent = label || 'Idle';
  }

  function buildSyncReportDetails(report) {
    if (!report || typeof report !== 'object') {
      return 'No details available.';
    }

    var lines = [];
    var base = report.created_or_updated || {};
    var programme = base.programme || {};
    var annee = base.annee_universitaire || {};
    var formation = base.formation || {};
    var periodes = base.periodes || {};

    lines.push('Core Links');
    lines.push('- Programme: #' + String(programme.id || 'N/A') + ' (' + String(programme.action || 'n/a') + ')');
    lines.push('- Annee Universitaire: #' + String(annee.id || 'N/A') + ' (' + String(annee.action || 'n/a') + ')');
    lines.push('- Formation: #' + String(formation.id || 'N/A') + ' (' + String(formation.action || 'n/a') + ')');
    lines.push('- Periode S1: #' + String((periodes.S1 && periodes.S1.id) || 'N/A') + ' (' + String((periodes.S1 && periodes.S1.action) || 'n/a') + ')');
    lines.push('- Periode S2: #' + String((periodes.S2 && periodes.S2.id) || 'N/A') + ' (' + String((periodes.S2 && periodes.S2.action) || 'n/a') + ')');

    var matiereSync = Array.isArray(report.matiere_module_sync) ? report.matiere_module_sync : [];
    lines.push('');
    lines.push('Matieres/Modules Synced: ' + String(matiereSync.length));

    var studentReport = Array.isArray(report.student_report) ? report.student_report : [];
    lines.push('Students Synced: ' + String(studentReport.length));
    studentReport.slice(0, 12).forEach(function (item, index) {
      var etudiant = item.etudiant || {};
      var inscription = item.inscription || {};
      var group = item.group || {};
      var resultats = Array.isArray(item.resultats) ? item.resultats : [];
      lines.push('');
      lines.push((index + 1) + '. ' + String(item.nom || '') + ' ' + String(item.prenom || ''));
      lines.push('   - Etudiant #' + String(etudiant.id || 'N/A') + ' (' + String(etudiant.action || 'n/a') + ')');
      lines.push('   - Groupe #' + String(group.id || 'N/A') + ' [' + String(group.code || 'N/A') + '] (' + String(group.action || 'n/a') + ')');
      lines.push('   - Inscription #' + String(inscription.id || 'N/A') + ' (' + String(inscription.action || 'n/a') + ')');
      lines.push('   - Resultats upserted: ' + String(resultats.length));
    });

    if (studentReport.length > 12) {
      lines.push('');
      lines.push('... ' + String(studentReport.length - 12) + ' more students omitted in preview ...');
    }

    return lines.join('\n');
  }

  function renderSyncReport(report, isError) {
    if (!syncReportPanel) {
      return;
    }

    var now = new Date();
    var stamp = now.toLocaleTimeString();

    if (isError) {
      setSyncReportStatus('error', 'Failed');
      if (syncReportMeta) {
        syncReportMeta.textContent = 'Last attempt: ' + stamp;
      }
      if (syncReportBody) {
        syncReportBody.textContent = 'Database sync failed.\n' + String(report || 'Unknown error');
      }
      return;
    }

    setSyncReportStatus('ok', 'Synced');
    if (syncReportMeta) {
      syncReportMeta.textContent = 'Last sync: ' + stamp + ' | Students: ' + Number((report && report.saved_students) || 0) + ' | Resultats: ' + Number((report && report.saved_resultats) || 0);
    }
    if (syncReportBody) {
      syncReportBody.textContent = buildSyncReportDetails(report);
    }
  }

  function closeActiveSuggestionDropdown() {
    if (activeSuggestionDropdown && activeSuggestionDropdown.parentNode) {
      activeSuggestionDropdown.parentNode.removeChild(activeSuggestionDropdown);
    }
    activeSuggestionDropdown = null;
  }

  function ensureNameValidationBox() {
    if (nameValidationBox && nameValidationBox.parentNode) {
      return nameValidationBox;
    }
    if (!warningBox || !warningBox.parentNode) {
      return null;
    }

    var box = document.createElement('div');
    box.id = 'nameValidationBox';
    box.style.display = 'none';
    box.style.background = '#FEE2E2';
    box.style.border = '1px solid #FCA5A5';
    box.style.borderRadius = '9px';
    box.style.padding = '7px 13px';
    box.style.fontSize = '12px';
    box.style.color = '#991B1B';
    box.style.flexShrink = '0';
    warningBox.parentNode.insertBefore(box, warningBox.nextSibling);
    nameValidationBox = box;
    return nameValidationBox;
  }

  function getPageType(page) {
    var result = page && page.result ? page.result : {};
    return String(result.type || 'unknown');
  }

  function getRecordStatusLabel(record) {
    var status = String((record && record.status) || 'unknown').toLowerCase();
    if (status === 'ok' || status === 'completed') {
      return 'Completed';
    }
    if (status === 'failed') {
      return 'Failed';
    }
    if (status === 'processing') {
      return 'Processing';
    }
    return 'Unknown';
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

  function setActive(el) {
    document.querySelectorAll('.nav-item').forEach(function (n) {
      n.classList.remove('active');
      var svg = n.querySelector('svg');
      if (svg) {
        if (svg.getAttribute('fill') && svg.getAttribute('fill') !== 'none') svg.setAttribute('fill', '#266FA3');
        if (svg.getAttribute('stroke') && svg.getAttribute('stroke') !== 'none') svg.setAttribute('stroke', '#266FA3');
        svg.querySelectorAll('path, circle, ellipse, line, polyline, rect, polygon').forEach(function (child) {
          if (child.getAttribute('stroke') && child.getAttribute('stroke') !== 'none') child.setAttribute('stroke', '#266FA3');
          if (child.getAttribute('fill') && child.getAttribute('fill') !== 'none') child.setAttribute('fill', '#266FA3');
        });
      }
    });

    el.classList.add('active');
    var activeSvg = el.querySelector('svg');
    if (activeSvg) {
      if (activeSvg.getAttribute('fill') && activeSvg.getAttribute('fill') !== 'none') activeSvg.setAttribute('fill', 'white');
      if (activeSvg.getAttribute('stroke') && activeSvg.getAttribute('stroke') !== 'none') activeSvg.setAttribute('stroke', 'white');
      activeSvg.querySelectorAll('path, circle, ellipse, line, polyline, rect, polygon').forEach(function (child) {
        if (child.getAttribute('stroke') && child.getAttribute('stroke') !== 'none') child.setAttribute('stroke', 'white');
        if (child.getAttribute('fill') && child.getAttribute('fill') !== 'none') child.setAttribute('fill', 'white');
      });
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

    var activeItem = document.querySelector('.nav-item.active');
    if (activeItem) {
      setActive(activeItem);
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

  function readLocalRecords() {
    try {
      var raw = localStorage.getItem(COMPLETED_EXTRACTIONS_STORAGE_KEY);
      var parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch (_err) {
      return [];
    }
  }

  function writeLocalRecords(nextRecords) {
    try {
      localStorage.setItem(COMPLETED_EXTRACTIONS_STORAGE_KEY, JSON.stringify(Array.isArray(nextRecords) ? nextRecords : []));
    } catch (_err) {
      // ignore storage errors
    }
  }

  function getRecordIdentityKey(record) {
    if (!record || typeof record !== 'object') {
      return '';
    }
    var id = String(record.id || '').trim();
    if (id) {
      return 'id::' + id;
    }
    var batchId = String(record.batch_id || '').trim();
    var fileName = String(record.file_name || '').trim().toLowerCase();
    if (batchId && fileName) {
      return 'batch_file::' + batchId + '::' + fileName;
    }
    if (fileName) {
      return 'file::' + fileName;
    }
    return '';
  }

  function hasLocalValidationEdits(record) {
    return Boolean(record && record._validation_saved_at);
  }

  function getRecordPagesScore(record) {
    var pages = Array.isArray(record && record.pages) ? record.pages : [];
    var total = pages.length;
    var withImages = 0;
    var withResult = 0;
    var okPages = 0;

    pages.forEach(function (page) {
      if (page && page.image_path) {
        withImages += 1;
      }
      if (page && page.result) {
        withResult += 1;
      }
      if (String(page && page.status || '').toLowerCase() === 'ok') {
        okPages += 1;
      }
    });

    return (withImages * 1000) + (withResult * 100) + (okPages * 10) + total;
  }

  function pickPreferredRecord(localRecord, backendRecord) {
    if (!localRecord) {
      return backendRecord;
    }
    if (!backendRecord) {
      return localRecord;
    }

    if (hasLocalValidationEdits(localRecord)) {
      return localRecord;
    }

    var localScore = getRecordPagesScore(localRecord);
    var backendScore = getRecordPagesScore(backendRecord);
    if (backendScore > localScore) {
      return backendRecord;
    }
    return localRecord;
  }

  function mergeRecordsPreferLocal(backendRecords, localRecords) {
    var backend = Array.isArray(backendRecords) ? backendRecords : [];
    var local = Array.isArray(localRecords) ? localRecords : [];
    if (!backend.length) {
      return local.slice();
    }
    if (!local.length) {
      return backend.slice();
    }

    var localByKey = {};
    local.forEach(function (record) {
      var key = getRecordIdentityKey(record);
      if (key) {
        localByKey[key] = record;
      }
    });

    var usedKeys = {};
    var merged = backend.map(function (record) {
      var key = getRecordIdentityKey(record);
      if (key && localByKey[key]) {
        usedKeys[key] = true;
        return pickPreferredRecord(localByKey[key], record);
      }
      return record;
    });

    local.forEach(function (record) {
      var key = getRecordIdentityKey(record);
      if (!key || usedKeys[key]) {
        return;
      }
      merged.push(record);
    });

    return merged;
  }

  function readValidationSelection() {
    try {
      var raw = window.sessionStorage.getItem(VALIDATION_SELECTION_STORAGE_KEY);
      if (!raw) {
        return null;
      }
      var parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch (_err) {
      return null;
    }
  }

  function clearValidationSelection() {
    try {
      window.sessionStorage.removeItem(VALIDATION_SELECTION_STORAGE_KEY);
    } catch (_err) {
      // ignore storage errors
    }
  }

  function findRecordIndexBySelection(selection) {
    if (!selection || !records.length) {
      return -1;
    }

    var recordId = String(selection.recordId || '').trim();
    var fileName = String(selection.fileName || '').trim().toLowerCase();
    var batchId = String(selection.batchId || '').trim();

    return records.findIndex(function (record) {
      var currentId = String(record && record.id || '').trim();
      var currentFileName = String(record && record.file_name || '').trim().toLowerCase();
      var currentBatchId = String(record && record.batch_id || '').trim();

      if (recordId && currentId === recordId) {
        return true;
      }
      if (fileName && currentFileName && fileName === currentFileName) {
        return true;
      }
      if (batchId && fileName && currentBatchId === batchId && currentFileName === fileName) {
        return true;
      }
      return false;
    });
  }

  function applyRecordSelectionFromQuery() {
    if (!records.length) {
      return;
    }

    try {
      var params = new URLSearchParams(window.location.search || '');
      var requestedRecordId = String(params.get('record_id') || '').trim();
      var requestedFileName = String(params.get('file_name') || '').trim().toLowerCase();
      var matchedIndex = -1;

      if (requestedRecordId) {
        matchedIndex = records.findIndex(function (record) {
          return String(record && record.id || '') === requestedRecordId;
        });
      }

      if (matchedIndex < 0 && requestedFileName) {
        matchedIndex = records.findIndex(function (record) {
          return String(record && record.file_name || '').trim().toLowerCase() === requestedFileName;
        });
      }

      if (matchedIndex < 0 && (requestedRecordId || requestedFileName)) {
        var selection = readValidationSelection();
        if (selection) {
          matchedIndex = findRecordIndexBySelection(selection);

          if (matchedIndex < 0 && selection.record) {
            records.unshift(selection.record);
            matchedIndex = 0;
          }

          if (matchedIndex >= 0) {
            clearValidationSelection();
          }
        }
      }

      if (matchedIndex >= 0) {
        selectedRecordIndex = matchedIndex;
        currentPageIndex = 0;
      }
    } catch (_err) {
      // ignore malformed query strings
    }
  }

  async function loadRecords() {
    var localRecords = readLocalRecords();

    try {
      var response = await api.getCompletedExtractions(100);
      var backendRecords = Array.isArray(response.records) ? response.records : [];
      if (backendRecords.length) {
        records = mergeRecordsPreferLocal(backendRecords, localRecords);
        writeLocalRecords(records);
        return;
      }
    } catch (_err) {
      // fallback below
    }
    records = localRecords;
  }

  function getSelectedRecord() {
    if (!records.length) {
      return null;
    }
    if (selectedRecordIndex < 0) {
      selectedRecordIndex = 0;
    }
    if (selectedRecordIndex >= records.length) {
      selectedRecordIndex = records.length - 1;
    }
    return records[selectedRecordIndex] || null;
  }

  function getSortedPages(record) {
    var pages = Array.isArray(record && record.pages) ? record.pages.slice() : [];
    pages.sort(function (a, b) {
      var aNum = Number(a.page_number || 0);
      var bNum = Number(b.page_number || 0);
      if (aNum !== bNum) {
        return aNum - bNum;
      }
      var aOrder = Number(a && a.sort_order != null ? a.sort_order : (a && a._auto_table_de_matieres ? -1 : 0));
      var bOrder = Number(b && b.sort_order != null ? b.sort_order : (b && b._auto_table_de_matieres ? -1 : 0));
      if (aOrder !== bOrder) {
        return aOrder - bOrder;
      }
      return 0;
    });
    return pages;
  }

  function getCurrentPage() {
    var record = getSelectedRecord();
    if (!record) {
      return null;
    }
    var pages = getSortedPages(record);
    if (!pages.length) {
      return null;
    }
    if (currentPageIndex < 0) {
      currentPageIndex = 0;
    }
    if (currentPageIndex >= pages.length) {
      currentPageIndex = pages.length - 1;
    }
    return pages[currentPageIndex];
  }

  function isManualEntryCandidate(page) {
    if (!page) {
      return false;
    }
    var status = String(page.status || '').toLowerCase();
    if (status === 'missing') {
      return true;
    }
    if (!page.result || typeof page.result !== 'object') {
      return true;
    }
    return !page.result.type;
  }

  function ensureStudentPageResult(page) {
    if (!page) {
      return false;
    }
    if (!page.result || typeof page.result !== 'object') {
      page.result = {};
    }
    var currentType = String(page.result.type || '').trim().toLowerCase();
    if (currentType === 'table_de_matieres') {
      return false;
    }
    page.result.type = 'multiple_students';
    if (!Array.isArray(page.result.students)) {
      page.result.students = [];
    }
    if (!Array.isArray(page.result.modules)) {
      page.result.modules = [];
    }
    return true;
  }

  function ensureMatieresPageResult(page) {
    if (!page) {
      return false;
    }
    if (!page.result || typeof page.result !== 'object') {
      page.result = {};
    }
    var currentType = String(page.result.type || '').trim().toLowerCase();
    if (currentType && currentType !== 'table_de_matieres') {
      return false;
    }
    page.result.type = 'table_de_matieres';
    if (!Array.isArray(page.result.matieres)) {
      page.result.matieres = [];
    }
    if (!page.result.moyennePromotion || typeof page.result.moyennePromotion !== 'object') {
      page.result.moyennePromotion = {};
    }
    return true;
  }

  function ensureResultatsPageResult(page) {
    if (!page) {
      return false;
    }
    if (!page.result || typeof page.result !== 'object') {
      page.result = {};
    }
    var currentType = String(page.result.type || '').trim().toLowerCase();
    if (currentType && currentType !== 'resultats_annonce') {
      return false;
    }
    page.result.type = 'resultats_annonce';
    if (!Array.isArray(page.result.students)) {
      page.result.students = [];
    }
    return true;
  }

  function setCurrentPageAsStudents() {
    var page = getCurrentPage();
    if (!page) {
      return;
    }
    if (!ensureStudentPageResult(page)) {
      alert('This page is currently marked as a matieres table.');
      return;
    }
    var record = getSelectedRecord();
    if (record) {
      var matieresPage = findMatieresPageForRecord(record);
      if (matieresPage) {
        var moduleDefs = buildModuleDefsFromMatieresPage(matieresPage);
        if (moduleDefs.length && (!Array.isArray(page.result.modules) || !page.result.modules.length)) {
          page.result.modules = toResultModules(moduleDefs);
        }
      }

      if (!Array.isArray(page.result.students) || !page.result.students.length) {
        var resultsPage = findResultsPageForRecord(record);
        if (resultsPage) {
          var mappedStudents = buildStudentsFromResultsPage(resultsPage);
          if (mappedStudents.length) {
            page.result.students = mappedStudents;
          }
        }
      }
    }
    renderSelectedPage();
    requestAutosave('set-page-students', false);
  }

  function setCurrentPageAsMatieres() {
    var page = getCurrentPage();
    if (!page) {
      return;
    }
    if (!ensureMatieresPageResult(page)) {
      alert('This page is currently marked as a students table.');
      return;
    }
    renderSelectedPage();
    requestAutosave('set-page-matieres', false);
  }

  function setCurrentPageAsResultats() {
    var page = getCurrentPage();
    if (!page) {
      return;
    }
    if (!ensureResultatsPageResult(page)) {
      alert('This page is currently marked as another page type.');
      return;
    }
    renderSelectedPage();
    requestAutosave('set-page-resultats', false);
  }

  function findMatieresPageForRecord(record) {
    var pages = getSortedPages(record);
    for (var i = 0; i < pages.length; i += 1) {
      var page = pages[i];
      var result = page && page.result ? page.result : null;
      if (!result || String(result.type || '').toLowerCase() !== 'table_de_matieres') {
        continue;
      }
      var matieres = Array.isArray(result.matieres) ? result.matieres : [];
      if (matieres.length) {
        return page;
      }
    }
    return null;
  }

  function hasAnyMatieresPage(record) {
    var pages = getSortedPages(record);
    for (var i = 0; i < pages.length; i += 1) {
      var page = pages[i];
      if (String(getPageType(page) || '').toLowerCase() === 'table_de_matieres') {
        return true;
      }
    }
    return false;
  }

  function findResultsPageForRecord(record) {
    var pages = getSortedPages(record);
    for (var i = 0; i < pages.length; i += 1) {
      var page = pages[i];
      var result = page && page.result ? page.result : null;
      if (!result || String(result.type || '').toLowerCase() !== 'resultats_annonce') {
        continue;
      }
      var students = Array.isArray(result.students) ? result.students : [];
      if (students.length) {
        return page;
      }
    }
    return null;
  }

  function findFirstSingleStudentPage(record) {
    var pages = getSortedPages(record);
    for (var i = 0; i < pages.length; i += 1) {
      var page = pages[i];
      if (String(getPageType(page) || '').toLowerCase() === 'single_student') {
        return { page: page, index: i };
      }
    }
    return null;
  }

  function buildMatieresFromSingleStudentPage(page) {
    var result = page && page.result ? page.result : {};
    var modules = Array.isArray(result.modules) ? result.modules : [];
    var matieres = [];

    modules.forEach(function (module) {
      var item = module || {};
      var abrev = String(item.code || item.name || item.module || item.libelle || '').trim();
      var libelle = String(item.libelle || item.name || item.code || item.module || '').trim();

      if (!abrev && libelle) {
        abrev = libelle;
      }
      if (!libelle && abrev) {
        libelle = abrev;
      }
      if (!abrev && !libelle) {
        return;
      }

      var noteS1Raw = pickFirstNonEmpty([item.noteS1, item.note_s1]);
      var noteS2Raw = pickFirstNonEmpty([item.noteS2, item.note_s2]);
      var explicitEmptyS1 = item.noteS1ExplicitEmpty === true || item.note_s1_explicit_empty === true;
      var explicitEmptyS2 = item.noteS2ExplicitEmpty === true || item.note_s2_explicit_empty === true;
      var hasS1 = !explicitEmptyS1 && toFiniteNumberOrNull(noteS1Raw) != null;
      var hasS2 = !explicitEmptyS2 && toFiniteNumberOrNull(noteS2Raw) != null;

      var coefS1 = pickFirstNonEmpty([item.coefS1, item.coef_s1]);
      var coefS2 = pickFirstNonEmpty([item.coefS2, item.coef_s2]);
      var genericCoef = pickFirstNonEmpty([item.coef, item.coefficient, item.credit, item.credits]);

      if (coefS1 == null && genericCoef != null && hasS1) {
        coefS1 = genericCoef;
      }
      if (coefS2 == null && genericCoef != null && hasS2) {
        coefS2 = genericCoef;
      }

      matieres.push({
        abrev: abrev,
        libelle: libelle,
        coef: {
          S1: coefS1 != null ? coefS1 : null,
          S2: coefS2 != null ? coefS2 : null,
        },
        moyenne: {},
      });
    });

    return matieres;
  }

  function createAutoMatieresPageFromSingle(sourcePage, matieres) {
    return {
      page_number: sourcePage ? sourcePage.page_number : null,
      image_path: sourcePage ? sourcePage.image_path : null,
      status: sourcePage ? sourcePage.status : null,
      result: {
        type: 'table_de_matieres',
        matieres: Array.isArray(matieres) ? matieres : [],
        moyennePromotion: {},
      },
      _auto_table_de_matieres: true,
      sort_order: -1,
    };
  }

  function ensureAutoMatieresPageForRecord(record) {
    if (!record || !Array.isArray(record.pages)) {
      return false;
    }
    if (record._auto_matieres_single_student === true) {
      return false;
    }
    if (hasAnyMatieresPage(record)) {
      record._auto_matieres_single_student = true;
      return false;
    }

    var firstSingle = findFirstSingleStudentPage(record);
    if (!firstSingle || !firstSingle.page) {
      record._auto_matieres_single_student = true;
      return false;
    }

    var matieres = buildMatieresFromSingleStudentPage(firstSingle.page);
    if (!matieres.length) {
      record._auto_matieres_single_student = true;
      return false;
    }

    record.pages.push(createAutoMatieresPageFromSingle(firstSingle.page, matieres));
    record._auto_matieres_single_student = true;
    return true;
  }

  function buildModuleDefsFromMatieresPage(page) {
    if (!page || !page.result) {
      return [];
    }
    var matieres = parseMatieresFromResult(page.result);
    var moduleDefs = matieres.map(function (matiere, index) {
      var label = String(matiere.abrev || matiere.libelle || '').trim();
      if (!label) {
        label = 'Module ' + (index + 1);
      }
      var coefficient = null;
      if (matiere.coefS1 != null && String(matiere.coefS1).trim() !== '') {
        coefficient = matiere.coefS1;
      } else if (matiere.coefS2 != null && String(matiere.coefS2).trim() !== '') {
        coefficient = matiere.coefS2;
      }
      return {
        label: label,
        coefficient: coefficient,
      };
    });
    return moduleDefs.filter(function (def) { return def && def.label; });
  }

  function buildStudentsFromResultsPage(page) {
    if (!page || !page.result) {
      return [];
    }
    var students = Array.isArray(page.result.students) ? page.result.students : [];
    return students
      .map(function (student) {
        return {
          nom: student.nom || '',
          prenom: student.prenom || '',
          matricule: null,
          modules: [],
          decision: student.decision || null,
        };
      })
      .filter(function (student) {
        return String(student.nom || '').trim() || String(student.prenom || '').trim();
      });
  }

  function toCleanMetaValue(value) {
    if (value == null) {
      return '';
    }
    var cleaned = String(value).trim();
    if (/^n\/?a$/i.test(cleaned)) {
      return '';
    }
    return cleaned;
  }

  function pickMetaValue(candidates) {
    for (var i = 0; i < candidates.length; i += 1) {
      var clean = toCleanMetaValue(candidates[i]);
      if (clean) {
        return clean;
      }
    }
    return '';
  }

  function emptySharedMeta() {
    return {
      year: '',
      level: '',
      spec: '',
      title: '',
    };
  }

  function mergeMissingSharedMeta(targetMeta, sourceMeta) {
    ['year', 'level', 'spec', 'title'].forEach(function (key) {
      if (!toCleanMetaValue(targetMeta[key])) {
        targetMeta[key] = toCleanMetaValue(sourceMeta[key]);
      }
    });
    return targetMeta;
  }

  function extractSharedMetaFromResult(resultObj) {
    var result = resultObj || {};
    var student = result.student || {};

    return {
      year: pickMetaValue([
        result.annee,
        result.year,
        student.year,
      ]),
      level: pickMetaValue([
        result.anneeEtude,
        result.level,
      ]),
      spec: pickMetaValue([
        result.section,
        result.option,
        result.sectionCode,
      ]),
      title: pickMetaValue([
        result.title,
        student.section,
        result.section,
        result.option,
        result.sectionCode,
      ]),
    };
  }

  function buildSharedMetaFromRecord(record) {
    var pages = getSortedPages(record);
    var groupedPages = {
      cover: [],
      multiple_students: [],
      single_student: [],
      other: [],
    };

    pages.forEach(function (page) {
      var type = String((page && page.result && page.result.type) || '').toLowerCase();
      if (type === 'cover' || type === 'first_cover') {
        groupedPages.cover.push(page);
        return;
      }
      if (type === 'multiple_students') {
        groupedPages.multiple_students.push(page);
        return;
      }
      if (type === 'single_student') {
        groupedPages.single_student.push(page);
        return;
      }
      groupedPages.other.push(page);
    });

    var sharedMeta = emptySharedMeta();
    var hasCoverPages = groupedPages.cover.length > 0;
    var priorityGroups = hasCoverPages
      ? [groupedPages.cover]
      : [
        groupedPages.multiple_students,
        groupedPages.single_student,
        groupedPages.other,
      ];

    priorityGroups.forEach(function (group) {
      group.forEach(function (page) {
        mergeMissingSharedMeta(sharedMeta, extractSharedMetaFromResult(page && page.result));
      });
    });

    return sharedMeta;
  }

  function getRecordSharedMeta(record) {
    if (!record) {
      return emptySharedMeta();
    }

    if (record.shared_meta && typeof record.shared_meta === 'object') {
      return {
        year: toCleanMetaValue(record.shared_meta.year),
        level: toCleanMetaValue(record.shared_meta.level),
        spec: toCleanMetaValue(record.shared_meta.spec),
        title: toCleanMetaValue(record.shared_meta.title),
      };
    }

    var computed = buildSharedMetaFromRecord(record);
    record.shared_meta = computed;
    return computed;
  }

  function collectSharedMetaFromUI() {
    return {
      year: toCleanMetaValue(metaYear && metaYear.textContent),
      level: toCleanMetaValue(metaLevel && metaLevel.textContent),
      spec: toCleanMetaValue(metaSpec && metaSpec.textContent),
      title: toCleanMetaValue(metaTitle && metaTitle.textContent),
    };
  }

  function setMetaElementText(el, value) {
    if (!el) {
      return;
    }
    el.textContent = value || 'N/A';
  }

  function applySharedMetaToResult(resultObj, sharedMeta) {
    var result = resultObj || {};
    result.annee = sharedMeta.year || null;
    result.anneeEtude = sharedMeta.level || null;
    result.section = sharedMeta.spec || null;
    result.title = sharedMeta.title || null;
  }

  function applySharedMetaToRecord(record, sharedMeta) {
    if (!record) {
      return;
    }

    record.shared_meta = {
      year: sharedMeta.year || '',
      level: sharedMeta.level || '',
      spec: sharedMeta.spec || '',
      title: sharedMeta.title || '',
    };

    var pages = getSortedPages(record);
    pages.forEach(function (page) {
      if (!page) {
        return;
      }
      if (!page.result || typeof page.result !== 'object') {
        page.result = {};
      }
      applySharedMetaToResult(page.result, record.shared_meta);
    });
  }

  function syncSharedMetaFromInputsToRecord() {
    if (!editMode) {
      return;
    }
    var record = getSelectedRecord();
    if (!record) {
      return;
    }
    applySharedMetaToRecord(record, collectSharedMetaFromUI());
  }

  function toTmpUrl(imagePath) {
    if (!imagePath) {
      return null;
    }
    var normalized = String(imagePath).replace(/\\/g, '/');
    var marker = '/tmp/';
    var idx = normalized.toLowerCase().indexOf(marker);
    if (idx === -1) {
      return null;
    }
    // Encode spaces and other special characters so FastAPI static files can serve the image.
    return encodeURI(normalized.slice(idx));
  }

  function updatePreviewZoomDisplay() {
    if (zoomValueEl) {
      zoomValueEl.textContent = Math.round(previewZoom * 100) + '%';
    }

    if (previewCard) {
      previewCard.classList.toggle('has-image', previewHasImage);
      previewCard.style.cursor = previewHasImage && previewZoom > 1 ? (previewDragging ? 'grabbing' : 'grab') : 'default';
    }

    if (previewSurface) {
      var currentRotation = getCurrentPreviewRotation();
      var rotationScale = getPreviewRotationScale(currentRotation);
      if (previewHasImage) {
        if (previewZoom <= 1) {
          previewSurface.style.backgroundSize = 'contain';
          previewSurface.style.backgroundPosition = 'center';
        } else {
          previewSurface.style.backgroundSize = (previewZoom * 100) + '%';
          previewSurface.style.backgroundPosition = 'calc(50% + ' + previewOffsetX + 'px) calc(50% + ' + previewOffsetY + 'px)';
        }
      } else {
        previewSurface.style.backgroundSize = 'contain';
        previewSurface.style.backgroundPosition = 'center';
      }
      previewSurface.style.transform = 'rotate(' + currentRotation + 'deg) scale(' + rotationScale + ')';
    }

    if (previewModalImage && previewModalOpen) {
      previewModalImage.style.transform = 'rotate(' + getCurrentPreviewRotation() + 'deg)';
    }
  }

  function getCurrentPreviewKey() {
    var record = getSelectedRecord();
    var page = getCurrentPage();
    if (!record || !page) {
      return null;
    }
    var recordId = String(record.id || record.file_name || 'record');
    var pageNum = String(Number(page.page_number || (currentPageIndex + 1)));
    return recordId + '::' + pageNum;
  }

  function getCurrentPreviewRotation() {
    var key = getCurrentPreviewKey();
    if (!key) {
      return 0;
    }
    return Number(previewRotationByPageKey[key] || 0);
  }

  function getPreviewRotationScale(rotation) {
    if (!previewCard) {
      return 1;
    }
    var width = Number(previewCard.clientWidth || 0);
    var height = Number(previewCard.clientHeight || 0);
    if (!(width > 0) || !(height > 0)) {
      return 1;
    }

    var normalized = ((Number(rotation || 0) % 360) + 360) % 360;
    var isQuarterTurn = normalized === 90 || normalized === 270;
    if (!isQuarterTurn) {
      return 1;
    }

    return Math.min(width / height, height / width);
  }

  function rotatePreview(delta) {
    var key = getCurrentPreviewKey();
    if (!key || !previewHasImage) {
      return;
    }
    var current = Number(previewRotationByPageKey[key] || 0);
    var next = current + Number(delta || 0);
    if (!Number.isFinite(next)) {
      next = current;
    }
    while (next >= 360) next -= 360;
    while (next < 0) next += 360;
    previewRotationByPageKey[key] = next;
    previewZoom = 1;
    previewOffsetX = 0;
    previewOffsetY = 0;
    updatePreviewZoomDisplay();
  }

  function resetPreviewRotation() {
    var key = getCurrentPreviewKey();
    if (!key) {
      return;
    }
    previewRotationByPageKey[key] = 0;
    updatePreviewZoomDisplay();
  }

  function adjustPreviewZoom(delta) {
    if (!previewHasImage) {
      return;
    }
    previewZoom = Math.max(0.5, Math.min(4, previewZoom + Number(delta || 0)));
    updatePreviewZoomDisplay();
  }

  function resetPreviewZoom() {
    previewZoom = 1;
    previewOffsetX = 0;
    previewOffsetY = 0;
    updatePreviewZoomDisplay();
  }

  function renderPreview() {
    var record = getSelectedRecord();
    var page = getCurrentPage();
    var pages = record ? getSortedPages(record) : [];
    var pageNumber = page ? Number(page.page_number || (currentPageIndex + 1)) : 0;
    var pageType = page ? getPageType(page) : 'unknown';
    var pageStatus = page && page.status ? String(page.status).toUpperCase() : 'N/A';

    pageLabel.textContent = 'PDF Preview — Page ' + (pageNumber || 1) + ' (' + pageType + ')';
    pageInfo.textContent = 'Page ' + (pages.length ? (currentPageIndex + 1) : 0) + ' / ' + pages.length;

    if (warningBox) {
      warningBox.textContent = 'Page status: ' + pageStatus + ' | Type: ' + pageType + ' — verify before saving';
    }

    if (previewCard) {
      var imageUrl = page ? toTmpUrl(page.image_path) : null;
      previewImageUrl = imageUrl;
      previewHasImage = Boolean(imageUrl);
      if (previewSurface) {
        previewSurface.style.backgroundPosition = 'center';
        previewSurface.style.backgroundRepeat = 'no-repeat';
        previewSurface.style.backgroundImage = imageUrl ? ('url("' + imageUrl + '")') : 'none';
      }
      if (!imageUrl) {
        previewZoom = 1;
        previewOffsetX = 0;
        previewOffsetY = 0;
      }
      updatePreviewZoomDisplay();
      syncPreviewModalImage();
    }
  }

  function syncPreviewModalImage() {
    if (!previewModalImage) {
      return;
    }
    if (!previewImageUrl) {
      previewModalImage.removeAttribute('src');
      return;
    }
    previewModalImage.src = previewImageUrl;
    previewModalImage.style.transform = 'rotate(' + getCurrentPreviewRotation() + 'deg)';
  }

  function openPreviewModal() {
    if (!previewModal || !previewHasImage) {
      return;
    }
    syncPreviewModalImage();
    previewModal.classList.add('open');
    previewModal.setAttribute('aria-hidden', 'false');
    document.body.classList.add('validation-modal-open');
    previewModalOpen = true;
  }

  function closePreviewModal() {
    if (!previewModal) {
      return;
    }
    previewModal.classList.remove('open');
    previewModal.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('validation-modal-open');
    previewModalOpen = false;
  }

  function toPreviewLocalPanDelta(deltaX, deltaY) {
    var dx = Number(deltaX || 0);
    var dy = Number(deltaY || 0);
    if (!dx && !dy) {
      return { x: 0, y: 0 };
    }

    var normalized = ((Number(getCurrentPreviewRotation() || 0) % 360) + 360) % 360;
    var localX = dx;
    var localY = dy;

    if (normalized === 90) {
      localX = dy;
      localY = -dx;
    } else if (normalized === 180) {
      localX = -dx;
      localY = -dy;
    } else if (normalized === 270) {
      localX = -dy;
      localY = dx;
    }

    // The preview surface is additionally scaled to fit quarter turns;
    // compensate so dragging feels 1:1 in screen space.
    var rotationScale = getPreviewRotationScale(normalized);
    var scale = Number(rotationScale || 1);
    if (scale > 0 && scale !== 1) {
      localX /= scale;
      localY /= scale;
    }

    return { x: localX, y: localY };
  }

  function panPreview(deltaX, deltaY) {
    if (!previewHasImage || previewZoom <= 1) {
      return;
    }
    var mapped = toPreviewLocalPanDelta(deltaX, deltaY);
    previewOffsetX += mapped.x;
    previewOffsetY += mapped.y;
    updatePreviewZoomDisplay();
  }

  function splitName(fullName) {
    var value = String(fullName || '').trim();
    if (!value) {
      return { nom: '', prenom: '' };
    }
    var tokens = value.split(/\s+/);
    if (tokens.length === 1) {
      return { nom: tokens[0], prenom: '' };
    }
    return {
      nom: tokens[0],
      prenom: tokens.slice(1).join(' '),
    };
  }

  function pickFirstNonEmpty(values) {
    for (var i = 0; i < values.length; i += 1) {
      var value = values[i];
      if (value == null) {
        continue;
      }
      if (typeof value === 'string' && !value.trim()) {
        continue;
      }
      return value;
    }
    return null;
  }

  function toFiniteNumberOrNull(value) {
    var text = String(value == null ? '' : value).trim();
    if (!text || text === '/' || text === '／') {
      return null;
    }
    var num = Number(text.replace(',', '.'));
    return Number.isFinite(num) ? num : null;
  }

  function parseOptionalAcademicCell(value) {
    var text = String(value == null ? '' : value).trim();
    if (!text) {
      return { value: null, explicitEmpty: false };
    }
    if (text === '/' || text === '／') {
      return { value: null, explicitEmpty: true };
    }
    var normalized = text.replace(',', '.');
    var num = Number(normalized);
    return {
      value: Number.isFinite(num) ? num : null,
      explicitEmpty: false,
    };
  }

  function parseStudentsFromResult(resultObj) {
    var result = resultObj || {};
    var type = result.type || 'unknown';

    if (type === 'single_student') {
      var legacyStudent = result.student || {};
      var editedStudents = Array.isArray(result.students) ? result.students : [];
      var editedStudent = editedStudents.length ? (editedStudents[0] || {}) : {};
      var fallbackStudent = editedStudent && typeof editedStudent === 'object' ? editedStudent : {};

      var split = splitName(legacyStudent.name);
      var nomValue = pickFirstNonEmpty([editedStudent.nom, split.nom]) || '';
      var prenomValue = pickFirstNonEmpty([editedStudent.prenom, split.prenom]) || '';
      var matriculeValue = pickFirstNonEmpty([editedStudent.matricule, legacyStudent.matricule]) || null;

      var avgS1Value = pickFirstNonEmpty([editedStudent.avg_s1, legacyStudent.avg_s1, legacyStudent.semestre1_moyenne, result.semestre1_moyenne]);
      var avgS2Value = pickFirstNonEmpty([editedStudent.avg_s2, legacyStudent.avg_s2, legacyStudent.semestre2_moyenne, result.semestre2_moyenne]);
      var annualAvgValue = pickFirstNonEmpty([editedStudent.annual_avg, legacyStudent.annual_avg, legacyStudent.general_moyenne, result.general_moyenne]);
      var rankS1Value = pickFirstNonEmpty([editedStudent.rank_s1, legacyStudent.rank_s1, legacyStudent.semestre1_rang, result.semestre1_rang]);
      var rankS2Value = pickFirstNonEmpty([editedStudent.rank_s2, legacyStudent.rank_s2, legacyStudent.semestre2_rang, result.semestre2_rang]);
      var annualRankValue = pickFirstNonEmpty([editedStudent.annual_rank, legacyStudent.annual_rank, legacyStudent.general_rang, result.general_rang]);
      var avgS1Source = toFiniteNumberOrNull(avgS1Value) != null ? 'extracted' : 'missing';
      var avgS2Source = toFiniteNumberOrNull(avgS2Value) != null ? 'extracted' : 'missing';
      var annualAvgSource = toFiniteNumberOrNull(annualAvgValue) != null ? 'extracted' : 'missing';
      var rankS1Source = toFiniteNumberOrNull(rankS1Value) != null ? 'extracted' : 'missing';
      var rankS2Source = toFiniteNumberOrNull(rankS2Value) != null ? 'extracted' : 'missing';
      var annualRankSource = toFiniteNumberOrNull(annualRankValue) != null ? 'extracted' : 'missing';
      var moduleSource = (Array.isArray(editedStudent.modules) && editedStudent.modules.length)
        ? editedStudent.modules
        : (Array.isArray(result.modules) && result.modules.length
          ? result.modules
          : ((fallbackStudent && Array.isArray(fallbackStudent.modules)) ? fallbackStudent.modules : []));
      return [{
        nom: nomValue,
        prenom: prenomValue,
        matricule: matriculeValue,
        section_group: getStudentGroupValue(editedStudent) || getStudentGroupValue(legacyStudent),
        modules: (Array.isArray(moduleSource) ? moduleSource : []).map(function (module) {
          return {
            code: module.code || module.name || module.module || '',
            name: module.name || module.code || module.module || '',
            noteS1: module.noteS1 != null ? module.noteS1 : module.note_s1,
            noteS2: module.noteS2 != null ? module.noteS2 : module.note_s2,
            noteS1ExplicitEmpty: module.noteS1ExplicitEmpty === true || module.note_s1_explicit_empty === true,
            noteS2ExplicitEmpty: module.noteS2ExplicitEmpty === true || module.note_s2_explicit_empty === true,
            noteS1Source: module.noteS1Source || module.note_s1_source || null,
            noteS2Source: module.noteS2Source || module.note_s2_source || null,
          };
        }),
        decision: pickFirstNonEmpty([
          editedStudent.final_decision,
          editedStudent.decision_june,
          editedStudent.decision,
          legacyStudent.final_decision,
          legacyStudent.decisionFinaleDuConseil,
          legacyStudent.decision_june,
          legacyStudent.decisionDeJuin,
          legacyStudent.decision,
          (result.summary && result.summary.observation),
        ]),
        avg_s1: toFiniteNumberOrNull(avgS1Value),
        avg_s2: toFiniteNumberOrNull(avgS2Value),
        annual_avg: toFiniteNumberOrNull(annualAvgValue),
        rank_s1: toFiniteNumberOrNull(rankS1Value),
        rank_s2: toFiniteNumberOrNull(rankS2Value),
        annual_rank: toFiniteNumberOrNull(annualRankValue),
        avg_s1_source: avgS1Source,
        avg_s2_source: avgS2Source,
        annual_avg_source: annualAvgSource,
        rank_s1_source: rankS1Source,
        rank_s2_source: rankS2Source,
        annual_rank_source: annualRankSource,
        avg_s1_explicit_empty: editedStudent.avg_s1_explicit_empty === true || legacyStudent.avg_s1_explicit_empty === true || result.avg_s1_explicit_empty === true,
        avg_s2_explicit_empty: editedStudent.avg_s2_explicit_empty === true || legacyStudent.avg_s2_explicit_empty === true || result.avg_s2_explicit_empty === true,
        annual_avg_explicit_empty: editedStudent.annual_avg_explicit_empty === true || legacyStudent.annual_avg_explicit_empty === true || result.annual_avg_explicit_empty === true,
        rank_s1_explicit_empty: editedStudent.rank_s1_explicit_empty === true || legacyStudent.rank_s1_explicit_empty === true || result.rank_s1_explicit_empty === true,
        rank_s2_explicit_empty: editedStudent.rank_s2_explicit_empty === true || legacyStudent.rank_s2_explicit_empty === true || result.rank_s2_explicit_empty === true,
        annual_rank_explicit_empty: editedStudent.annual_rank_explicit_empty === true || legacyStudent.annual_rank_explicit_empty === true || result.annual_rank_explicit_empty === true,
        decision_june: pickFirstNonEmpty([editedStudent.decision_june, editedStudent.decision, legacyStudent.decision_june, legacyStudent.decisionDeJuin, legacyStudent.decision, (result.summary && result.summary.observation)]),
        final_decision: pickFirstNonEmpty([editedStudent.final_decision, editedStudent.decision, legacyStudent.final_decision, legacyStudent.decisionFinaleDuConseil, legacyStudent.decision, (result.summary && result.summary.observation)]),
        stage: pickFirstNonEmpty([editedStudent.stage, editedStudent.noteDeStage, legacyStudent.stage, legacyStudent.noteDeStage, legacyStudent.stageEligible, legacyStudent.stage_eligible]),
        diploma: pickFirstNonEmpty([editedStudent.diploma, legacyStudent.diploma, legacyStudent.diplome]),
      }];
    }

    if (type === 'multiple_students') {
      return (Array.isArray(result.students) ? result.students : []).map(function (student) {
        var moyenne = student.moyenne || {};
        var rang = student.rang || {};
        var avgS1Value = pickFirstNonEmpty([student.avg_s1, moyenne.S1, moyenne.s1, moyenne.semestre1, student.semestre1_moyenne]);
        var avgS2Value = pickFirstNonEmpty([student.avg_s2, moyenne.S2, moyenne.s2, moyenne.semestre2, student.semestre2_moyenne]);
        var annualAvgValue = pickFirstNonEmpty([student.annual_avg, moyenne.annuel, moyenne.general, student.general_moyenne]);
        var rankS1Value = pickFirstNonEmpty([student.rank_s1, rang.S1, rang.s1, rang.semestre1, student.semestre1_rang]);
        var rankS2Value = pickFirstNonEmpty([student.rank_s2, rang.S2, rang.s2, rang.semestre2, student.semestre2_rang]);
        var annualRankValue = pickFirstNonEmpty([student.annual_rank, rang.annuel, rang.general, student.general_rang]);
        var avgS1Source = toFiniteNumberOrNull(avgS1Value) != null ? 'extracted' : 'missing';
        var avgS2Source = toFiniteNumberOrNull(avgS2Value) != null ? 'extracted' : 'missing';
        var annualAvgSource = toFiniteNumberOrNull(annualAvgValue) != null ? 'extracted' : 'missing';
        var rankS1Source = toFiniteNumberOrNull(rankS1Value) != null ? 'extracted' : 'missing';
        var rankS2Source = toFiniteNumberOrNull(rankS2Value) != null ? 'extracted' : 'missing';
        var annualRankSource = toFiniteNumberOrNull(annualRankValue) != null ? 'extracted' : 'missing';
        return {
          nom: student.nom || '',
          prenom: student.prenom || '',
          matricule: student.matricule || null,
          section_group: getStudentGroupValue(student),
          modules: (Array.isArray(student.modules) ? student.modules : []).map(function (module) {
            return {
              code: module.code || module.name || module.module || '',
              name: module.name || module.code || module.module || '',
              noteS1: module.noteS1 != null ? module.noteS1 : module.note_s1,
              noteS2: module.noteS2 != null ? module.noteS2 : module.note_s2,
              noteS1ExplicitEmpty: module.noteS1ExplicitEmpty === true || module.note_s1_explicit_empty === true,
              noteS2ExplicitEmpty: module.noteS2ExplicitEmpty === true || module.note_s2_explicit_empty === true,
              noteS1Source: module.noteS1Source || module.note_s1_source || null,
              noteS2Source: module.noteS2Source || module.note_s2_source || null,
            };
          }),
          decision: pickFirstNonEmpty([student.final_decision, student.decisionFinaleDuConseil, student.decision_june, student.decisionDeJuin, student.decision]),
          avg_s1: toFiniteNumberOrNull(avgS1Value),
          avg_s2: toFiniteNumberOrNull(avgS2Value),
          annual_avg: toFiniteNumberOrNull(annualAvgValue),
          rank_s1: toFiniteNumberOrNull(rankS1Value),
          rank_s2: toFiniteNumberOrNull(rankS2Value),
          annual_rank: toFiniteNumberOrNull(annualRankValue),
          avg_s1_source: avgS1Source,
          avg_s2_source: avgS2Source,
          annual_avg_source: annualAvgSource,
          rank_s1_source: rankS1Source,
          rank_s2_source: rankS2Source,
          annual_rank_source: annualRankSource,
          avg_s1_explicit_empty: student.avg_s1_explicit_empty === true || result.avg_s1_explicit_empty === true,
          avg_s2_explicit_empty: student.avg_s2_explicit_empty === true || result.avg_s2_explicit_empty === true,
          annual_avg_explicit_empty: student.annual_avg_explicit_empty === true || result.annual_avg_explicit_empty === true,
          rank_s1_explicit_empty: student.rank_s1_explicit_empty === true || result.rank_s1_explicit_empty === true,
          rank_s2_explicit_empty: student.rank_s2_explicit_empty === true || result.rank_s2_explicit_empty === true,
          annual_rank_explicit_empty: student.annual_rank_explicit_empty === true || result.annual_rank_explicit_empty === true,
          decision_june: pickFirstNonEmpty([student.decision_june, student.decisionDeJuin, student.decision]),
          final_decision: pickFirstNonEmpty([student.final_decision, student.decisionFinaleDuConseil, student.decision]),
          stage: pickFirstNonEmpty([student.stage, student.noteDeStage, student.stageEligible, student.stage_eligible]),
          diploma: pickFirstNonEmpty([student.diploma, student.diplome]),
        };
      });
    }

    if (type === 'resultats_annonce') {
      return (Array.isArray(result.students) ? result.students : []).map(function (student) {
        return {
          nom: student.nom || '',
          prenom: student.prenom || '',
          matricule: null,
          section_group: getStudentGroupValue(student),
          modules: [],
          decision: student.decision || null,
          avg_s1: null,
          avg_s2: null,
          annual_avg: null,
          rank_s1: null,
          rank_s2: null,
          annual_rank: null,
          decision_june: student.decision || null,
          final_decision: student.decision || null,
          stage: null,
          diploma: null,
        };
      });
    }

    return [];
  }

  function getModuleLabel(module, index) {
    if (!module) {
      return 'Module ' + (index + 1);
    }
    var raw = module.code || module.name || module.module || module.libelle || ('Module ' + (index + 1));
    return String(raw).replace(/\s+/g, ' ').trim();
  }

  function getModuleCoefficient(module) {
    if (!module) {
      return null;
    }
    var value = module.coef;
    if (value == null) value = module.coefficient;
    if (value == null) value = module.credit;
    if (value == null) value = module.credits;
    if (value == null) return null;
    return String(value);
  }

  function getPageModuleDefinitions(result, students) {
    var sequences = [];
    if (Array.isArray(result && result.modules)) {
      sequences.push(result.modules);
    }

    (Array.isArray(students) ? students : []).forEach(function (student) {
      if (Array.isArray(student.modules) && student.modules.length) {
        sequences.push(student.modules);
      }
    });

    var maxLength = sequences.reduce(function (maxValue, sequence) {
      return Math.max(maxValue, sequence.length);
    }, 0);

    var defs = [];
    for (var i = 0; i < maxLength; i += 1) {
      var label = '';
      var coefficient = null;
      for (var j = 0; j < sequences.length; j += 1) {
        var mod = sequences[j][i];
        if (!mod) {
          continue;
        }
        if (!label) {
          label = getModuleLabel(mod, i);
        }
        if (coefficient == null) {
          coefficient = getModuleCoefficient(mod);
        }
      }
      defs.push({
        label: label || ('Module ' + (i + 1)),
        coefficient: coefficient,
      });
    }

    return defs;
  }

  function appendHeadCell(row, className, text, options) {
    var th = document.createElement('th');
    if (className) {
      th.className = className;
    }

    var opts = options || {};
    if (opts.colSpan) {
      th.colSpan = opts.colSpan;
    }

    if (opts.style) {
      Object.keys(opts.style).forEach(function (key) {
        th.style[key] = opts.style[key];
      });
    }

    if (opts.html) {
      th.innerHTML = opts.html;
    } else {
      th.textContent = text || '';
    }

    row.appendChild(th);
  }

  function buildModuleHeaderCell(moduleDef, index) {
    var th = document.createElement('th');
    th.className = 'th-group';
    th.style.color = '#085454';
    th.style.minWidth = '52px';
    th.style.fontSize = '9.5px';
    th.draggable = false;
    th.dataset.moduleIndex = String(index);
    th.dataset.moduleCoefficient = moduleDef && moduleDef.coefficient != null ? String(moduleDef.coefficient) : '';

    var labelSpan = document.createElement('span');
    labelSpan.className = 'module-label';
    labelSpan.dataset.editable = '1';
    labelSpan.dataset.moduleIndex = String(index);
    labelSpan.textContent = moduleDef && moduleDef.label != null ? String(moduleDef.label) : ('Module ' + (index + 1));
    th.appendChild(labelSpan);

    if (moduleDef && moduleDef.coefficient != null) {
      var coefDiv = document.createElement('div');
      coefDiv.style.color = '#8B0101';
      coefDiv.style.fontSize = '8.5px';
      coefDiv.style.fontWeight = '700';
      coefDiv.style.marginTop = '1px';
      coefDiv.textContent = 'Coef: ' + moduleDef.coefficient;
      th.appendChild(coefDiv);
    }

    return th;
  }

  function getModuleHeaderCells() {
    if (!tableHead) {
      return [];
    }
    return Array.prototype.slice.call(tableHead.querySelectorAll('th[data-module-index]'));
  }

  function collectModuleDefinitionsFromHeader() {
    var cells = getModuleHeaderCells();
    return cells.map(function (cell, idx) {
      var labelNode = cell.querySelector('.module-label');
      var rawLabel = labelNode ? labelNode.textContent.trim() : '';
      var label = rawLabel || ('Module ' + (idx + 1));
      var coefValue = cell.dataset.moduleCoefficient;
      var coefficient = coefValue === '' || coefValue == null ? null : coefValue;
      return { label: label, coefficient: coefficient };
    });
  }

  function toResultModules(moduleDefs) {
    return (Array.isArray(moduleDefs) ? moduleDefs : []).map(function (def) {
      return {
        name: def.label || '',
        coef: def.coefficient != null ? def.coefficient : null,
      };
    });
  }

  function getModuleIndexFromTarget(target) {
    var node = target;
    if (node && node.nodeType === 3) {
      node = node.parentElement;
    }
    if (!node || typeof node.closest !== 'function') {
      return null;
    }

    var moduleHeader = node.closest('th[data-module-index], .module-label[data-module-index]');
    if (moduleHeader && moduleHeader.dataset) {
      var index = Number(moduleHeader.dataset.moduleIndex);
      if (Number.isInteger(index) && index >= 0) {
        return index;
      }
    }

    var bodyCell = node.closest('td[data-field]');
    if (!bodyCell || !bodyCell.dataset) {
      return null;
    }
    var field = String(bodyCell.dataset.field || '');
    var match = field.match(/^module_(\d+)_(s1|s2)$/i);
    if (!match) {
      return null;
    }
    return Number(match[1]);
  }

  function reindexModuleHeaderDatasets() {
    getModuleHeaderCells().forEach(function (cell, index) {
      cell.dataset.moduleIndex = String(index);
      var label = cell.querySelector('.module-label');
      if (label) {
        label.dataset.moduleIndex = String(index);
      }
    });
  }

  function getStudentGroupValue(studentObj) {
    var student = studentObj || {};
    var metadata = student && student.metadata && typeof student.metadata === 'object' ? student.metadata : {};
    var candidates = [
      student.section_group,
      student.sousGroupe,
      metadata.sousGroupe,
      metadata.sous_groupe,
    ];
    for (var i = 0; i < candidates.length; i += 1) {
      var text = String(candidates[i] == null ? '' : candidates[i]).trim();
      if (text) {
        return text;
      }
    }
    return '';
  }

  function reorderArrayOneStep(items, fromIndex, toIndex) {
    var list = Array.isArray(items) ? items.slice() : [];
    if (fromIndex < 0 || fromIndex >= list.length || toIndex < 0 || toIndex >= list.length || fromIndex === toIndex) {
      return list;
    }
    var moved = list.splice(fromIndex, 1)[0];
    list.splice(toIndex, 0, moved);
    return list;
  }

  function moveModuleColumn(fromIndex, toIndex) {
    if (!editMode) {
      return;
    }
    var page = getCurrentPage();
    if (!page || !page.result || String(page.result.type || '') === 'table_de_matieres') {
      return;
    }

    var moduleDefs = collectModuleDefinitionsFromHeader();
    var moduleCount = moduleDefs.length;
    if (moduleCount < 2) {
      return;
    }

    var from = Number(fromIndex);
    var to = Number(toIndex);
    if (!Number.isInteger(from) || !Number.isInteger(to)) {
      return;
    }
    if (from < 0 || from >= moduleCount || to < 0 || to >= moduleCount || from === to) {
      return;
    }

    persistCurrentPageEditsLocally();

    var reorderedDefs = reorderArrayOneStep(collectModuleDefinitionsFromHeader(), from, to);
    page.result.modules = toResultModules(reorderedDefs);

    var rows = Array.prototype.slice.call(tableBody.querySelectorAll('tr[data-student-index]'));
    rows.forEach(function (row) {
      var sem = String(row.dataset.sem || '').toLowerCase();
      if (!sem) {
        return;
      }
      var moduleCells = [];
      for (var i = 0; i < moduleCount; i += 1) {
        moduleCells.push(row.querySelector('td[data-field="module_' + i + '_' + sem + '"]'));
      }
      if (!moduleCells.every(function (cell) { return !!cell; })) {
        return;
      }
      var reorderedCells = reorderArrayOneStep(moduleCells, from, to);
      var anchor = row.querySelector('td[data-field="avg_s1"], td[data-field="avg_s2"]');
      reorderedCells.forEach(function (cell, index) {
        cell.dataset.field = 'module_' + index + '_' + sem;
        row.insertBefore(cell, anchor || null);
      });
    });

    var topRow = tableHead ? tableHead.querySelector('tr') : null;
    var subRow = tableHead ? tableHead.querySelector('tr:nth-child(2)') : null;
    if (topRow && subRow) {
      var topModuleHeaders = Array.prototype.slice.call(topRow.querySelectorAll('th[data-module-index]'));
      var subCells = Array.prototype.slice.call(subRow.querySelectorAll('th'));
      var subModuleHeaders = subCells.slice(5, 5 + moduleCount);
      var reorderedTop = reorderArrayOneStep(topModuleHeaders, from, to);
      var reorderedSub = reorderArrayOneStep(subModuleHeaders, from, to);
      var topAnchor = topRow.children[3 + moduleCount] || null;
      var subAnchor = subRow.children[5 + moduleCount] || null;

      reorderedTop.forEach(function (cell) {
        topRow.insertBefore(cell, topAnchor);
      });
      reorderedSub.forEach(function (cell) {
        subRow.insertBefore(cell, subAnchor);
      });
    }

    reindexModuleHeaderDatasets();
    persistCurrentPageEditsLocally();
    syncTableActionsWidth();
    refreshModuleValidationState();
    requestAutosave('move-module-column', false);
  }

  function onModuleHeaderDragStart(evt) {
    if (!editMode) {
      return;
    }
    var index = getModuleIndexFromTarget(evt.target);
    if (index == null) {
      return;
    }
    moduleDragSourceIndex = index;
    moduleDragTargetIndex = index;
    if (evt.dataTransfer) {
      evt.dataTransfer.effectAllowed = 'move';
      evt.dataTransfer.setData('text/plain', String(index));
    }
  }

  function onModuleHeaderDragOver(evt) {
    if (!editMode || moduleDragSourceIndex == null) {
      return;
    }
    var index = getModuleIndexFromTarget(evt.target);
    if (index == null) {
      return;
    }
    moduleDragTargetIndex = index;
    evt.preventDefault();
    if (evt.dataTransfer) {
      evt.dataTransfer.dropEffect = 'move';
    }
  }

  function onModuleHeaderDrop(evt) {
    if (!editMode) {
      return;
    }
    evt.preventDefault();
    var source = moduleDragSourceIndex;
    var target = moduleDragTargetIndex;
    if (source == null) {
      if (evt.dataTransfer) {
        var raw = evt.dataTransfer.getData('text/plain');
        var parsed = Number(raw);
        if (Number.isInteger(parsed)) {
          source = parsed;
        }
      }
    }
    if (target == null) {
      target = getModuleIndexFromTarget(evt.target);
    }
    if (source == null || target == null || source === target) {
      return;
    }
    moveModuleColumn(source, target);
  }

  function onModuleHeaderDragEnd() {
    moduleDragSourceIndex = null;
    moduleDragTargetIndex = null;
  }

  function updateEditControlsForPage(pageType) {
    var isMatieres = pageType === 'table_de_matieres';
    var isResultats = pageType === 'resultats_annonce';
    var page = getCurrentPage();
    var allowTypeChoice = editMode && isManualEntryCandidate(page) && pageType === 'unknown';
    if (setStudentsPageBtn) {
      setStudentsPageBtn.style.display = allowTypeChoice ? 'inline-flex' : 'none';
    }
    if (setMatieresPageBtn) {
      setMatieresPageBtn.style.display = allowTypeChoice ? 'inline-flex' : 'none';
    }
    if (setResultatsPageBtn) {
      setResultatsPageBtn.style.display = allowTypeChoice ? 'inline-flex' : 'none';
    }
    var allowStudentControls = editMode && !isMatieres && !allowTypeChoice;
    var allowModuleControls = editMode && !isMatieres && !allowTypeChoice && !isResultats;
    var allowMatieresControls = editMode && isMatieres;
    if (addStudentBtn) {
      addStudentBtn.style.display = allowStudentControls ? 'inline-flex' : 'none';
    }
    if (removeStudentBtn) {
      removeStudentBtn.style.display = allowStudentControls ? 'inline-flex' : 'none';
    }
    if (addModuleBtn) {
      addModuleBtn.style.display = allowModuleControls ? 'inline-flex' : 'none';
    }
    if (removeModuleBtn) {
      removeModuleBtn.style.display = allowModuleControls ? 'inline-flex' : 'none';
    }
    if (removeMatiereBtn) {
      removeMatiereBtn.style.display = allowMatieresControls ? 'inline-flex' : 'none';
    }
    if (addMatiereBtn) {
      addMatiereBtn.style.display = allowMatieresControls ? 'inline-flex' : 'none';
    }
    if (tableActions) {
      tableActions.classList.toggle('visible', editMode);
    }
    var draggable = editMode && !isMatieres && !allowTypeChoice && !isResultats;
    getModuleHeaderCells().forEach(function (cell) {
      cell.draggable = draggable;
    });
  }

  function syncTableActionsWidth() {
    if (!tableActions || !dataTable) {
      return;
    }
    var width = dataTable.scrollWidth;
    tableActions.style.minWidth = width ? width + 'px' : '100%';
  }

  function renderTableHeader(moduleDefs) {
    if (!tableHead) {
      return;
    }

    var modules = Array.isArray(moduleDefs) ? moduleDefs : [];
    tableHead.innerHTML = '';

    var topRow = document.createElement('tr');
    appendHeadCell(topRow, 'th-group', 'Student Information', { colSpan: 3, style: { color: '#5F049C' } });
    appendHeadCell(topRow, 'th-group', 'Period', { style: { color: '#07A1A1' } });
    appendHeadCell(topRow, 'th-group', 'S/G', { style: { color: '#0A3A81', minWidth: '50px' } });

    modules.forEach(function (moduleDef, moduleIndex) {
      topRow.appendChild(buildModuleHeaderCell(moduleDef, moduleIndex));
    });

    var avgCell = document.createElement('th');
    avgCell.className = 'th-group';
    avgCell.style.color = '#25436B';
    avgCell.style.minWidth = '64px';
    avgCell.textContent = 'Moy S1/S2';
    topRow.appendChild(avgCell);
    appendHeadCell(topRow, 'th-group', 'Rank', { style: { color: '#901684', minWidth: '38px' } });
    appendHeadCell(topRow, 'th-group', 'Annual Avg', { style: { color: '#25436B', minWidth: '58px' } });
    appendHeadCell(topRow, 'th-group', 'Annual Rank', { style: { color: '#901684', minWidth: '52px' } });
    appendHeadCell(topRow, 'th-group', 'Administrative Decisions', { colSpan: 4, style: { color: '#085454' } });
    tableHead.appendChild(topRow);

    var subRow = document.createElement('tr');
    appendHeadCell(subRow, 'th-sub', 'Last Name', { style: { color: '#0F5E9E' } });
    appendHeadCell(subRow, 'th-sub', 'First Name', { style: { color: '#0A3A81' } });
    appendHeadCell(subRow, 'th-sub', 'Matricule', { style: { color: '#840A94' } });
    appendHeadCell(subRow, 'th-sub', '');
    appendHeadCell(subRow, 'th-sub', '');
    modules.forEach(function () {
      appendHeadCell(subRow, 'th-sub', '');
    });
    appendHeadCell(subRow, 'th-sub', '');
    appendHeadCell(subRow, 'th-sub', '');
    appendHeadCell(subRow, 'th-sub', '');
    appendHeadCell(subRow, 'th-sub', '');
    appendHeadCell(subRow, 'th-sub', 'June Decision', { style: { color: '#02112A' } });
    appendHeadCell(subRow, 'th-sub', 'Stage', { style: { color: '#02112A' } });
    appendHeadCell(subRow, 'th-sub', 'Final Decision', { style: { color: '#02112A' } });
    appendHeadCell(subRow, 'th-sub', 'Diploma', { style: { color: '#02112A' } });
    tableHead.appendChild(subRow);
  }

  function renderTableDeMatieresHeader() {
    if (!tableHead) {
      return;
    }

    tableHead.innerHTML = '';

    var row = document.createElement('tr');
    appendHeadCell(row, 'th-group', 'Abrev', { style: { color: '#0F5E9E', minWidth: '70px' } });
    appendHeadCell(row, 'th-group', 'Matiere', { style: { color: '#085454', minWidth: '220px' } });
    appendHeadCell(row, 'th-group', 'Coef S1', { style: { color: '#8B0101', minWidth: '64px' } });
    appendHeadCell(row, 'th-group', 'Coef S2', { style: { color: '#8B0101', minWidth: '64px' } });
    appendHeadCell(row, 'th-group', 'Moy S1', { style: { color: '#25436B', minWidth: '64px' } });
    appendHeadCell(row, 'th-group', 'Moy S1 (80%)', { style: { color: '#25436B', minWidth: '84px' } });
    appendHeadCell(row, 'th-group', 'Moy S2', { style: { color: '#25436B', minWidth: '64px' } });
    appendHeadCell(row, 'th-group', 'Moy S2 (80%)', { style: { color: '#25436B', minWidth: '84px' } });
    appendHeadCell(row, 'th-group', 'Moy Annuel', { style: { color: '#25436B', minWidth: '84px' } });
    appendHeadCell(row, 'th-group', 'Moy Annuel (80%)', { style: { color: '#25436B', minWidth: '102px' } });
    tableHead.appendChild(row);
  }

  function parseMatieresFromResult(resultObj) {
    var result = resultObj || {};
    return (Array.isArray(result.matieres) ? result.matieres : []).map(function (matiere) {
      var coef = matiere && matiere.coef ? matiere.coef : {};
      var moyenne = matiere && matiere.moyenne ? matiere.moyenne : {};
      return {
        abrev: matiere && matiere.abrev != null ? matiere.abrev : '',
        libelle: matiere && matiere.libelle != null ? matiere.libelle : '',
        coefS1: coef.S1,
        coefS2: coef.S2,
        moyS1: moyenne.S1,
        moyS180: moyenne.S1_80pct,
        moyS2: moyenne.S2,
        moyS280: moyenne.S2_80pct,
        moyAnnuel: moyenne.annuel,
        moyAnnuel80: moyenne.annuel_80pct,
      };
    });
  }

  function renderTableDeMatieresRows(result, pageStatus) {
    var matieres = parseMatieresFromResult(result);

    renderTableDeMatieresHeader();
    tableBody.innerHTML = '';

    if (pageExtractionInfo) {
      pageExtractionInfo.textContent = 'Extraction type: table_de_matieres | Page status: ' + pageStatus + ' | Matieres found: ' + matieres.length;
    }

    if (!matieres.length) {
      var emptyRow = document.createElement('tr');
      var emptyCell = document.createElement('td');
      emptyCell.colSpan = 10;
      emptyCell.textContent = 'No matieres found for this table_de_matieres page. Use Edit Mode to add rows.';
      emptyCell.style.textAlign = 'center';
      emptyCell.style.padding = '16px';
      emptyRow.appendChild(emptyCell);
      tableBody.appendChild(emptyRow);
      return;
    }

    matieres.forEach(function (matiere, index) {
      var row = document.createElement('tr');
      row.dataset.matiereIndex = String(index);
      row.appendChild(createEditableCell(matiere.abrev, 'matiere_abrev', 'cell-matiere-abrev'));
      row.appendChild(createEditableCell(matiere.libelle, 'matiere_libelle', 'cell-matiere-libelle'));
      row.appendChild(createEditableCell(formatAcademicValue(matiere.coefS1, 2), 'matiere_coef_s1'));
      row.appendChild(createEditableCell(formatAcademicValue(matiere.coefS2, 2), 'matiere_coef_s2'));
      row.appendChild(createEditableCell(formatAcademicValue(matiere.moyS1, 2), 'matiere_moy_s1'));
      row.appendChild(createEditableCell(formatAcademicValue(matiere.moyS180, 2), 'matiere_moy_s1_80'));
      row.appendChild(createEditableCell(formatAcademicValue(matiere.moyS2, 2), 'matiere_moy_s2'));
      row.appendChild(createEditableCell(formatAcademicValue(matiere.moyS280, 2), 'matiere_moy_s2_80'));
      row.appendChild(createEditableCell(formatAcademicValue(matiere.moyAnnuel, 2), 'matiere_moy_annuel'));
      row.appendChild(createEditableCell(formatAcademicValue(matiere.moyAnnuel80, 2), 'matiere_moy_annuel_80'));
      tableBody.appendChild(row);
    });
  }

  function addMatiereRow() {
    if (!editMode) {
      return;
    }
    var page = getCurrentPage();
    if (!page) {
      return;
    }
    if (!ensureMatieresPageResult(page)) {
      return;
    }
    var placeholder = tableBody.querySelector('tr:not([data-matiere-index]) td[colspan]');
    if (placeholder && placeholder.parentNode) {
      tableBody.innerHTML = '';
    }
    var index = tableBody.querySelectorAll('tr[data-matiere-index]').length;
    var row = document.createElement('tr');
    row.dataset.matiereIndex = String(index);
    row.appendChild(createEditableCell('', 'matiere_abrev', 'cell-matiere-abrev'));
    row.appendChild(createEditableCell('', 'matiere_libelle', 'cell-matiere-libelle'));
    row.appendChild(createEditableCell('', 'matiere_coef_s1'));
    row.appendChild(createEditableCell('', 'matiere_coef_s2'));
    row.appendChild(createEditableCell('', 'matiere_moy_s1'));
    row.appendChild(createEditableCell('', 'matiere_moy_s1_80'));
    row.appendChild(createEditableCell('', 'matiere_moy_s2'));
    row.appendChild(createEditableCell('', 'matiere_moy_s2_80'));
    row.appendChild(createEditableCell('', 'matiere_moy_annuel'));
    row.appendChild(createEditableCell('', 'matiere_moy_annuel_80'));
    tableBody.appendChild(row);
    applyEditMode(true);
    syncTableActionsWidth();
    refreshModuleValidationState();
    requestAutosave('add-matiere', false);
  }

  function removeMatiereRow() {
    if (!editMode) {
      return;
    }
    var page = getCurrentPage();
    if (!page || !page.result || String(page.result.type || '') !== 'table_de_matieres') {
      return;
    }

    var rows = Array.prototype.slice.call(tableBody.querySelectorAll('tr[data-matiere-index]'));
    if (!rows.length) {
      return;
    }

    var row = rows[rows.length - 1];
    if (row && row.parentNode === tableBody) {
      tableBody.removeChild(row);
    }

    applyEditMode(true);
    syncTableActionsWidth();
    refreshModuleValidationState();
    requestAutosave('remove-matiere', false);
  }

  function appendEmptyStudentRows(studentIndex, moduleCount) {
    var rowS1 = document.createElement('tr');
    rowS1.dataset.studentIndex = String(studentIndex);
    rowS1.dataset.sem = 'S1';

    var nomCell = createEditableCell('', 'nom');
    nomCell.rowSpan = 2;
    nomCell.style.verticalAlign = 'middle';

    var prenomCell = createEditableCell('', 'prenom');
    prenomCell.rowSpan = 2;
    prenomCell.style.verticalAlign = 'middle';

    var matriculeCell = createEditableCell('', 'matricule');
    matriculeCell.rowSpan = 2;
    matriculeCell.style.verticalAlign = 'middle';

    rowS1.appendChild(nomCell);
    rowS1.appendChild(prenomCell);
    rowS1.appendChild(matriculeCell);
    rowS1.appendChild(createEditableCell('S1', 'period', 'cell-sem'));
    var sectionGroupCell = createEditableCell('', 'section_group');
    sectionGroupCell.rowSpan = 2;
    sectionGroupCell.style.verticalAlign = 'middle';
    rowS1.appendChild(sectionGroupCell);

    for (var moduleIndex = 0; moduleIndex < moduleCount; moduleIndex += 1) {
      rowS1.appendChild(createEditableCell('', 'module_' + moduleIndex + '_s1'));
    }

    var avgS1Cell = createEditableCell('', 'avg_s1', 'cell-avg');
    var rankS1Cell = createEditableCell('', 'rank_s1', 'cell-rank');
    var annualAvgCell = createEditableCell('', 'annual_avg', 'cell-annual-avg');
    annualAvgCell.rowSpan = 2;
    var annualRankCell = createEditableCell('', 'annual_rank', 'cell-annual-rank');
    annualRankCell.rowSpan = 2;
    var juneDecisionCell = createEditableCell('', 'decision_june');
    juneDecisionCell.rowSpan = 2;
    var stageCell = createEditableCell('', 'stage');
    stageCell.rowSpan = 2;
    var finalDecisionCell = createEditableCell('', 'decision_finale');
    finalDecisionCell.rowSpan = 2;
    var diplomaCell = createEditableCell('', 'diploma');
    diplomaCell.rowSpan = 2;

    rowS1.appendChild(avgS1Cell);
    rowS1.appendChild(rankS1Cell);
    rowS1.appendChild(annualAvgCell);
    rowS1.appendChild(annualRankCell);
    rowS1.appendChild(juneDecisionCell);
    rowS1.appendChild(stageCell);
    rowS1.appendChild(finalDecisionCell);
    rowS1.appendChild(diplomaCell);

    var rowS2 = document.createElement('tr');
    rowS2.dataset.studentIndex = String(studentIndex);
    rowS2.dataset.sem = 'S2';
    rowS2.appendChild(createEditableCell('S2', 'period', 'cell-sem'));

    for (var moduleIndexS2 = 0; moduleIndexS2 < moduleCount; moduleIndexS2 += 1) {
      rowS2.appendChild(createEditableCell('', 'module_' + moduleIndexS2 + '_s2'));
    }

    var avgS2Cell = createEditableCell('', 'avg_s2', 'cell-avg');
    var rankS2Cell = createEditableCell('', 'rank_s2', 'cell-rank');
    rowS2.appendChild(avgS2Cell);
    rowS2.appendChild(rankS2Cell);

    tableBody.appendChild(rowS1);
    tableBody.appendChild(rowS2);
  }

  function addStudentRows() {
    if (!editMode) {
      return;
    }
    var page = getCurrentPage();
    if (!page) {
      return;
    }
    var pageType = String((page.result && page.result.type) || '').toLowerCase();
    if (pageType !== 'resultats_annonce') {
      if (!ensureStudentPageResult(page)) {
        return;
      }
    }

    var placeholder = tableBody.querySelector('tr:not([data-student-index]) td[colspan]');
    if (placeholder && placeholder.parentNode) {
      tableBody.innerHTML = '';
    }

    var studentRows = Array.prototype.slice.call(tableBody.querySelectorAll('tr[data-student-index]'));
    var maxStudentIndex = -1;
    studentRows.forEach(function (row) {
      var parsed = Number(row.dataset.studentIndex);
      if (Number.isFinite(parsed) && parsed > maxStudentIndex) {
        maxStudentIndex = parsed;
      }
    });

    var nextStudentIndex = maxStudentIndex + 1;
    var moduleCount = collectModuleDefinitionsFromHeader().length;
    appendEmptyStudentRows(nextStudentIndex, moduleCount);

    applyEditMode(true);
    syncTableActionsWidth();
    refreshModuleValidationState();
    requestAutosave('add-student', false);
  }

  function removeStudentRows() {
    if (!editMode) {
      return;
    }
    var page = getCurrentPage();
    if (!page || !page.result || String(page.result.type || '') === 'table_de_matieres') {
      return;
    }

    var studentRows = Array.prototype.slice.call(tableBody.querySelectorAll('tr[data-student-index]'));
    if (!studentRows.length) {
      return;
    }

    var maxStudentIndex = null;
    studentRows.forEach(function (row) {
      var parsed = Number(row.dataset.studentIndex);
      if (!Number.isFinite(parsed)) {
        return;
      }
      if (maxStudentIndex == null || parsed > maxStudentIndex) {
        maxStudentIndex = parsed;
      }
    });

    if (maxStudentIndex == null) {
      return;
    }

    tableBody.querySelectorAll('tr[data-student-index="' + maxStudentIndex + '"]').forEach(function (row) {
      if (row.parentNode === tableBody) {
        tableBody.removeChild(row);
      }
    });

    applyEditMode(true);
    syncTableActionsWidth();
    refreshModuleValidationState();
    requestAutosave('remove-student', false);
  }

  function addModuleColumn() {
    if (!editMode) {
      return;
    }
    var page = getCurrentPage();
    if (!page) {
      return;
    }
    var pageType = String((page.result && page.result.type) || '').toLowerCase();
    if (pageType === 'resultats_annonce') {
      return;
    }
    if (!ensureStudentPageResult(page)) {
      return;
    }

    var moduleDefs = collectModuleDefinitionsFromHeader();
    var newIndex = moduleDefs.length;
    var newDef = { label: 'Module ' + (newIndex + 1), coefficient: null };
    moduleDefs.push(newDef);

    page.result.modules = toResultModules(moduleDefs);

    var topRow = tableHead.querySelector('tr');
    var subRow = tableHead.querySelector('tr:nth-child(2)');
    if (!topRow || !subRow) {
      renderSelectedPage();
      return;
    }

    var insertIndexTop = 3 + newIndex;
    var moduleTh = buildModuleHeaderCell(newDef, newIndex);
    topRow.insertBefore(moduleTh, topRow.children[insertIndexTop] || null);

    var subTh = document.createElement('th');
    subTh.className = 'th-sub';
    var insertIndexSub = 5 + newIndex;
    subRow.insertBefore(subTh, subRow.children[insertIndexSub] || null);

    tableBody.querySelectorAll('tr[data-student-index]').forEach(function (row) {
      var sem = String(row.dataset.sem || '').toLowerCase();
      if (!sem) {
        return;
      }
      var field = 'module_' + newIndex + '_' + sem;
      var cell = createEditableCell('', field);
      var anchor = row.querySelector('td[data-field="avg_s1"], td[data-field="avg_s2"]');
      row.insertBefore(cell, anchor || null);
    });

    applyEditMode(true);
    syncTableActionsWidth();
    refreshModuleValidationState();
    requestAutosave('add-module', false);
  }

  function removeModuleColumn() {
    if (!editMode) {
      return;
    }
    var page = getCurrentPage();
    if (!page || !page.result || String(page.result.type || '') === 'table_de_matieres') {
      return;
    }
    if (String(page.result.type || '').toLowerCase() === 'resultats_annonce') {
      return;
    }

    var moduleDefs = collectModuleDefinitionsFromHeader();
    if (!moduleDefs.length) {
      return;
    }

    var removeIndex = moduleDefs.length - 1;
    moduleDefs.pop();
    page.result.modules = toResultModules(moduleDefs);

    var topRow = tableHead.querySelector('tr');
    var subRow = tableHead.querySelector('tr:nth-child(2)');
    if (!topRow || !subRow) {
      renderSelectedPage();
      return;
    }

    if (topRow.children.length > 3 + removeIndex) {
      topRow.removeChild(topRow.children[3 + removeIndex]);
    }
    if (subRow.children.length > 5 + removeIndex) {
      subRow.removeChild(subRow.children[5 + removeIndex]);
    }

    tableBody.querySelectorAll('tr[data-student-index]').forEach(function (row) {
      var sem = String(row.dataset.sem || '').toLowerCase();
      if (!sem) {
        return;
      }
      var field = 'module_' + removeIndex + '_' + sem;
      var cell = row.querySelector('td[data-field="' + field + '"]');
      if (cell && cell.parentNode === row) {
        row.removeChild(cell);
      }
    });

    applyEditMode(true);
    syncTableActionsWidth();
    refreshModuleValidationState();
    requestAutosave('remove-module', false);
  }

  function getTableColumnCount(moduleCount) {
    return 13 + Number(moduleCount || 0);
  }

  function formatModuleList(rawModules, expectedLength) {
    var modules = Array.isArray(rawModules) ? rawModules.slice() : [];
    var expected = Number(expectedLength || 0);
    while (modules.length < expected) {
      modules.push({});
    }

    return modules.map(function (module) {
      return {
        code: module.code || module.name || '',
        s1: module.noteS1 != null ? module.noteS1 : module.note_s1,
        s2: module.noteS2 != null ? module.noteS2 : module.note_s2,
        s1ExplicitEmpty: module.noteS1ExplicitEmpty === true || module.note_s1_explicit_empty === true,
        s2ExplicitEmpty: module.noteS2ExplicitEmpty === true || module.note_s2_explicit_empty === true,
        s1Text: module.noteS1Text || module.note_s1_text || '',
        s2Text: module.noteS2Text || module.note_s2_text || '',
        s1Source: module.noteS1Source || module.note_s1_source || null,
        s2Source: module.noteS2Source || module.note_s2_source || null,
      };
    });
  }

  function formatAcademicValue(value, decimals) {
    var num = toFiniteNumberOrNull(value);
    if (num == null) {
      return '';
    }
    if (typeof decimals === 'number') {
      return num.toFixed(decimals);
    }
    return String(num);
  }

  function formatOptionalAcademicValue(value, explicitEmpty, decimals) {
    var text = String(value == null ? '' : value).trim();
    if (explicitEmpty === true && !text) {
      return '/';
    }
    return formatAcademicValue(value, decimals);
  }

  function formatOptionalRawValue(value, explicitEmpty) {
    var text = String(value == null ? '' : value).trim();
    if (explicitEmpty === true && !text) {
      return '/';
    }
    return value == null ? '' : String(value);
  }

  function computeAverageFromModules(modules, semKey) {
    var values = (Array.isArray(modules) ? modules : [])
      .map(function (module) { return toFiniteNumberOrNull(module[semKey]); })
      .filter(function (num) { return num != null; });
    if (!values.length) {
      return null;
    }
    var total = values.reduce(function (acc, value) { return acc + value; }, 0);
    return total / values.length;
  }

  function getStudentAcademicData(student, modules) {
    var avgS1 = toFiniteNumberOrNull(student.avg_s1);
    var avgS2 = toFiniteNumberOrNull(student.avg_s2);
    var annualAvg = toFiniteNumberOrNull(student.annual_avg);
    var rankS1 = toFiniteNumberOrNull(student.rank_s1);
    var rankS2 = toFiniteNumberOrNull(student.rank_s2);
    var annualRank = toFiniteNumberOrNull(student.annual_rank);
    var avgS1Source = String(student.avg_s1_source || '').toLowerCase();
    var avgS2Source = String(student.avg_s2_source || '').toLowerCase();
    var annualAvgSource = String(student.annual_avg_source || '').toLowerCase();
    var rankS1Source = String(student.rank_s1_source || '').toLowerCase();
    var rankS2Source = String(student.rank_s2_source || '').toLowerCase();
    var annualRankSource = String(student.annual_rank_source || '').toLowerCase();
    var avgS1ExplicitEmpty = student.avg_s1_explicit_empty === true || student.avgS1ExplicitEmpty === true;
    var avgS2ExplicitEmpty = student.avg_s2_explicit_empty === true || student.avgS2ExplicitEmpty === true;
    var annualAvgExplicitEmpty = student.annual_avg_explicit_empty === true || student.annualAvgExplicitEmpty === true;
    var rankS1ExplicitEmpty = student.rank_s1_explicit_empty === true || student.rankS1ExplicitEmpty === true;
    var rankS2ExplicitEmpty = student.rank_s2_explicit_empty === true || student.rankS2ExplicitEmpty === true;
    var annualRankExplicitEmpty = student.annual_rank_explicit_empty === true || student.annualRankExplicitEmpty === true;

    return {
      avgS1: avgS1,
      avgS2: avgS2,
      annualAvg: annualAvg,
      rankS1: rankS1,
      rankS2: rankS2,
      annualRank: annualRank,
      avgS1Source: avgS1Source || 'missing',
      avgS2Source: avgS2Source || 'missing',
      annualAvgSource: annualAvgSource || 'missing',
      rankS1Source: rankS1Source || 'missing',
      rankS2Source: rankS2Source || 'missing',
      annualRankSource: annualRankSource || 'missing',
      avgS1ExplicitEmpty: avgS1ExplicitEmpty,
      avgS2ExplicitEmpty: avgS2ExplicitEmpty,
      annualAvgExplicitEmpty: annualAvgExplicitEmpty,
      rankS1ExplicitEmpty: rankS1ExplicitEmpty,
      rankS2ExplicitEmpty: rankS2ExplicitEmpty,
      annualRankExplicitEmpty: annualRankExplicitEmpty,
      decisionJune: pickFirstNonEmpty([student.decision_june, student.decision]) || '',
      stage: student.stage || '',
      finalDecision: pickFirstNonEmpty([student.final_decision, student.decision]) || '',
      diploma: student.diploma || '',
    };
  }

  function renderMetadata() {
    var record = getSelectedRecord();
    var sharedMeta = getRecordSharedMeta(record);

    setMetaElementText(metaYear, sharedMeta.year);
    setMetaElementText(metaLevel, sharedMeta.level);
    setMetaElementText(metaSpec, sharedMeta.spec);
    setMetaElementText(metaTitle, sharedMeta.title);
  }

  function createEditableCell(value, field, extraClass) {
    var td = document.createElement('td');
    if (extraClass) {
      td.className = extraClass;
    }
    td.dataset.field = field;
    td.dataset.editable = '1';
    td.textContent = value == null ? '' : String(value);
    return td;
  }

  function getStudentCells(row) {
    return {
      nom: row.querySelector('td[data-field="nom"]'),
      prenom: row.querySelector('td[data-field="prenom"]'),
      matricule: row.querySelector('td[data-field="matricule"]'),
    };
  }

  function setStudentCellsMismatch(cells, message) {
    [cells.nom, cells.prenom].forEach(function (cell) {
      if (!cell) return;
      cell.style.background = '#FFF3CD';
      cell.style.borderColor = '#F59E0B';
      cell.style.cursor = 'pointer';
      cell.title = message || 'Introuvable dans la BDD';
      cell.dataset.mismatch = '1';
    });
  }

  function clearStudentCellsMismatch(cells) {
    [cells.nom, cells.prenom].forEach(function (cell) {
      if (!cell) return;
      cell.style.background = '';
      cell.style.borderColor = '';
      cell.style.cursor = '';
      cell.title = '';
      delete cell.dataset.mismatch;
      cell.onclick = null;
    });
  }

  function isStudentNameField(field) {
    return field === 'nom' || field === 'prenom';
  }

  function getStudentPrimaryRow(row) {
    if (!row || !tableBody) {
      return row;
    }
    if (String(row.dataset.sem || '').toUpperCase() === 'S1') {
      return row;
    }
    var studentIndex = String(row.dataset.studentIndex || '').trim();
    if (!studentIndex) {
      return row;
    }
    return tableBody.querySelector('tr[data-student-index="' + studentIndex + '"][data-sem="S1"]') || row;
  }

  function closeSuggestionDropdownForRow(row) {
    if (!row || !activeSuggestionDropdown) {
      return;
    }
    var activeIndex = String(activeSuggestionDropdown.dataset.studentIndex || '');
    var rowIndex = String(row.dataset.studentIndex || '');
    if (activeIndex && rowIndex && activeIndex === rowIndex) {
      closeActiveSuggestionDropdown();
    }
  }

  function refreshNameValidationSummaryFromCells() {
    var box = ensureNameValidationBox();
    if (!box || !tableBody) {
      return;
    }

    var invalidRows = tableBody.querySelectorAll(
      'tr[data-student-index][data-sem="S1"] td[data-field="nom"][data-mismatch="1"]'
    ).length;

    if (invalidRows > 0) {
      box.style.display = 'block';
      box.textContent = invalidRows + ' etudiant(s) introuvable(s) dans la BDD. Cliquez sur les cellules Nom/Prenom en jaune pour choisir une suggestion.';
      return;
    }

    box.style.display = 'none';
  }

  function resetLiveStudentSuggestionState() {
    Object.keys(liveSuggestionTimersByRowKey).forEach(function (rowKey) {
      if (liveSuggestionTimersByRowKey[rowKey]) {
        clearTimeout(liveSuggestionTimersByRowKey[rowKey]);
      }
    });
    liveSuggestionTimersByRowKey = {};
    liveSuggestionRunIdByRowKey = {};
  }

  function buildStudentSuggestionRowKey(row) {
    if (!row) {
      return '';
    }
    var page = getCurrentPage();
    var pageNumber = page ? String(Number(page.page_number || currentPageIndex || 0)) : String(currentPageIndex || 0);
    var studentIndex = String(row.dataset.studentIndex || '');
    return pageNumber + '::' + studentIndex;
  }

  function handleStudentSuggestionCellClick(evt) {
    evt.stopPropagation();
    var cell = evt.currentTarget;
    if (!cell) {
      return;
    }
    var row = cell.parentElement;
    if (!row) {
      return;
    }
    var rowKey = String(cell.dataset.suggestionRowKey || buildStudentSuggestionRowKey(row));
    var currentSuggestions = studentSuggestionsByRowKey[rowKey] || [];
    openStudentSuggestionDropdown(cell, row, currentSuggestions);
  }

  function openStudentSuggestionDropdown(anchorCell, row, suggestions, forceOpen) {
    if (!anchorCell) {
      return;
    }

    var isSameRowOpen = activeSuggestionDropdown && activeSuggestionDropdown.dataset.studentIndex === row.dataset.studentIndex;
    if (isSameRowOpen && !forceOpen) {
      closeActiveSuggestionDropdown();
      return;
    }

    closeActiveSuggestionDropdown();
    anchorCell.style.position = 'relative';

    var dropdown = document.createElement('div');
    dropdown.className = 'suggestion-dropdown open';
    dropdown.style.display = 'block';
    dropdown.dataset.studentIndex = row.dataset.studentIndex || '';
    dropdown.addEventListener('click', function (evt) {
      evt.stopPropagation();
    });

    var header = document.createElement('div');
    header.className = 'suggestion-header';
    header.textContent = 'Correspondances similaires (BDD)';
    dropdown.appendChild(header);

    if (!suggestions.length) {
      var none = document.createElement('div');
      none.className = 'suggestion-none';
      none.textContent = 'Aucune correspondance trouvee';
      dropdown.appendChild(none);
    } else {
      suggestions.forEach(function (candidate) {
        var item = document.createElement('div');
        item.className = 'suggestion-item';

        var left = document.createElement('span');
        left.textContent = String(candidate.full_name || ((candidate.nom || '') + ' ' + (candidate.prenom || '')).trim());
        var right = document.createElement('span');
        right.className = 'suggestion-score';
        right.textContent = String(candidate.score || 0);
        item.appendChild(left);
        item.appendChild(right);

        item.addEventListener('click', async function () {
          var cells = getStudentCells(row);
          if (cells.nom) cells.nom.textContent = candidate.nom || '';
          if (cells.prenom) cells.prenom.textContent = candidate.prenom || '';
          if (cells.matricule && !cells.matricule.textContent.trim() && candidate.matricule) {
            cells.matricule.textContent = candidate.matricule;
          }
          clearStudentCellsMismatch(cells);
          closeActiveSuggestionDropdown();

          try {
            var selectedStudentId = String(candidate.student_id || '').trim();
            await api.confirmStudentSuggestion({
              selected_student_id: selectedStudentId || null,
              searched_nom: cells.nom ? cells.nom.dataset.originalNom || cells.nom.textContent.trim() : '',
              searched_prenom: cells.prenom ? cells.prenom.dataset.originalPrenom || cells.prenom.textContent.trim() : '',
              searched_matricule: cells.matricule ? cells.matricule.textContent.trim() || null : null,
              result_count: suggestions.length,
            });
          } catch (_err) {
            // non-blocking
          }
        });

        dropdown.appendChild(item);
      });
    }

    var keepBtn = document.createElement('div');
    keepBtn.className = 'suggestion-keep';
    keepBtn.textContent = 'Conserver la valeur OCR';
    keepBtn.addEventListener('click', function () {
      closeActiveSuggestionDropdown();
    });
    dropdown.appendChild(keepBtn);

    anchorCell.appendChild(dropdown);
    activeSuggestionDropdown = dropdown;
  }

  async function runLiveStudentNameValidationForRow(row, anchorCell) {
    var targetRow = getStudentPrimaryRow(row);
    if (!targetRow) {
      return;
    }

    var rowKey = buildStudentSuggestionRowKey(targetRow);
    if (!rowKey) {
      return;
    }

    var cells = getStudentCells(targetRow);
    if (!cells.nom || !cells.prenom) {
      return;
    }

    var nom = cells.nom.textContent.trim();
    var prenom = cells.prenom.textContent.trim();
    var matricule = cells.matricule ? cells.matricule.textContent.trim() : '';

    cells.nom.dataset.originalNom = nom;
    cells.prenom.dataset.originalPrenom = prenom;

    if (!nom && !prenom) {
      clearStudentCellsMismatch(cells);
      delete studentSuggestionsByRowKey[rowKey];
      [cells.nom, cells.prenom].forEach(function (cell) {
        if (!cell) return;
        delete cell.dataset.suggestionRowKey;
      });
      closeSuggestionDropdownForRow(targetRow);
      refreshNameValidationSummaryFromCells();
      return;
    }

    var currentRunId = Number(liveSuggestionRunIdByRowKey[rowKey] || 0) + 1;
    liveSuggestionRunIdByRowKey[rowKey] = currentRunId;

    try {
      var response = await api.suggestStudents({
        nom: nom,
        prenom: prenom,
        matricule: matricule || null,
        limit: 5,
      });

      if (Number(liveSuggestionRunIdByRowKey[rowKey] || 0) !== currentRunId) {
        return;
      }

      var suggestions = Array.isArray(response.suggestions) ? response.suggestions : [];
      var exact = suggestions.some(function (candidate) {
        return normalizeText(candidate.nom) === normalizeText(nom) &&
          normalizeText(candidate.prenom) === normalizeText(prenom);
      });

      if (exact) {
        clearStudentCellsMismatch(cells);
        delete studentSuggestionsByRowKey[rowKey];
        [cells.nom, cells.prenom].forEach(function (cell) {
          if (!cell) return;
          delete cell.dataset.suggestionRowKey;
        });
        closeSuggestionDropdownForRow(targetRow);
        refreshNameValidationSummaryFromCells();
        return;
      }

      setStudentCellsMismatch(cells, 'Nom/prenom introuvable en base. Cliquez pour voir des suggestions.');
      [cells.nom, cells.prenom].forEach(function (cell) {
        if (!cell) return;
        cell.dataset.mismatch = '1';
      });
      studentSuggestionsByRowKey[rowKey] = suggestions.slice();
      [cells.nom, cells.prenom].forEach(function (cell) {
        if (!cell) return;
        cell.dataset.suggestionRowKey = rowKey;
        cell.onclick = handleStudentSuggestionCellClick;
      });

      if (anchorCell && (anchorCell === cells.nom || anchorCell === cells.prenom)) {
        openStudentSuggestionDropdown(anchorCell, targetRow, suggestions, true);
      }

      refreshNameValidationSummaryFromCells();
    } catch (_err) {
      if (Number(liveSuggestionRunIdByRowKey[rowKey] || 0) !== currentRunId) {
        return;
      }

      setStudentCellsMismatch(cells, 'Verification BDD indisponible pour cette ligne.');
      [cells.nom, cells.prenom].forEach(function (cell) {
        if (!cell) return;
        cell.dataset.mismatch = '1';
        cell.onclick = function (evt) {
          evt.stopPropagation();
          alert('Suggestions indisponibles: endpoint /students/suggestions non joignable pour le moment. Verifiez que le backend est demarre et a jour.');
        };
      });
      refreshNameValidationSummaryFromCells();
    }
  }

  function requestLiveStudentNameValidation(cell, immediate) {
    if (!cell || !tableBody) {
      return;
    }
    if (getPageType(getCurrentPage()) === 'table_de_matieres') {
      return;
    }

    var field = String(cell.dataset && cell.dataset.field || '');
    if (!isStudentNameField(field)) {
      return;
    }

    var row = cell.closest('tr[data-student-index]');
    var targetRow = getStudentPrimaryRow(row);
    var rowKey = buildStudentSuggestionRowKey(targetRow);
    if (!rowKey) {
      return;
    }

    if (liveSuggestionTimersByRowKey[rowKey]) {
      clearTimeout(liveSuggestionTimersByRowKey[rowKey]);
      delete liveSuggestionTimersByRowKey[rowKey];
    }

    if (immediate) {
      runLiveStudentNameValidationForRow(targetRow, cell);
      return;
    }

    liveSuggestionTimersByRowKey[rowKey] = setTimeout(function () {
      delete liveSuggestionTimersByRowKey[rowKey];
      runLiveStudentNameValidationForRow(targetRow, cell);
    }, liveSuggestionDebounceMs);
  }

  async function validateStudentNameRows() {
    var page = getCurrentPage();
    var pageType = getPageType(page);
    if (pageType === 'table_de_matieres') {
      var matieresBox = ensureNameValidationBox();
      if (matieresBox) {
        matieresBox.style.display = 'none';
      }
      return { invalidRows: 0, totalRows: 0 };
    }

    var rows = Array.prototype.slice.call(tableBody.querySelectorAll('tr[data-student-index][data-sem="S1"]'));
    if (!rows.length) {
      var noRowsBox = ensureNameValidationBox();
      if (noRowsBox) {
        noRowsBox.style.display = 'none';
      }
      return { invalidRows: 0, totalRows: 0 };
    }

    var runId = ++latestValidationRunId;
    var invalidRows = 0;
    studentSuggestionsByRowKey = {};

    for (var i = 0; i < rows.length; i += 1) {
      var row = rows[i];
      var cells = getStudentCells(row);
      if (!cells.nom || !cells.prenom) {
        continue;
      }

      var nom = cells.nom.textContent.trim();
      var prenom = cells.prenom.textContent.trim();
      var matricule = cells.matricule ? cells.matricule.textContent.trim() : '';
      cells.nom.dataset.originalNom = nom;
      cells.prenom.dataset.originalPrenom = prenom;

      try {
        var response = await api.suggestStudents({
          nom: nom,
          prenom: prenom,
          matricule: matricule || null,
          limit: 5,
        });

        if (runId !== latestValidationRunId) {
          return { invalidRows: 0, totalRows: rows.length };
        }

        var suggestions = Array.isArray(response.suggestions) ? response.suggestions : [];
        var exact = suggestions.some(function (candidate) {
          return normalizeText(candidate.nom) === normalizeText(nom) &&
            normalizeText(candidate.prenom) === normalizeText(prenom);
        });

        if (exact) {
          clearStudentCellsMismatch(cells);
          continue;
        }

        invalidRows += 1;
        setStudentCellsMismatch(cells, 'Nom/prenom introuvable en base. Cliquez pour voir des suggestions.');
        [cells.nom, cells.prenom].forEach(function (cell) {
          if (!cell) return;
          cell.dataset.mismatch = '1';
        });
        var rowKey = buildStudentSuggestionRowKey(row);
        studentSuggestionsByRowKey[rowKey] = suggestions.slice();
        [cells.nom, cells.prenom].forEach(function (cell) {
          if (!cell) return;
          cell.dataset.suggestionRowKey = rowKey;
          cell.onclick = handleStudentSuggestionCellClick;
        });
      } catch (_err) {
        invalidRows += 1;
        setStudentCellsMismatch(cells, 'Verification BDD indisponible pour cette ligne.');
        [cells.nom, cells.prenom].forEach(function (cell) {
          if (!cell) return;
          cell.dataset.mismatch = '1';
        });
        [cells.nom, cells.prenom].forEach(function (cell) {
          if (!cell) return;
          cell.onclick = function (evt) {
            evt.stopPropagation();
            alert('Suggestions indisponibles: endpoint /students/suggestions non joignable pour le moment. Verifiez que le backend est demarre et a jour.');
          };
        });
      }
    }

    var box = ensureNameValidationBox();
    if (box) {
      if (invalidRows > 0) {
        box.style.display = 'block';
        box.textContent = invalidRows + ' etudiant(s) introuvable(s) dans la BDD. Cliquez sur les cellules Nom/Prenom en jaune pour choisir une suggestion.';
      } else {
        box.style.display = 'none';
      }
    }

    return { invalidRows: invalidRows, totalRows: rows.length };
  }

  function renderStudentsTable() {
    var page = getCurrentPage();
    var result = page && page.result ? page.result : {};
    var pageType = String(result.type || 'unknown');
    var pageStatus = page && page.status ? String(page.status) : 'unknown';

    currentPageType = pageType;
    updateEditControlsForPage(pageType);

    if (pageType === 'table_de_matieres') {
      renderTableDeMatieresRows(result, pageStatus);
      applyModuleValidationHighlightsForCurrentPage(page);
      closeActiveSuggestionDropdown();
      var tableMatieresBox = ensureNameValidationBox();
      if (tableMatieresBox) {
        tableMatieresBox.style.display = 'none';
      }
      return;
    }

    var students = parseStudentsFromResult(result);
    var moduleDefs = getPageModuleDefinitions(result, students);
    var moduleCount = moduleDefs.length;
    var genericModuleCount = moduleDefs.filter(function (def) {
      return /^Module\s+\d+$/i.test(String(def.label || '').trim());
    }).length;
    var totalColumns = getTableColumnCount(moduleCount);

    renderTableHeader(moduleDefs);
    tableBody.innerHTML = '';

    if (pageExtractionInfo) {
      pageExtractionInfo.textContent = 'Extraction type: ' + pageType + ' | Page status: ' + pageStatus + ' | Students found: ' + students.length +
        ' | Modules extracted: ' + moduleCount + (genericModuleCount ? (' (naming to review: ' + genericModuleCount + ')') : '');
    }

    if (!students.length) {
      var emptyRow = document.createElement('tr');
      var emptyCell = document.createElement('td');
      emptyCell.colSpan = totalColumns;
      if (pageType === 'table_de_matieres') {
        emptyCell.textContent = 'This page is a subject summary (table_de_matieres), not student rows.';
      } else if (pageType === 'cover') {
        emptyCell.textContent = 'This page is a cover page. No student rows to validate.';
      } else if (pageType === 'unknown') {
        if (String(pageStatus || '').toLowerCase() === 'missing') {
          emptyCell.textContent = 'This page was not processed. Use Edit Mode and set the page type to enter data manually.';
        } else {
          emptyCell.textContent = 'Extractor returned unknown page type for this page.';
        }
      } else {
        emptyCell.textContent = 'No student rows found for this page.';
      }
      emptyCell.style.textAlign = 'center';
      emptyCell.style.padding = '16px';
      emptyRow.appendChild(emptyCell);
      tableBody.appendChild(emptyRow);
      applyModuleValidationHighlightsForCurrentPage(page);
      return;
    }

    students.forEach(function (student, studentIndex) {
      var modules = formatModuleList(student.modules, moduleCount);
      var academic = getStudentAcademicData(student, modules);

      var rowS1 = document.createElement('tr');
      rowS1.dataset.studentIndex = String(studentIndex);
      rowS1.dataset.sem = 'S1';

      var nomCell = createEditableCell(student.nom || '', 'nom');
      nomCell.rowSpan = 2;
      nomCell.style.verticalAlign = 'middle';

      var prenomCell = createEditableCell(student.prenom || '', 'prenom');
      prenomCell.rowSpan = 2;
      prenomCell.style.verticalAlign = 'middle';

      var matriculeCell = createEditableCell(student.matricule || '', 'matricule');
      matriculeCell.rowSpan = 2;
      matriculeCell.style.verticalAlign = 'middle';

      rowS1.appendChild(nomCell);
      rowS1.appendChild(prenomCell);
      rowS1.appendChild(matriculeCell);
      rowS1.appendChild(createEditableCell('S1', 'period', 'cell-sem'));
      var sectionGroupCell = createEditableCell(getStudentGroupValue(student), 'section_group');
      sectionGroupCell.rowSpan = 2;
      sectionGroupCell.style.verticalAlign = 'middle';
      rowS1.appendChild(sectionGroupCell);

      modules.forEach(function (module, moduleIndex) {
        var moduleS1Cell = createEditableCell(formatOptionalRawValue(module.s1, module.s1ExplicitEmpty), 'module_' + moduleIndex + '_s1');
        moduleS1Cell.dataset.valueSource = module.s1Source || 'missing';
        rowS1.appendChild(moduleS1Cell);
      });

      var avgS1Cell = createEditableCell(formatOptionalAcademicValue(academic.avgS1, academic.avgS1ExplicitEmpty, 2), 'avg_s1', 'cell-avg');
      avgS1Cell.dataset.valueSource = academic.avgS1Source || 'missing';
      rowS1.appendChild(avgS1Cell);
      var rankS1Cell = createEditableCell(formatOptionalAcademicValue(academic.rankS1, academic.rankS1ExplicitEmpty), 'rank_s1', 'cell-rank');
      rankS1Cell.dataset.valueSource = academic.rankS1Source || 'missing';
      rowS1.appendChild(rankS1Cell);

      var annualAvg = createEditableCell(formatOptionalAcademicValue(academic.annualAvg, academic.annualAvgExplicitEmpty, 2), 'annual_avg', 'cell-annual-avg');
      annualAvg.dataset.valueSource = academic.annualAvgSource || 'missing';
      annualAvg.rowSpan = 2;
      var annualRank = createEditableCell(formatOptionalAcademicValue(academic.annualRank, academic.annualRankExplicitEmpty), 'annual_rank', 'cell-annual-rank');
      annualRank.dataset.valueSource = academic.annualRankSource || 'missing';
      annualRank.rowSpan = 2;
      var juneDecision = createEditableCell(academic.decisionJune, 'decision_june');
      juneDecision.rowSpan = 2;
      var stage = createEditableCell(academic.stage, 'stage');
      stage.rowSpan = 2;
      var finalDecision = createEditableCell(academic.finalDecision, 'decision_finale');
      finalDecision.rowSpan = 2;
      var diploma = createEditableCell(academic.diploma, 'diploma');
      diploma.rowSpan = 2;

      rowS1.appendChild(annualAvg);
      rowS1.appendChild(annualRank);
      rowS1.appendChild(juneDecision);
      rowS1.appendChild(stage);
      rowS1.appendChild(finalDecision);
      rowS1.appendChild(diploma);

      var rowS2 = document.createElement('tr');
      rowS2.dataset.studentIndex = String(studentIndex);
      rowS2.dataset.sem = 'S2';
      rowS2.appendChild(createEditableCell('S2', 'period', 'cell-sem'));
      modules.forEach(function (module, moduleIndex) {
        var moduleS2Cell = createEditableCell(formatOptionalRawValue(module.s2, module.s2ExplicitEmpty), 'module_' + moduleIndex + '_s2');
        moduleS2Cell.dataset.valueSource = module.s2Source || 'missing';
        rowS2.appendChild(moduleS2Cell);
      });
      var avgS2Cell = createEditableCell(formatOptionalAcademicValue(academic.avgS2, academic.avgS2ExplicitEmpty, 2), 'avg_s2', 'cell-avg');
      avgS2Cell.dataset.valueSource = academic.avgS2Source || 'missing';
      rowS2.appendChild(avgS2Cell);
      var rankS2Cell = createEditableCell(formatOptionalAcademicValue(academic.rankS2, academic.rankS2ExplicitEmpty), 'rank_s2', 'cell-rank');
      rankS2Cell.dataset.valueSource = academic.rankS2Source || 'missing';
      rowS2.appendChild(rankS2Cell);

      tableBody.appendChild(rowS1);
      tableBody.appendChild(rowS2);
    });

    resetLiveStudentSuggestionState();
    closeActiveSuggestionDropdown();
    applyModuleValidationHighlightsForCurrentPage(page);
    validateStudentNameRows().catch(function () {
      var box = ensureNameValidationBox();
      if (box) {
        box.style.display = 'block';
        box.textContent = 'Erreur: verification BDD des noms/prenoms impossible pour le moment.';
      }
    });
  }

  function renderSelectedPage() {
    moduleDragSourceIndex = null;
    moduleDragTargetIndex = null;
    var record = getSelectedRecord();
    var autoInserted = record ? ensureAutoMatieresPageForRecord(record) : false;
    if (autoInserted) {
      saveCurrentRecordLocally();
    }
    renderPreview();
    try {
      renderMetadata();
    } catch (_err) {
      // Keep the validation table visible even if metadata mapping fails.
    }
    renderStudentsTable();
    refreshModuleValidationState();
    syncTableActionsWidth();
    if (editMode) {
      applyEditMode(true);
    }
    if (autoInserted) {
      requestAutosave('auto-matieres', false);
    }
  }

  function renderQueue() {
    queueList.innerHTML = '';

    if (!records.length) {
      var empty = document.createElement('div');
      empty.className = 'queue-item active';
      empty.innerHTML = '<div class="queue-item-title">No extracted document</div><div class="queue-item-sub">Upload from Digitization first</div>';
      queueList.appendChild(empty);
      renderSelectedPage();
      return;
    }

    records.forEach(function (record, index) {
      var item = document.createElement('div');
      item.className = 'queue-item' + (index === selectedRecordIndex ? ' active' : '');

      var fileName = record.file_name || ('Document ' + (index + 1));
      var okPages = Number(record.ok_pages || 0);
      var totalPages = Number(record.total_pages || 0);
      var failedPages = Number(record.failed_pages || 0);
      var percent = totalPages > 0 ? Math.round((okPages / totalPages) * 100) : 0;
      var statusLabel = getRecordStatusLabel(record);

      item.innerHTML = '<div class="queue-item-title">' + fileName + '</div>' +
        '<div class="queue-item-sub">' + statusLabel + ' • ' + okPages + '/' + totalPages + ' ok • failed: ' + failedPages + ' (' + percent + '%)</div>';

      if (String((record && record.status) || '').toLowerCase() === 'failed') {
        var deleteBtn = document.createElement('button');
        deleteBtn.className = 'queue-item-delete';
        deleteBtn.textContent = '×';
        deleteBtn.title = 'Supprimer ce fichier failed';
        deleteBtn.addEventListener('click', async function (evt) {
          evt.stopPropagation();
          await rejectRecordAtIndex(index, {
            confirmMessage: 'Supprimer ce fichier failed de la queue ?',
            hardFailOnApiError: true,
          });
        });
        item.appendChild(deleteBtn);
      }

      item.addEventListener('click', async function () {
        await requestAutosave('record-switch', true);
        selectedRecordIndex = index;
        currentPageIndex = 0;
        renderQueue();
      });

      queueList.appendChild(item);
    });

    renderSelectedPage();
  }

  function setRejectButtonBusy(busy) {
    var rejectBtn = document.querySelector('.btn-reject');
    if (!rejectBtn) {
      return;
    }
    if (busy) {
      if (!rejectBtn.dataset.originalLabel) {
        rejectBtn.dataset.originalLabel = rejectBtn.innerHTML;
      }
      rejectBtn.disabled = true;
      rejectBtn.style.opacity = '0.7';
      rejectBtn.style.cursor = 'not-allowed';
      rejectBtn.textContent = 'Deleting...';
      return;
    }

    rejectBtn.disabled = false;
    rejectBtn.style.opacity = '';
    rejectBtn.style.cursor = '';
    if (rejectBtn.dataset.originalLabel) {
      rejectBtn.innerHTML = rejectBtn.dataset.originalLabel;
    }
  }

  function syncRejectedRecordWithDigitizationQueue(record) {
    var target = record || {};
    var targetId = String(target.id || '').trim();
    var targetFile = String(target.file_name || '').trim().toLowerCase();
    var docsKey = 'digitizationDocuments';
    var completedKey = COMPLETED_EXTRACTIONS_STORAGE_KEY;

    try {
      var docsRaw = window.localStorage.getItem(docsKey);
      var docs = docsRaw ? JSON.parse(docsRaw) : [];
      if (Array.isArray(docs)) {
        docs = docs.filter(function(doc) {
          var docId = String(doc && doc.id || '').trim();
          var docFile = String(doc && doc.name || '').trim().toLowerCase();
          if (targetId && docId && docId === targetId) return false;
          if (targetFile && docFile && docFile === targetFile) return false;
          return true;
        });
        window.localStorage.setItem(docsKey, JSON.stringify(docs));
      }
    } catch (_err) {}

    try {
      var completedRaw = window.localStorage.getItem(completedKey);
      var completed = completedRaw ? JSON.parse(completedRaw) : [];
      if (Array.isArray(completed)) {
        completed = completed.filter(function(item) {
          var itemId = String(item && item.id || '').trim();
          var itemFile = String(item && item.file_name || '').trim().toLowerCase();
          if (targetId && itemId && itemId === targetId) return false;
          if (targetFile && itemFile && itemFile === targetFile) return false;
          return true;
        });
        window.localStorage.setItem(completedKey, JSON.stringify(completed));
      }
    } catch (_err2) {}
  }

  async function rejectRecordAtIndex(index, options) {
    var opts = options || {};
    var recordIndex = Number(index);
    if (!Number.isInteger(recordIndex) || recordIndex < 0 || recordIndex >= records.length) {
      alert('No file selected to reject.');
      return false;
    }
    if (isRejectingFile) {
      return false;
    }

    var record = records[recordIndex];
    var fileName = record && record.file_name ? String(record.file_name) : ('Document #' + (recordIndex + 1));
    var confirmMessage = opts.confirmMessage || ('Reject and permanently delete this file?\n\n' + fileName);
    var shouldDelete = confirm(confirmMessage);
    if (!shouldDelete) {
      return false;
    }

    isRejectingFile = true;
    var touchesCurrentSelection = recordIndex === selectedRecordIndex;
    if (touchesCurrentSelection) {
      setRejectButtonBusy(true);
    }

    try {
      if (record && record.id) {
        await api.deleteCompletedExtraction(record.id);
      } else if (opts.hardFailOnApiError) {
        throw new Error('Missing record id for backend deletion.');
      }

      records.splice(recordIndex, 1);
      if (selectedRecordIndex >= records.length) {
        selectedRecordIndex = Math.max(0, records.length - 1);
      } else if (recordIndex < selectedRecordIndex) {
        selectedRecordIndex -= 1;
      }
      currentPageIndex = 0;
      writeLocalRecords(records);
      syncRejectedRecordWithDigitizationQueue(record);
      closePreviewModal();
      renderQueue();
      return true;
    } catch (err) {
      var message = err && err.message ? err.message : 'Unknown delete error';
      alert('Failed to delete file "' + fileName + '".\n' + message);
      return false;
    } finally {
      if (touchesCurrentSelection) {
        setRejectButtonBusy(false);
      }
      isRejectingFile = false;
    }
  }

  async function rejectCurrentRecord() {
    if (!records.length) {
      alert('No file selected to reject.');
      return;
    }
    await rejectRecordAtIndex(selectedRecordIndex, {
      confirmMessage: 'Reject this file and permanently delete it from storage?',
      hardFailOnApiError: true,
    });
  }

  function applyEditMode(enabled) {
    var editableCells = tableBody.querySelectorAll('td[data-editable="1"]');
    editableCells.forEach(function (cell) {
      cell.contentEditable = enabled ? 'true' : 'false';
      cell.classList.toggle('edit-mode', enabled);
    });

    if (tableHead) {
      var editableHeaders = tableHead.querySelectorAll('[data-editable="1"]');
      editableHeaders.forEach(function (el) {
        el.contentEditable = enabled ? 'true' : 'false';
        el.classList.toggle('editing', enabled);
      });
    }

    [metaYear, metaLevel, metaSpec, metaTitle].forEach(function (el) {
      if (!el) {
        return;
      }
      if (enabled && el && toCleanMetaValue(el.textContent) === '') {
        el.textContent = '';
      }
      el.contentEditable = enabled ? 'true' : 'false';
      el.classList.toggle('editing', enabled);
    });

    if (enabled) {
      editBtn.classList.add('active');
      editBtnLabel.textContent = 'Save Changes';
      editBanner.classList.add('visible');
    } else {
      editBtn.classList.remove('active');
      editBtnLabel.textContent = 'Edit Mode';
      editBanner.classList.remove('visible');
    }

    updateEditControlsForPage(currentPageType);
  }

  function getEditableTableCellFromTarget(target) {
    if (!tableBody) {
      return null;
    }
    var node = target;
    if (node && node.nodeType === 3) {
      node = node.parentElement;
    }
    if (!node || typeof node.closest !== 'function') {
      return null;
    }
    var cell = node.closest('td[data-editable="1"]');
    if (!cell || !tableBody.contains(cell)) {
      return null;
    }
    return cell;
  }

  function isEditableBodyCell(cell) {
    return Boolean(cell && cell.dataset && cell.dataset.editable === '1' && tableBody && tableBody.contains(cell));
  }

  function buildTableBodyCellGrid() {
    var rows = Array.prototype.slice.call(tableBody ? tableBody.querySelectorAll('tr') : []);
    var grid = [];
    var positions = [];

    rows.forEach(function (row, rowIndex) {
      if (!grid[rowIndex]) {
        grid[rowIndex] = [];
      }
      var colIndex = 0;
      Array.prototype.slice.call(row.children).forEach(function (cell) {
        while (grid[rowIndex][colIndex]) {
          colIndex += 1;
        }

        var rowSpan = Math.max(1, Number(cell.rowSpan || 1));
        var colSpan = Math.max(1, Number(cell.colSpan || 1));

        for (var r = 0; r < rowSpan; r += 1) {
          var targetRow = rowIndex + r;
          if (!grid[targetRow]) {
            grid[targetRow] = [];
          }
          for (var c = 0; c < colSpan; c += 1) {
            grid[targetRow][colIndex + c] = cell;
          }
        }

        positions.push({
          cell: cell,
          row: rowIndex,
          col: colIndex,
        });
        colIndex += colSpan;
      });
    });

    return {
      grid: grid,
      positions: positions,
    };
  }

  function getGridCellPosition(positions, cell) {
    for (var i = 0; i < positions.length; i += 1) {
      if (positions[i].cell === cell) {
        return positions[i];
      }
    }
    return null;
  }

  function findNextEditableCell(gridData, currentCell, rowStep, colStep) {
    if (!gridData || !currentCell) {
      return null;
    }
    var pos = getGridCellPosition(gridData.positions || [], currentCell);
    if (!pos) {
      return null;
    }

    var row = pos.row;
    var col = pos.col;
    var maxIterations = 5000;
    var count = 0;

    while (count < maxIterations) {
      row += rowStep;
      col += colStep;
      count += 1;

      if (row < 0 || col < 0) {
        return null;
      }
      var rowCells = gridData.grid[row];
      if (!rowCells) {
        if (rowStep === 0) {
          return null;
        }
        continue;
      }
      if (col >= rowCells.length) {
        if (colStep === 0) {
          continue;
        }
        return null;
      }

      var candidate = rowCells[col];
      if (!candidate || candidate === currentCell) {
        continue;
      }
      if (isEditableBodyCell(candidate)) {
        return candidate;
      }
    }

    return null;
  }

  function focusEditableTableCell(cell) {
    if (!cell) {
      return;
    }
    cell.focus();
    try {
      if (!window.getSelection || !document.createRange) {
        return;
      }
      var selection = window.getSelection();
      if (!selection) {
        return;
      }
      var range = document.createRange();
      range.selectNodeContents(cell);
      range.collapse(false);
      selection.removeAllRanges();
      selection.addRange(range);
    } catch (_err) {
      // ignore selection errors
    }
  }

  function handleTableArrowNavigation(evt) {
    if (!editMode || !tableBody || evt.defaultPrevented || evt.altKey || evt.ctrlKey || evt.metaKey) {
      return;
    }

    var rowStep = 0;
    var colStep = 0;
    if (evt.key === 'ArrowUp') {
      rowStep = -1;
    } else if (evt.key === 'ArrowDown') {
      rowStep = 1;
    } else if (evt.key === 'ArrowLeft') {
      colStep = -1;
    } else if (evt.key === 'ArrowRight') {
      colStep = 1;
    } else {
      return;
    }

    var currentCell = getEditableTableCellFromTarget(evt.target);
    if (!currentCell) {
      return;
    }

    var nextCell = findNextEditableCell(buildTableBodyCellGrid(), currentCell, rowStep, colStep);
    if (!nextCell) {
      return;
    }

    evt.preventDefault();
    focusEditableTableCell(nextCell);
  }

  function collectStudentsFromTable() {
    var studentsByIndex = {};
    var rows = tableBody.querySelectorAll('tr[data-student-index]');
    var moduleDefs = collectModuleDefinitionsFromHeader();

    function getCellValueSource(cell, fallback) {
      if (cell && cell.dataset && cell.dataset.valueSource) {
        return String(cell.dataset.valueSource);
      }
      return fallback || 'manual';
    }

    rows.forEach(function (row) {
      var studentIndex = row.dataset.studentIndex;
      if (!studentsByIndex[studentIndex]) {
        studentsByIndex[studentIndex] = {
          nom: '',
          prenom: '',
          matricule: null,
          section_group: '',
          is_first_year: false,
          avg_s1: null,
          avg_s2: null,
          annual_avg: null,
          rank_s1: null,
          rank_s2: null,
          annual_rank: null,
          decision_june: '',
          stage: '',
          final_decision: '',
          diploma: '',
          modules: {},
        };
      }

      var student = studentsByIndex[studentIndex];
      var sem = row.dataset.sem;

      row.querySelectorAll('td[data-field]').forEach(function (cell) {
        var field = cell.dataset.field;
        var value = cell.textContent.trim();

        if (field === 'nom') student.nom = value;
        if (field === 'prenom') student.prenom = value;
        if (field === 'matricule') student.matricule = value || null;
        if (field === 'section_group') student.section_group = value || '';
        if (field === 'avg_s1') {
          var parsedAvgS1 = parseOptionalAcademicCell(value);
          student.avg_s1 = parsedAvgS1.value;
          student.avg_s1_explicit_empty = parsedAvgS1.explicitEmpty;
          student.avg_s1_source = getCellValueSource(cell, parsedAvgS1.explicitEmpty ? 'manual' : 'manual');
        }
        if (field === 'avg_s2') {
          var parsedAvgS2 = parseOptionalAcademicCell(value);
          student.avg_s2 = parsedAvgS2.value;
          student.avg_s2_explicit_empty = parsedAvgS2.explicitEmpty;
          student.avg_s2_source = getCellValueSource(cell, parsedAvgS2.explicitEmpty ? 'manual' : 'manual');
        }
        if (field === 'annual_avg') {
          var parsedAnnualAvg = parseOptionalAcademicCell(value);
          student.annual_avg = parsedAnnualAvg.value;
          student.annual_avg_explicit_empty = parsedAnnualAvg.explicitEmpty;
          student.annual_avg_source = getCellValueSource(cell, parsedAnnualAvg.explicitEmpty ? 'manual' : 'manual');
        }
        if (field === 'rank_s1') {
          var parsedRankS1 = parseOptionalAcademicCell(value);
          student.rank_s1 = parsedRankS1.value;
          student.rank_s1_explicit_empty = parsedRankS1.explicitEmpty;
          student.rank_s1_source = getCellValueSource(cell, parsedRankS1.explicitEmpty ? 'manual' : 'manual');
        }
        if (field === 'rank_s2') {
          var parsedRankS2 = parseOptionalAcademicCell(value);
          student.rank_s2 = parsedRankS2.value;
          student.rank_s2_explicit_empty = parsedRankS2.explicitEmpty;
          student.rank_s2_source = getCellValueSource(cell, parsedRankS2.explicitEmpty ? 'manual' : 'manual');
        }
        if (field === 'annual_rank') {
          var parsedAnnualRank = parseOptionalAcademicCell(value);
          student.annual_rank = parsedAnnualRank.value;
          student.annual_rank_explicit_empty = parsedAnnualRank.explicitEmpty;
          student.annual_rank_source = getCellValueSource(cell, parsedAnnualRank.explicitEmpty ? 'manual' : 'manual');
        }
        if (field === 'decision_june') student.decision_june = value;
        if (field === 'stage') student.stage = value;
        if (field === 'decision_finale') student.final_decision = value;
        if (field === 'diploma') student.diploma = value;

        var moduleMatch = field.match(/^module_(\d+)_(s1|s2)$/);
        if (moduleMatch) {
          var index = moduleMatch[1];
          var targetSem = moduleMatch[2].toUpperCase();
          var parsed = parseOptionalAcademicCell(value);
          if (!studentsByIndex[studentIndex].modules[index]) {
            studentsByIndex[studentIndex].modules[index] = {
              S1: null,
              S2: null,
              S1ExplicitEmpty: false,
              S2ExplicitEmpty: false,
              S1Text: '',
              S2Text: '',
              S1Source: 'manual',
              S2Source: 'manual',
            };
          }
          if (targetSem === 'S1' && sem === 'S1') {
            studentsByIndex[studentIndex].modules[index].S1 = parsed.explicitEmpty ? '/' : parsed.value;
            studentsByIndex[studentIndex].modules[index].S1ExplicitEmpty = parsed.explicitEmpty;
            studentsByIndex[studentIndex].modules[index].S1Text = value;
            studentsByIndex[studentIndex].modules[index].S1Source = getCellValueSource(cell, 'manual');
          }
          if (targetSem === 'S2' && sem === 'S2') {
            studentsByIndex[studentIndex].modules[index].S2 = parsed.explicitEmpty ? '/' : parsed.value;
            studentsByIndex[studentIndex].modules[index].S2ExplicitEmpty = parsed.explicitEmpty;
            studentsByIndex[studentIndex].modules[index].S2Text = value;
            studentsByIndex[studentIndex].modules[index].S2Source = getCellValueSource(cell, 'manual');
          }
        }
      });
    });

    return Object.keys(studentsByIndex).map(function (key) {
      var student = studentsByIndex[key];
      var groupCode = String(student.section_group || '').trim();
      var modules = moduleDefs.map(function (def, index) {
        var entry = student.modules[index] || {};
        return {
          name: def.label || '',
          coef: def.coefficient != null ? def.coefficient : null,
          noteS1: entry.S1 != null ? entry.S1 : null,
          noteS2: entry.S2 != null ? entry.S2 : null,
          noteS1ExplicitEmpty: entry.S1ExplicitEmpty === true,
          noteS2ExplicitEmpty: entry.S2ExplicitEmpty === true,
          noteS1Text: entry.S1Text || '',
          noteS2Text: entry.S2Text || '',
          noteS1Source: entry.S1Source || null,
          noteS2Source: entry.S2Source || null,
        };
      });
      return {
        nom: student.nom,
        prenom: student.prenom,
        matricule: student.matricule,
        section_group: groupCode || null,
        group: groupCode || null,
        metadata: groupCode ? { sousGroupe: groupCode } : {},
        is_first_year: false,
        avg_s1: student.avg_s1,
        avg_s2: student.avg_s2,
        annual_avg: student.annual_avg,
        rank_s1: student.rank_s1,
        rank_s2: student.rank_s2,
        annual_rank: student.annual_rank,
        avg_s1_source: student.avg_s1_source || null,
        avg_s2_source: student.avg_s2_source || null,
        annual_avg_source: student.annual_avg_source || null,
        rank_s1_source: student.rank_s1_source || null,
        rank_s2_source: student.rank_s2_source || null,
        annual_rank_source: student.annual_rank_source || null,
        avg_s1_explicit_empty: student.avg_s1_explicit_empty === true,
        avg_s2_explicit_empty: student.avg_s2_explicit_empty === true,
        annual_avg_explicit_empty: student.annual_avg_explicit_empty === true,
        rank_s1_explicit_empty: student.rank_s1_explicit_empty === true,
        rank_s2_explicit_empty: student.rank_s2_explicit_empty === true,
        annual_rank_explicit_empty: student.annual_rank_explicit_empty === true,
        decision_june: student.decision_june || null,
        stage: student.stage || null,
        final_decision: student.final_decision || null,
        diploma: student.diploma || null,
        modules: modules,
      };
    }).filter(function (student) {
      return hasAnyStudentContent(student);
    });
  }

  function hasAnyModuleNoteContent(modules) {
    return (Array.isArray(modules) ? modules : []).some(function (module) {
      if (!module || typeof module !== 'object') {
        return false;
      }
      var noteS1Text = String(module.noteS1Text == null ? '' : module.noteS1Text).trim();
      var noteS2Text = String(module.noteS2Text == null ? '' : module.noteS2Text).trim();
      return module.noteS1 != null ||
        module.noteS2 != null ||
        module.noteS1ExplicitEmpty === true ||
        module.noteS2ExplicitEmpty === true ||
        noteS1Text !== '' ||
        noteS2Text !== '';
    });
  }

  function hasAnyStudentContent(student) {
    if (!student || typeof student !== 'object') {
      return false;
    }
    var scalarFields = [
      student.nom,
      student.prenom,
      student.matricule,
      student.section_group,
      student.decision_june,
      student.stage,
      student.final_decision,
      student.diploma,
    ];
    var hasScalar = scalarFields.some(function (value) {
      return String(value == null ? '' : value).trim() !== '';
    });
    if (hasScalar) {
      return true;
    }

    var numericFields = [
      student.avg_s1,
      student.avg_s2,
      student.annual_avg,
      student.rank_s1,
      student.rank_s2,
      student.annual_rank,
    ];
    var hasNumeric = numericFields.some(function (value) {
      return value != null && String(value).trim() !== '';
    });
    if (hasNumeric) {
      return true;
    }

    if (
      student.avg_s1_explicit_empty === true ||
      student.avg_s2_explicit_empty === true ||
      student.annual_avg_explicit_empty === true ||
      student.rank_s1_explicit_empty === true ||
      student.rank_s2_explicit_empty === true ||
      student.annual_rank_explicit_empty === true
    ) {
      return true;
    }

    return hasAnyModuleNoteContent(student.modules);
  }

  function collectMatieresFromTable() {
    var rows = tableBody.querySelectorAll('tr[data-matiere-index]');

    return Array.prototype.slice.call(rows).map(function (row) {
      function getCellValue(field) {
        var cell = row.querySelector('td[data-field="' + field + '"]');
        return cell ? cell.textContent.trim() : '';
      }

      function toNumberOrNull(value) {
        if (value == null || value === '') {
          return null;
        }
        var normalized = String(value).replace(',', '.');
        var num = Number(normalized);
        return Number.isFinite(num) ? num : null;
      }

      return {
        abrev: getCellValue('matiere_abrev'),
        libelle: getCellValue('matiere_libelle'),
        coef: {
          S1: toNumberOrNull(getCellValue('matiere_coef_s1')),
          S2: toNumberOrNull(getCellValue('matiere_coef_s2')),
        },
        moyenne: {
          S1: toNumberOrNull(getCellValue('matiere_moy_s1')),
          S1_80pct: toNumberOrNull(getCellValue('matiere_moy_s1_80')),
          S2: toNumberOrNull(getCellValue('matiere_moy_s2')),
          S2_80pct: toNumberOrNull(getCellValue('matiere_moy_s2_80')),
          annuel: toNumberOrNull(getCellValue('matiere_moy_annuel')),
          annuel_80pct: toNumberOrNull(getCellValue('matiere_moy_annuel_80')),
        },
      };
    }).filter(function (matiere) {
      return matiere.abrev || matiere.libelle;
    });
  }

  function toAcademicNumberOrNull(value) {
    if (value == null || value === '') {
      return null;
    }
    var normalized = String(value).replace(',', '.');
    var num = Number(normalized);
    return Number.isFinite(num) ? num : null;
  }

  function normalizeModuleAbrev(value) {
    return normalizeText(value || '').replace(/\s+/g, ' ').trim();
  }

  function getValidationPageKey(page) {
    return String(Number((page && page.page_number) || 0)) + '|' + getPageType(page);
  }

  function clearModuleValidationHighlights() {
    moduleValidationHighlightCount = 0;
    document.querySelectorAll('.module-validation-error, .module-validation-warning').forEach(function (el) {
      el.classList.remove('module-validation-error');
      el.classList.remove('module-validation-warning');
      if (el.dataset && el.dataset.validationStyleTouched === '1') {
        el.style.removeProperty('background-color');
        el.style.removeProperty('border-color');
        el.style.removeProperty('color');
        el.style.removeProperty('box-shadow');
        delete el.dataset.validationStyleTouched;
      }
      if (el.dataset && el.dataset.validationOutlineTouched === '1') {
        el.style.outline = '';
        el.style.outlineOffset = '';
        delete el.dataset.validationOutlineTouched;
      }
      if (el.dataset && el.dataset.validationTitleTouched === '1') {
        el.removeAttribute('title');
        delete el.dataset.validationTitleTouched;
      }
    });
  }

  function markValidationElementError(element, message) {
    if (!element) {
      return;
    }
    if (!element.classList.contains('module-validation-error')) {
      moduleValidationHighlightCount += 1;
    }
    element.classList.add('module-validation-error');
    element.style.setProperty('background-color', '#FEE2E2', 'important');
    element.style.setProperty('border-color', '#DC2626', 'important');
    element.style.setProperty('color', '#7F1D1D', 'important');
    element.style.setProperty('box-shadow', 'inset 0 0 0 1px rgba(220, 38, 38, 0.35)', 'important');
    element.dataset.validationStyleTouched = '1';
    element.style.outline = '2px solid #DC2626';
    element.style.outlineOffset = '-2px';
    element.dataset.validationOutlineTouched = '1';
    if (message) {
      element.title = message;
      element.dataset.validationTitleTouched = '1';
    }
  }

  function markValidationElementWarning(element, message) {
    if (!element) {
      return;
    }
    if (!element.classList.contains('module-validation-error') && !element.classList.contains('module-validation-warning')) {
      moduleValidationHighlightCount += 1;
    }
    element.classList.add('module-validation-warning');
    element.style.setProperty('background-color', '#FEF9C3', 'important');
    element.style.setProperty('border-color', '#EAB308', 'important');
    element.style.setProperty('color', '#713F12', 'important');
    element.style.setProperty('box-shadow', 'inset 0 0 0 1px rgba(202, 138, 4, 0.35)', 'important');
    element.dataset.validationStyleTouched = '1';
    element.style.outline = '2px solid #EAB308';
    element.style.outlineOffset = '-2px';
    element.dataset.validationOutlineTouched = '1';
    if (message) {
      element.title = message;
      element.dataset.validationTitleTouched = '1';
    }
  }

  function applyModuleValidationHighlightsForCurrentPage(page) {
    clearModuleValidationHighlights();

    if (!page) {
      return;
    }

    var pageKey = getValidationPageKey(page);
    var issues = moduleValidationIssuesByPageKey[pageKey] || [];

    issues.forEach(function (issue) {
      if (issue.kind === 'header-count-mismatch') {
        var labels = tableHead ? tableHead.querySelectorAll('th[data-module-index] .module-label') : [];
        if (!labels.length) {
          markValidationElementError(tableHead, issue.message);
          return;
        }
        labels.forEach(function (labelEl) {
          markValidationElementError(labelEl, issue.message);
        });
        return;
      }

      if (issue.kind === 'module-name-mismatch') {
        markValidationElementError(
          tableHead && tableHead.querySelector('th[data-module-index="' + issue.moduleIndex + '"] .module-label'),
          issue.message
        );
        return;
      }

      if (issue.kind === 'coef-intersection') {
        var semField = String(issue.sem || '').toLowerCase() === 's1' ? 's1' : 's2';
        markValidationElementError(
          tableBody && tableBody.querySelector('tr[data-student-index="' + issue.studentIndex + '"][data-sem="' + issue.sem + '"] td[data-field="module_' + issue.moduleIndex + '_' + semField + '"]'),
          issue.message
        );
        return;
      }

      if (issue.kind === 'missing-note-required') {
        var requiredSemField = String(issue.sem || '').toLowerCase() === 's1' ? 's1' : 's2';
        markValidationElementWarning(
          tableBody && tableBody.querySelector('tr[data-student-index="' + issue.studentIndex + '"][data-sem="' + issue.sem + '"] td[data-field="module_' + issue.moduleIndex + '_' + requiredSemField + '"]'),
          issue.message
        );
      }
    });
  }

  function refreshModuleValidationState() {
    var record = getSelectedRecord();
    var page = getCurrentPage();
    if (!record || !page) {
      clearModuleValidationHighlights();
      return { ok: true };
    }
    return validateRecordModulesBeforeDatabaseSave(record, page, {
      applyHighlights: true,
      suppressNoTableError: true,
    });
  }

  function buildTableMatieresMap(record, currentPage) {
    var pages = getSortedPages(record);
    var map = {};
    var ordered = [];

    pages.forEach(function (page) {
      var pageType = getPageType(page);
      if (pageType !== 'table_de_matieres') {
        return;
      }

      var matieres = [];
      if (page === currentPage) {
        matieres = collectMatieresFromTable().map(function (matiere) {
          return {
            abrev: matiere.abrev,
            coefS1: matiere && matiere.coef ? matiere.coef.S1 : null,
            coefS2: matiere && matiere.coef ? matiere.coef.S2 : null,
          };
        });
      } else {
        matieres = parseMatieresFromResult(page.result || {});
      }

      matieres.forEach(function (matiere) {
        var key = normalizeModuleAbrev(matiere.abrev);
        if (!key) {
          return;
        }

        var existing = map[key] || {
          key: key,
          abrev: String(matiere.abrev || '').trim(),
          coefS1: null,
          coefS2: null,
        };

        var coefS1 = toAcademicNumberOrNull(matiere.coefS1);
        var coefS2 = toAcademicNumberOrNull(matiere.coefS2);

        if (!map[key]) {
          ordered.push(existing);
        }

        if (existing.coefS1 == null && coefS1 != null) {
          existing.coefS1 = coefS1;
        }
        if (existing.coefS2 == null && coefS2 != null) {
          existing.coefS2 = coefS2;
        }

        map[key] = existing;
      });
    });

    return {
      ordered: ordered,
      map: map,
    };
  }

  function collectStudentSnapshotsForValidation(record, currentPage) {
    var pages = getSortedPages(record);
    var snapshots = [];

    pages.forEach(function (page) {
      var pageType = getPageType(page);
      if (pageType === 'table_de_matieres') {
        return;
      }

      var isCurrentPage = page === currentPage;
      var students = [];
      var moduleDefs = [];

      if (isCurrentPage && pageType !== 'table_de_matieres') {
        students = collectStudentsFromTable();
        moduleDefs = collectModuleDefinitionsFromHeader();
      } else {
        var result = page && page.result ? page.result : {};
        students = parseStudentsFromResult(result);
        moduleDefs = getPageModuleDefinitions(result, students);
      }

      if (!moduleDefs.length || !students.length) {
        return;
      }

      students.forEach(function (student, studentIndex) {
        var modules = [];

      if (isCurrentPage) {
          modules = (Array.isArray(student.modules) ? student.modules : []).map(function (module, moduleIndex) {
            return {
              index: moduleIndex,
              abrevRaw: module && module.name != null ? module.name : '',
              noteS1: module ? toAcademicNumberOrNull(module.noteS1) : null,
              noteS2: module ? toAcademicNumberOrNull(module.noteS2) : null,
              noteS1ExplicitEmpty: module && module.noteS1ExplicitEmpty === true,
              noteS2ExplicitEmpty: module && module.noteS2ExplicitEmpty === true,
              noteS1Text: module && module.noteS1Text ? String(module.noteS1Text) : '',
              noteS2Text: module && module.noteS2Text ? String(module.noteS2Text) : '',
            };
          });
        } else {
          var normalizedModules = formatModuleList(student.modules, moduleDefs.length);
          modules = normalizedModules.map(function (module, moduleIndex) {
            var def = moduleDefs[moduleIndex] || {};
            return {
              index: moduleIndex,
              abrevRaw: module && module.code ? module.code : (def.label || ''),
              noteS1: toAcademicNumberOrNull(module.s1),
              noteS2: toAcademicNumberOrNull(module.s2),
              noteS1ExplicitEmpty: module && module.s1ExplicitEmpty === true,
              noteS2ExplicitEmpty: module && module.s2ExplicitEmpty === true,
              noteS1Text: module && module.s1Text ? String(module.s1Text) : '',
              noteS2Text: module && module.s2Text ? String(module.s2Text) : '',
            };
          });
        }

        snapshots.push({
          page: page,
          pageNumber: Number(page.page_number || 0),
          isCurrentPage: isCurrentPage,
          studentIndex: studentIndex,
          studentName: (String(student.nom || '').trim() + ' ' + String(student.prenom || '').trim()).trim() || ('Student #' + (studentIndex + 1)),
          modules: modules,
        });
      });
    });

    return snapshots;
  }

  function isExplicitEmptyModuleNote(moduleEntry, semKey) {
    if (!moduleEntry) {
      return false;
    }
    var explicitFlag = semKey === 'S1'
      ? moduleEntry.noteS1ExplicitEmpty === true
      : moduleEntry.noteS2ExplicitEmpty === true;
    if (explicitFlag) {
      return true;
    }
    var rawText = semKey === 'S1'
      ? String(moduleEntry.noteS1Text || '').trim()
      : String(moduleEntry.noteS2Text || '').trim();
    return rawText === '/' || rawText === '／';
  }

  function validateRecordModulesBeforeDatabaseSave(record, currentPage, options) {
    var opts = options || {};
    var shouldApplyHighlights = opts.applyHighlights !== false;
    var suppressNoTableError = opts.suppressNoTableError === true;

    moduleValidationIssuesByPageKey = {};
    clearModuleValidationHighlights();

    var tableRef = buildTableMatieresMap(record, currentPage);
    var tableMap = tableRef.map;
    var tableOrdered = tableRef.ordered;
    var tableKeys = Object.keys(tableMap);
    var errors = [];
    var pageIssueSeen = {};

    function pushIssueForPage(page, issue) {
      var key = getValidationPageKey(page);
      if (!moduleValidationIssuesByPageKey[key]) {
        moduleValidationIssuesByPageKey[key] = [];
      }
      var signature = key + '|' + issue.kind + '|' + String(issue.moduleIndex || '') + '|' + String(issue.studentIndex || '') + '|' + String(issue.sem || '') + '|' + String(issue.message || '');
      if (pageIssueSeen[signature]) {
        return;
      }
      pageIssueSeen[signature] = true;
      moduleValidationIssuesByPageKey[key].push(issue);
    }

    if (!tableKeys.length) {
      if (suppressNoTableError) {
        return { ok: true };
      }
      return {
        ok: false,
        message: 'Impossible de sauvegarder: aucune matiere (abrev) detectee dans table_de_matieres.',
      };
    }

    var snapshots = collectStudentSnapshotsForValidation(record, currentPage);

    snapshots.forEach(function (snapshot) {
      var studentModules = Array.isArray(snapshot.modules) ? snapshot.modules : [];

      if (studentModules.length !== tableOrdered.length) {
        var countMessage = 'Page ' + snapshot.pageNumber + ': nombre de modules differents de table_de_matieres (' + studentModules.length + ' vs ' + tableOrdered.length + ').';
        errors.push(countMessage);
        pushIssueForPage(snapshot.page, {
          kind: 'header-count-mismatch',
          message: 'Nombre de modules different de table_de_matieres.',
        });
      }

      studentModules.forEach(function (moduleEntry) {
        var abrevKey = normalizeModuleAbrev(moduleEntry.abrevRaw);
        var hasS1 = moduleEntry.noteS1 != null;
        var hasS2 = moduleEntry.noteS2 != null;
        var explicitEmptyS1 = isExplicitEmptyModuleNote(moduleEntry, 'S1');
        var explicitEmptyS2 = isExplicitEmptyModuleNote(moduleEntry, 'S2');
        var tableModuleByName = abrevKey ? tableMap[abrevKey] : null;
        var tableModuleByIndex = tableOrdered[moduleEntry.index] || null;
        var tableModule = tableModuleByName || tableModuleByIndex;

        if (studentModules.length === tableOrdered.length && !tableModuleByName) {
          var expectedAbrev = tableModuleByIndex && tableModuleByIndex.abrev ? String(tableModuleByIndex.abrev) : '';
          var wrongNameMessage = 'Page ' + snapshot.pageNumber + ': nom module invalide "' + String(moduleEntry.abrevRaw || '') + '" (abrev absent de table_de_matieres' + (expectedAbrev ? ', attendu: ' + expectedAbrev : '') + ').';
          errors.push(wrongNameMessage);
          pushIssueForPage(snapshot.page, {
            kind: 'module-name-mismatch',
            moduleIndex: moduleEntry.index,
            message: 'Nom de module invalide (abrev absent de table_de_matieres' + (expectedAbrev ? ', attendu: ' + expectedAbrev : '') + ').',
          });
          return;
        }

        if (!tableModule) {
          return;
        }

        if (hasS1 && tableModule.coefS1 == null) {
          errors.push('Page ' + snapshot.pageNumber + ' - ' + snapshot.studentName + ': note S1 pour "' + tableModule.abrev + '" mais coef S1 vide dans table_de_matieres.');
          pushIssueForPage(snapshot.page, {
            kind: 'coef-intersection',
            studentIndex: snapshot.studentIndex,
            sem: 'S1',
            moduleIndex: moduleEntry.index,
            message: 'Note S1 presente alors que coef S1 est vide dans table_de_matieres.',
          });
        }

        if (!hasS1 && tableModule.coefS1 != null && !explicitEmptyS1) {
          errors.push('Page ' + snapshot.pageNumber + ' - ' + snapshot.studentName + ': note S1 manquante pour "' + tableModule.abrev + '" alors que coef S1 est renseigne dans table_de_matieres.');
          pushIssueForPage(snapshot.page, {
            kind: 'missing-note-required',
            studentIndex: snapshot.studentIndex,
            sem: 'S1',
            moduleIndex: moduleEntry.index,
            message: 'Note S1 manquante: coef S1 existe dans table_de_matieres.',
          });
        }

        if (hasS2 && tableModule.coefS2 == null) {
          errors.push('Page ' + snapshot.pageNumber + ' - ' + snapshot.studentName + ': note S2 pour "' + tableModule.abrev + '" mais coef S2 vide dans table_de_matieres.');
          pushIssueForPage(snapshot.page, {
            kind: 'coef-intersection',
            studentIndex: snapshot.studentIndex,
            sem: 'S2',
            moduleIndex: moduleEntry.index,
            message: 'Note S2 presente alors que coef S2 est vide dans table_de_matieres.',
          });
        }

        if (!hasS2 && tableModule.coefS2 != null && !explicitEmptyS2) {
          errors.push('Page ' + snapshot.pageNumber + ' - ' + snapshot.studentName + ': note S2 manquante pour "' + tableModule.abrev + '" alors que coef S2 est renseigne dans table_de_matieres.');
          pushIssueForPage(snapshot.page, {
            kind: 'missing-note-required',
            studentIndex: snapshot.studentIndex,
            sem: 'S2',
            moduleIndex: moduleEntry.index,
            message: 'Note S2 manquante: coef S2 existe dans table_de_matieres.',
          });
        }
      });
    });

    if (!errors.length) {
      moduleValidationIssuesByPageKey = {};
      return { ok: true };
    }

    if (shouldApplyHighlights) {
      applyModuleValidationHighlightsForCurrentPage(currentPage);
    }

    var uniqueErrors = [];
    var seen = {};
    errors.forEach(function (line) {
      if (!seen[line]) {
        seen[line] = true;
        uniqueErrors.push(line);
      }
    });

    var previewLines = uniqueErrors.slice(0, 10);
    var suffix = uniqueErrors.length > 10 ? ('\n... ' + (uniqueErrors.length - 10) + ' autre(s) erreur(s).') : '';

    return {
      ok: false,
      message: 'Sauvegarde BDD bloquee. Corrigez les champs surlignes (jaune/rouge).\n\n' + previewLines.join('\n') + suffix,
    };
  }

  function saveCurrentRecordLocally() {
    var record = getSelectedRecord();
    if (record && typeof record === 'object') {
      record._validation_saved_at = new Date().toISOString();
    }
    writeLocalRecords(records);
  }

  function syncCurrentPageDataToRecord(options) {
    var opts = options || {};
    var page = getCurrentPage();
    var record = getSelectedRecord();
    if (!page || !page.result || !record) {
      return null;
    }

    var result = page.result;
    var sharedMeta = collectSharedMetaFromUI();
    applySharedMetaToRecord(record, sharedMeta);

    if (String(result.type || '') === 'table_de_matieres') {
      result.matieres = collectMatieresFromTable();
      return { page: page, record: record };
    }

    result.modules = toResultModules(collectModuleDefinitionsFromHeader());
    var students = collectStudentsFromTable();
    var resultType = String(result.type || '').toLowerCase();
    var existingStudents = Array.isArray(result.students) ? result.students : [];
    var allowEmptyOverwrite = opts.allowEmptyStudents === true && (resultType !== 'single_student' || !existingStudents.length);

    if (students.length || allowEmptyOverwrite) {
      result.students = students;
    }

    if (resultType === 'multiple_students') {
      result.students = (Array.isArray(result.students) ? result.students : []).map(function (studentItem) {
        var item = studentItem || {};
        var groupCode = String(item.section_group == null ? '' : item.section_group).trim();
        var metadata = item.metadata && typeof item.metadata === 'object' ? item.metadata : {};
        if (groupCode) {
          metadata.sousGroupe = groupCode;
        }
        item.metadata = metadata;
        return item;
      });
    } else if (resultType === 'single_student') {
      var firstStudent = Array.isArray(result.students) && result.students.length ? result.students[0] : null;
      var singleGroupCode = firstStudent ? String(firstStudent.section_group == null ? '' : firstStudent.section_group).trim() : '';
      if (!result.student || typeof result.student !== 'object') {
        result.student = {};
      }
      if (singleGroupCode) {
        result.student.group = singleGroupCode;
      }
      if (firstStudent && Array.isArray(firstStudent.modules)) {
        result.modules = firstStudent.modules.map(function (moduleItem) {
          var item = moduleItem || {};
          var name = item.name != null ? item.name : '';
          var code = item.code != null ? item.code : (name || '');
          return {
            name: name,
            code: code,
            coef: item.coef != null ? item.coef : null,
            noteS1: item.noteS1 != null ? item.noteS1 : null,
            noteS2: item.noteS2 != null ? item.noteS2 : null,
            note_s1: item.noteS1 != null ? item.noteS1 : null,
            note_s2: item.noteS2 != null ? item.noteS2 : null,
            noteS1ExplicitEmpty: item.noteS1ExplicitEmpty === true,
            noteS2ExplicitEmpty: item.noteS2ExplicitEmpty === true,
            note_s1_explicit_empty: item.noteS1ExplicitEmpty === true,
            note_s2_explicit_empty: item.noteS2ExplicitEmpty === true,
            noteS1Source: item.noteS1Source || null,
            noteS2Source: item.noteS2Source || null,
            note_s1_source: item.noteS1Source || null,
            note_s2_source: item.noteS2Source || null,
            noteS1Text: item.noteS1Text || '',
            noteS2Text: item.noteS2Text || '',
          };
        });
      }
    }

    return { page: page, record: record };
  }

  function persistCurrentPageEditsLocally() {
    var synced = syncCurrentPageDataToRecord({ allowEmptyStudents: true });
    if (!synced || !synced.record || !synced.page) {
      return false;
    }

    saveCurrentRecordLocally();
    return true;
  }

  async function saveValidationSnapshot(record, source) {
    if (!record || typeof record !== 'object') {
      return false;
    }

    try {
      await api.saveValidationRecord({
        record_id: record.id || null,
        record: record,
        source: String(source || 'validation_autosave'),
      });
      return true;
    } catch (_err) {
      return false;
    }
  }

  async function performAutosave(reason) {
    try {
      var synced = syncCurrentPageDataToRecord({ allowEmptyStudents: true });
      if (!synced || !synced.record || !synced.page) {
        return;
      }

      saveCurrentRecordLocally();

      var signature = JSON.stringify({
        recordId: synced.record.id || null,
        pageNumber: synced.page.page_number || null,
        sharedMeta: synced.record.shared_meta || null,
        result: synced.page.result || null,
      });

      if (signature === autosaveLastSignature) {
        return;
      }
      autosaveLastSignature = signature;

      await saveValidationSnapshot(synced.record, 'validation_autosave');
    } catch (_err) {
      // Keep local persistence as fallback; backend autosave is best-effort.
    }
  }

  function drainAutosaveQueue() {
    if (autosaveRunning) {
      return autosaveDrainPromise;
    }

    autosaveRunning = true;
    autosaveDrainPromise = (async function () {
      try {
        while (autosavePendingReason) {
          var reason = autosavePendingReason;
          autosavePendingReason = null;
          await performAutosave(reason);
        }
      } finally {
        autosaveRunning = false;
      }
    })();

    return autosaveDrainPromise;
  }
  function requestAutosave(reason, immediate) {
    autosavePendingReason = reason || 'unspecified';

    if (immediate) {
      if (autosaveTimer) {
        clearTimeout(autosaveTimer);
        autosaveTimer = null;
      }
      return drainAutosaveQueue();
    }

    if (autosaveTimer) {
      clearTimeout(autosaveTimer);
    }
    autosaveTimer = setTimeout(function () {
      autosaveTimer = null;
      drainAutosaveQueue();
    }, autosaveDebounceMs);
    return Promise.resolve();
  }

  function normalizeSaveOptions(syncToDatabaseOrOptions) {
    if (typeof syncToDatabaseOrOptions === 'object' && syncToDatabaseOrOptions !== null) {
      return syncToDatabaseOrOptions;
    }
    if (typeof syncToDatabaseOrOptions === 'undefined') {
      return { syncToDatabase: false };
    }
    return {
      syncToDatabase: syncToDatabaseOrOptions,
    };
  }

  async function saveCurrentPageChanges(syncToDatabaseOrOptions) {
    var options = normalizeSaveOptions(syncToDatabaseOrOptions);
    var shouldSyncToDatabase = options.syncToDatabase === true;
    var enforceModuleValidation = options.enforceModuleValidation === true;
    var requireNameCheck = options.requireNameCheck === true;
    var source = String(options.source || (enforceModuleValidation ? 'validation_submit' : 'validation_edit'));

    if (shouldSyncToDatabase) {
      setSyncReportStatus('pending', 'Syncing...');
      var nameCheck = requireNameCheck ? await validateStudentNameRows() : { invalidRows: 0 };
      if (requireNameCheck && nameCheck.invalidRows > 0) {
        var proceed = confirm(
          nameCheck.invalidRows + ' etudiant(s) ont un nom/prenom introuvable en BDD.\n' +
          'Voulez-vous enregistrer les changements quand meme ?'
        );
        if (!proceed) {
          setSyncReportStatus('error', 'Blocked');
          if (syncReportMeta) {
            syncReportMeta.textContent = 'Validation canceled by user';
          }
          if (syncReportBody) {
            syncReportBody.textContent = 'Save aborted because unresolved student identity warnings remain.';
          }
          return;
        }
      }
    }

    var synced = syncCurrentPageDataToRecord({ allowEmptyStudents: true });
    if (!synced || !synced.page || !synced.record) {
      alert('No current page selected.');
      return;
    }

    var page = synced.page;
    var record = synced.record;

    saveCurrentRecordLocally();

    if (!shouldSyncToDatabase) {
      return;
    }

    if (enforceModuleValidation) {
      var moduleValidation = validateRecordModulesBeforeDatabaseSave(record, page, {
        applyHighlights: true,
        suppressNoTableError: false,
      });
      if (!moduleValidation.ok) {
        setSyncReportStatus('error', 'Blocked');
        if (syncReportMeta) {
          syncReportMeta.textContent = 'Validation failed before database sync';
        }
        if (syncReportBody) {
          syncReportBody.textContent = moduleValidation.message;
        }
        return;
      }
    }

    try {
      var syncReport = await api.saveValidationRecord({
        record_id: record.id || null,
        record: record,
        source: source,
      });
      renderSyncReport(syncReport, false);
    } catch (err) {
      renderSyncReport(err && err.message ? err.message : err, true);
    }
  }

  async function saveValidatedStudents() {
    return saveCurrentPageChanges({
      syncToDatabase: true,
      enforceModuleValidation: true,
      requireNameCheck: true,
      source: 'validation_submit',
    });
  }

  async function changePage(dir) {
    var record = getSelectedRecord();
    if (!record) {
      return;
    }

    var pages = getSortedPages(record);
    if (!pages.length) {
      return;
    }

    try {
      persistCurrentPageEditsLocally();
      await requestAutosave('page-navigation', true);
    } catch (err) {
      console.warn('Page navigation autosave failed:', err);
    } finally {
      currentPageIndex = Math.max(0, Math.min(pages.length - 1, currentPageIndex + dir));
      renderSelectedPage();
    }
  }

  async function toggleEditMode() {
    if (isEditModeSaving) {
      return;
    }

    if (!editMode) {
      editMode = true;
      applyEditMode(true);
      refreshModuleValidationState();
      return;
    }

    isEditModeSaving = true;
    try {
      await saveCurrentPageChanges({
        syncToDatabase: false,
        enforceModuleValidation: false,
        requireNameCheck: false,
        source: 'validation_save_changes',
      });
      await saveValidationSnapshot(getSelectedRecord(), 'validation_save_changes');
      editMode = false;
      applyEditMode(false);
      refreshModuleValidationState();
    } catch (err) {
      console.error('Save changes failed:', err);
      alert('Save Changes a echoue. La page va rester editable pour que tu ne perdes rien.');
    } finally {
      isEditModeSaving = false;
    }
  }

  function setupActions() {
    var prevPageBtn = document.getElementById('prevPageBtn');
    var nextPageBtn = document.getElementById('nextPageBtn');
    var validateBtn = document.querySelector('.btn-validate');
    var rejectBtn = document.querySelector('.btn-reject');

    if (prevPageBtn) {
      prevPageBtn.addEventListener('click', function (evt) {
        evt.preventDefault();
        changePage(-1);
      });
    }

    if (nextPageBtn) {
      nextPageBtn.addEventListener('click', function (evt) {
        evt.preventDefault();
        changePage(1);
      });
    }

    if (validateBtn) {
      validateBtn.addEventListener('click', function () {
        saveValidatedStudents();
      });
    }

    if (rejectBtn) {
      rejectBtn.addEventListener('click', async function (evt) {
        evt.preventDefault();
        await rejectCurrentRecord();
      });
    }

    if (addStudentBtn) {
      addStudentBtn.addEventListener('click', function (evt) {
        evt.preventDefault();
        addStudentRows();
      });
    }

    if (setStudentsPageBtn) {
      setStudentsPageBtn.addEventListener('click', function (evt) {
        evt.preventDefault();
        setCurrentPageAsStudents();
      });
    }

    if (setMatieresPageBtn) {
      setMatieresPageBtn.addEventListener('click', function (evt) {
        evt.preventDefault();
        setCurrentPageAsMatieres();
      });
    }

    if (setResultatsPageBtn) {
      setResultatsPageBtn.addEventListener('click', function (evt) {
        evt.preventDefault();
        setCurrentPageAsResultats();
      });
    }

    if (removeStudentBtn) {
      removeStudentBtn.addEventListener('click', function (evt) {
        evt.preventDefault();
        removeStudentRows();
      });
    }

    if (addModuleBtn) {
      addModuleBtn.addEventListener('click', function (evt) {
        evt.preventDefault();
        addModuleColumn();
      });
    }

    if (removeModuleBtn) {
      removeModuleBtn.addEventListener('click', function (evt) {
        evt.preventDefault();
        removeModuleColumn();
      });
    }

    if (removeMatiereBtn) {
      removeMatiereBtn.addEventListener('click', function (evt) {
        evt.preventDefault();
        removeMatiereRow();
      });
    }

    if (addMatiereBtn) {
      addMatiereBtn.addEventListener('click', function (evt) {
        evt.preventDefault();
        addMatiereRow();
      });
    }

    if (editBtn) {
      editBtn.addEventListener('click', function (evt) {
        evt.preventDefault();
        toggleEditMode();
      });
    }

    window.addEventListener('resize', syncTableActionsWidth);

  function onValidationEditableInput(evt) {
      var rawTarget = evt && evt.target ? evt.target : null;
      var target = getEditableTableCellFromTarget(rawTarget) || rawTarget;
      var field = target && target.dataset ? String(target.dataset.field || '') : '';
      if (target && target.dataset && target.dataset.editable === '1') {
        target.dataset.valueSource = 'manual';
      }
      if (target && isStudentNameField(field)) {
        requestLiveStudentNameValidation(target, false);
      }
      persistCurrentPageEditsLocally();
      refreshModuleValidationState();
      requestAutosave('field-input', false);
    }

    function onValidationEditableFocusOut(evt) {
      var rawTarget = evt && evt.target ? evt.target : null;
      var target = getEditableTableCellFromTarget(rawTarget) || rawTarget;
      if (!target || !target.dataset || target.dataset.editable !== '1') {
        return;
      }
      var field = String(target.dataset.field || '');
      if (!field) {
        return;
      }
      if (isStudentNameField(field)) {
        requestLiveStudentNameValidation(target, true);
      }
      persistCurrentPageEditsLocally();
      refreshModuleValidationState();
      requestAutosave('field-blur', true);
    }

    if (tableBody) {
      tableBody.addEventListener('input', onValidationEditableInput);
      tableBody.addEventListener('focusout', onValidationEditableFocusOut);
      tableBody.addEventListener('keydown', handleTableArrowNavigation);
    }
    if (tableHead) {
      tableHead.addEventListener('input', onValidationEditableInput);
      tableHead.addEventListener('focusout', onValidationEditableFocusOut);
      tableHead.addEventListener('dragstart', onModuleHeaderDragStart);
      tableHead.addEventListener('dragover', onModuleHeaderDragOver);
      tableHead.addEventListener('drop', onModuleHeaderDrop);
      tableHead.addEventListener('dragend', onModuleHeaderDragEnd);
    }

    [metaYear, metaLevel, metaSpec, metaTitle].forEach(function (el) {
      if (!el) {
        return;
      }
      el.addEventListener('input', function () {
        syncSharedMetaFromInputsToRecord();
        requestAutosave('meta-input', false);
      });
    });
  }

  function setupQueueScroll() {
    if (!queueList || !queueList.parentElement) {
      return;
    }
    var queueScroll = queueList.parentElement;

    queueScroll.addEventListener('wheel', function (evt) {
      var canScroll = queueScroll.scrollHeight > queueScroll.clientHeight;
      if (!canScroll) {
        return;
      }
      evt.preventDefault();
      evt.stopPropagation();
      queueScroll.scrollTop += evt.deltaY;
    }, { passive: false });
  }

  function setupRouteLeaveAutosave() {
    var links = Array.prototype.slice.call(document.querySelectorAll('a[href]'));
    links.forEach(function (link) {
      link.addEventListener('click', async function (evt) {
        if (evt.defaultPrevented) {
          return;
        }
        if (evt.button !== 0 || evt.metaKey || evt.ctrlKey || evt.shiftKey || evt.altKey) {
          return;
        }
        var href = link.getAttribute('href');
        if (!href || href[0] === '#' || /^javascript:/i.test(href)) {
          return;
        }
        evt.preventDefault();
        try {
          syncCurrentPageDataToRecord({ allowEmptyStudents: true });
          saveCurrentRecordLocally();
          await requestAutosave('route-leave', true);
        } catch (_err) {
          // Keep navigation working even if save fails.
        }
        window.location.href = href;
      });
    });
  }

  async function init() {
    window.addEventListener('beforeunload', function () {
      syncCurrentPageDataToRecord({ allowEmptyStudents: true });
      saveCurrentRecordLocally();
    });

    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'hidden') {
        syncCurrentPageDataToRecord({ allowEmptyStudents: true });
        saveCurrentRecordLocally();
        requestAutosave('visibility-hidden', true);
      }
    });

    document.addEventListener('click', closeActiveSuggestionDropdown);
    if (previewCard) {
      previewCard.addEventListener('wheel', function (evt) {
        if (!previewHasImage) {
          return;
        }
        evt.preventDefault();
        if (evt.ctrlKey) {
          adjustPreviewZoom(evt.deltaY < 0 ? 0.1 : -0.1);
          return;
        }
        panPreview(-evt.deltaX, -evt.deltaY);
      }, { passive: false });

      previewCard.addEventListener('mousedown', function (evt) {
        if (!previewHasImage || previewZoom <= 1) {
          return;
        }
        previewDragging = true;
        previewSuppressClick = false;
        previewDragStartX = evt.clientX;
        previewDragStartY = evt.clientY;
        updatePreviewZoomDisplay();
      });

      previewCard.addEventListener('click', function () {
        if (previewSuppressClick) {
          previewSuppressClick = false;
          return;
        }
        openPreviewModal();
      });

      document.addEventListener('mousemove', function (evt) {
        if (!previewDragging) {
          return;
        }
        var dx = evt.clientX - previewDragStartX;
        var dy = evt.clientY - previewDragStartY;
        if (Math.abs(dx) > 1 || Math.abs(dy) > 1) {
          previewSuppressClick = true;
        }
        previewDragStartX = evt.clientX;
        previewDragStartY = evt.clientY;
        panPreview(dx, dy);
      });

      document.addEventListener('mouseup', function () {
        if (!previewDragging) {
          return;
        }
        previewDragging = false;
        updatePreviewZoomDisplay();
      });
    }

    if (previewModal) {
      previewModal.addEventListener('click', function (evt) {
        if (evt.target === previewModal) {
          closePreviewModal();
        }
      });
    }

    if (previewModalClose) {
      previewModalClose.addEventListener('click', function () {
        closePreviewModal();
      });
    }

    document.addEventListener('keydown', function (evt) {
      if (evt.key === 'Escape' && previewModalOpen) {
        closePreviewModal();
      }
    });
    setDate();
    setupSidebar();
    syncSidebarActiveByPath();
    setupActions();
    setupQueueScroll();
    setupRouteLeaveAutosave();
    await loadRecords();
    applyRecordSelectionFromQuery();
    renderQueue();
  }

  window.changePage = changePage;
  window.toggleEditMode = toggleEditMode;
  window.setActive = setActive;
  window.adjustPreviewZoom = adjustPreviewZoom;
  window.resetPreviewZoom = resetPreviewZoom;
  window.rotatePreview = rotatePreview;
  window.resetPreviewRotation = resetPreviewRotation;

  init();
})();
