/* Database page wired to the real backend API. */

var dbData = {
  spec: [],
  mod: [],
  validated: [],
  activeTab: 'spec',
  filters: {
    spec: { diploma: '', q: '' },
    mod: { period: '', linkedOnly: false, q: '' },
    validated: { q: '' }
  },
  browser: {
    tables: [],
    tableQuery: '',
    selectedTable: '',
    selectedTablePrimaryKey: [],
    columns: [],
    rows: [],
    page: 1,
    pageSize: 25,
    totalPages: 0,
    totalCount: 0,
    query: '',
    sortBy: '',
    sortDir: 'asc',
    selectionMode: false,
    selectedRows: {}
  }
};

var browserSearchTimer = null;

var API_BASE_URL = resolveApiBaseUrl();

function resolveApiBaseUrl() {
  var configured = '';

  if (typeof window !== 'undefined' && typeof window.__API_BASE_URL === 'string') {
    configured = window.__API_BASE_URL.trim();
  }

  if (!configured && typeof window !== 'undefined' && window.localStorage) {
    try {
      configured = (window.localStorage.getItem('apiBaseUrl') || '').trim();
    } catch (_error) {
      configured = '';
    }
  }

  if (configured) {
    return configured.replace(/\/$/, '');
  }

  if (
    typeof window !== 'undefined' &&
    window.location &&
    /^https?:$/i.test(window.location.protocol) &&
    (window.location.port === '8000' || window.location.port === '')
  ) {
    return window.location.origin.replace(/\/$/, '');
  }

  return 'http://127.0.0.1:8000';
}

function buildApiUrl(path) {
  if (/^https?:\/\//i.test(path)) {
    return path;
  }

  if (!API_BASE_URL) {
    return path;
  }

  return API_BASE_URL + path;
}

function apiFetch(url, options) {
  return fetch(buildApiUrl(url), options).then(function(response) {
    return response.json().catch(function() { return {}; }).then(function(payload) {
      if (!response.ok) {
        throw new Error(payload.detail || payload.message || 'Request failed');
      }
      return payload;
    });
  });
}

function getFilteredSpec() {
  var q = (dbData.filters.spec.q || '').toLowerCase().trim();
  var diploma = dbData.filters.spec.diploma;
  return dbData.spec.filter(function(item) {
    var matchesQuery = !q ||
      item.code.toLowerCase().includes(q) ||
      item.title.toLowerCase().includes(q) ||
      item.diploma_label.toLowerCase().includes(q);
    var matchesDiploma = !diploma || item.diploma_label === diploma;
    return matchesQuery && matchesDiploma;
  });
}

function getFilteredMod() {
  var q = (dbData.filters.mod.q || '').toLowerCase().trim();
  var period = dbData.filters.mod.period;
  var linkedOnly = !!dbData.filters.mod.linkedOnly;
  return dbData.mod.filter(function(item) {
    var haystack = [
      item.code,
      item.title,
      item.periods_label
    ].join(' ').toLowerCase();
    var matchesQuery = !q || haystack.includes(q);
    var matchesPeriod = !period || item.periods.indexOf(period) !== -1;
    var matchesLinked = !linkedOnly || item.module_count > 0;
    return matchesQuery && matchesPeriod && matchesLinked;
  });
}

function getFilteredValidated() {
  var q = (dbData.filters.validated.q || '').toLowerCase().trim();
  if (!q) return dbData.validated.slice();

  return dbData.validated.filter(function(item) {
    var sharedMeta = item.shared_meta || {};
    var haystack = [
      item.file_name || '',
      sharedMeta.spec || '',
      sharedMeta.title || '',
      sharedMeta.level || '',
      sharedMeta.year || '',
      item.status || ''
    ].join(' ').toLowerCase();
    return haystack.includes(q);
  });
}

function switchTab(tab) {
  dbData.activeTab = tab;
  document.getElementById('panelSpec').style.display = tab === 'spec' ? 'block' : 'none';
  document.getElementById('panelMod').style.display = tab === 'mod' ? 'block' : 'none';
  document.getElementById('panelValidated').style.display = tab === 'validated' ? 'block' : 'none';
  document.getElementById('panelBrowser').style.display = tab === 'browser' ? 'block' : 'none';
  document.getElementById('tabSpec').classList.toggle('active', tab === 'spec');
  document.getElementById('tabMod').classList.toggle('active', tab === 'mod');
  document.getElementById('tabValidated').classList.toggle('active', tab === 'validated');
  document.getElementById('tabBrowser').classList.toggle('active', tab === 'browser');

  if (tab !== 'browser') {
    resetBrowserSelection(false);
  }

  if (tab === 'validated' && !dbData.validated.length) {
    loadValidatedRecords();
  }

  if (tab === 'browser' && !dbData.browser.tables.length) {
    loadBrowserTables();
  }
}

function renderSpec(data) {
  var tbody = document.getElementById('specTbody');
  if (!tbody) return;

  if (!data.length) {
    tbody.innerHTML = '<tr><td colspan="5"><div class="db-empty">No programmes found in the database.</div></td></tr>';
    return;
  }

  tbody.innerHTML = data.map(function(item) {
    var encodedId = encodeURIComponent(String(item.id || ''));
    return '<tr>' +
      '<td class="td-code">' + escapeHtml(item.code) + '</td>' +
      '<td class="td-name">' + escapeHtml(item.title) + '</td>' +
      '<td class="td-diploma">' + escapeHtml(item.diploma_label) + '</td>' +
      '<td class="td-cap">' + item.periods_count + ' periods / ' + item.formations_count + ' formations</td>' +
      '<td class="td-actions">' +
        '<button class="action-edit" onclick="openEditModal(\'spec\',decodeURIComponent(\'' + encodedId + '\'))" title="Edit">' +
          editIcon() +
        '</button>' +
        '<button class="action-del" onclick="confirmDelete(decodeURIComponent(\'' + encodedId + '\'),\'spec\')" title="Delete">' +
          deleteIcon() +
        '</button>' +
      '</td>' +
    '</tr>';
  }).join('');
}

function renderMod(data) {
  var tbody = document.getElementById('modTbody');
  if (!tbody) return;

  if (!data.length) {
    tbody.innerHTML = '<tr><td colspan="6"><div class="db-empty">No matieres found in the database.</div></td></tr>';
    return;
  }

  tbody.innerHTML = data.map(function(item) {
    var encodedId = encodeURIComponent(String(item.id || ''));
    return '<tr>' +
      '<td class="subject">' + escapeHtml(item.code) + '</td>' +
      '<td>' + escapeHtml(item.title) + '</td>' +
      '<td>' + escapeHtml(String(item.coefficient)) + '</td>' +
      '<td>' + escapeHtml(item.periods_label) + '</td>' +
      '<td>' + item.module_count + '</td>' +
      '<td class="td-actions">' +
        '<button class="action-edit" onclick="openEditModal(\'mod\',decodeURIComponent(\'' + encodedId + '\'))" title="Edit">' +
          editIcon() +
        '</button>' +
        '<button class="action-del" onclick="confirmDelete(decodeURIComponent(\'' + encodedId + '\'),\'mod\')" title="Delete">' +
          deleteIcon() +
        '</button>' +
      '</td>' +
    '</tr>';
  }).join('');
}

function renderValidated(data) {
  var tbody = document.getElementById('validatedTbody');
  if (!tbody) return;

  if (!data.length) {
    tbody.innerHTML = '<tr><td colspan="6"><div class="db-empty">No validated PDF records found.</div></td></tr>';
    return;
  }

  tbody.innerHTML = data.map(function(item) {
    var sharedMeta = item.shared_meta || {};
    var encodedId = encodeURIComponent(String(item.id || ''));
    var statusLabel = escapeHtml(String(item.status || 'unknown'));
    var pageSummary = String(item.ok_pages || 0) + '/' + String(item.total_pages || 0);

    return '<tr>' +
      '<td class="td-name">' + escapeHtml(item.file_name || '-') + '</td>' +
      '<td>' + escapeHtml(sharedMeta.spec || '-') + '</td>' +
      '<td>' + escapeHtml(sharedMeta.year || '-') + '</td>' +
      '<td>' + escapeHtml(pageSummary) + '</td>' +
      '<td>' + statusLabel + '</td>' +
      '<td class="td-actions">' +
        '<button class="action-edit" onclick="openValidationEditModal(decodeURIComponent(\'' + encodedId + '\'))" title="Modify">' +
          editIcon() +
        '</button>' +
        '<button class="action-del" onclick="confirmDeleteValidationRecord(decodeURIComponent(\'' + encodedId + '\'))" title="Delete">' +
          deleteIcon() +
        '</button>' +
      '</td>' +
    '</tr>';
  }).join('');
}

function filterTable(type) {
  if (type === 'spec') {
    dbData.filters.spec.q = document.getElementById('specSearch').value || '';
    renderSpec(getFilteredSpec());
    return;
  }

  dbData.filters.mod.q = document.getElementById('modSearch').value || '';
  renderMod(getFilteredMod());
}

function filterValidatedRecords() {
  dbData.filters.validated.q = (document.getElementById('validatedSearch').value || '').trim();
  renderValidated(getFilteredValidated());
}

function openAddModal(type) {
  var isSpec = type === 'spec';
  var html = modalHeader(isSpec ? 'Add Programme' : 'Add Matiere');

  if (isSpec) {
    html += '' +
      '<div class="db-form-group"><label>Code</label><input id="fm_code" type="text" placeholder="e.g. IH" /></div>' +
      '<div class="db-form-group"><label>Title</label><input id="fm_title" type="text" placeholder="Programme title" /></div>' +
      '<div class="db-form-group"><label>Diploma</label><select id="fm_doctorat"><option value="0">Ingenieur</option><option value="1">Doctorat</option></select></div>';
  } else {
    html += '' +
      '<div class="db-form-group"><label>Code</label><input id="fm_code" type="text" placeholder="e.g. BDD101" /></div>' +
      '<div class="db-form-group"><label>Title</label><input id="fm_title" type="text" placeholder="Matiere title" /></div>' +
      '<div class="db-form-group"><label>Coefficient</label><input id="fm_coefficient" type="number" step="0.5" min="0.5" placeholder="e.g. 3" /></div>';
  }

  html += '' +
    '<div class="db-modal-btns">' +
      '<button class="db-modal-cancel" onclick="closeModal()">Cancel</button>' +
      '<button class="db-modal-save" onclick="saveAdd(\'' + type + '\')">Save</button>' +
    '</div>';

  openModal(html);
}

function openEditModal(type, itemId) {
  var item = findItem(type, itemId);
  if (!item) return;

  var isSpec = type === 'spec';
  var html = modalHeader(isSpec ? 'Edit Programme' : 'Edit Matiere');

  if (isSpec) {
    html += '' +
      '<div class="db-form-group"><label>Code</label><input id="fm_code" type="text" value="' + escapeAttr(item.code) + '" /></div>' +
      '<div class="db-form-group"><label>Title</label><input id="fm_title" type="text" value="' + escapeAttr(item.title) + '" /></div>' +
      '<div class="db-form-group"><label>Diploma</label><select id="fm_doctorat">' +
        '<option value="0"' + (!item.doctorat ? ' selected' : '') + '>Ingenieur</option>' +
        '<option value="1"' + (item.doctorat ? ' selected' : '') + '>Doctorat</option>' +
      '</select></div>';
  } else {
    html += '' +
      '<div class="db-form-group"><label>Code</label><input id="fm_code" type="text" value="' + escapeAttr(item.code) + '" /></div>' +
      '<div class="db-form-group"><label>Title</label><input id="fm_title" type="text" value="' + escapeAttr(item.title) + '" /></div>' +
      '<div class="db-form-group"><label>Coefficient</label><input id="fm_coefficient" type="number" step="0.5" min="0.5" value="' + escapeAttr(String(item.coefficient)) + '" /></div>';
  }

  html += '' +
    '<div class="db-modal-btns">' +
      '<button class="db-modal-cancel" onclick="closeModal()">Cancel</button>' +
      '<button class="db-modal-save" onclick="saveEdit(\'' + type + '\',\'' + escapeAttr(String(itemId || '')) + '\')">Update</button>' +
    '</div>';

  openModal(html);
}

function saveAdd(type) {
  var payload = buildPayload(type);
  var endpoint = type === 'spec' ? '/database/programmes' : '/database/matieres';

  apiFetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  }).then(function() {
    closeModal();
    showToast('Entry added successfully.');
    refreshData(type);
  }).catch(function(error) {
    showToast(error.message || 'Unable to add entry.');
  });
}

function saveEdit(type, itemId) {
  var payload = buildPayload(type);
  var existing = findItem(type, itemId);
  if (existing) {
    if (!payload.code) payload.code = String(existing.code || '').trim().toUpperCase();
    if (!payload.title) payload.title = String(existing.title || '').trim();
    if (type === 'spec') {
      if (typeof payload.doctorat !== 'boolean') payload.doctorat = !!existing.doctorat;
    } else {
      if (!Number.isFinite(payload.coefficient) || payload.coefficient <= 0) {
        var fallbackCoef = Number(existing.coefficient);
        payload.coefficient = Number.isFinite(fallbackCoef) ? fallbackCoef : 0;
      }
    }
  }
  var safeId = encodeURIComponent(String(itemId || '').trim());
  var endpoint = type === 'spec'
    ? '/database/programmes/' + safeId
    : '/database/matieres/' + safeId;

  apiFetch(endpoint, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  }).then(function() {
    closeModal();
    showToast('Entry updated successfully.');
    refreshData(type);
  }).catch(function(error) {
    showToast(error.message || 'Unable to update entry.');
  });
}

function confirmDelete(itemId, type) {
  var item = findItem(type, itemId);
  if (!item) return;
  var label = type === 'spec' ? item.title : item.code + ' - ' + item.title;
  if (!window.confirm('Delete "' + label + '" from the database?')) return;

  var safeId = encodeURIComponent(String(itemId || '').trim());
  var endpoint = type === 'spec'
    ? '/database/programmes/' + safeId
    : '/database/matieres/' + safeId;

  apiFetch(endpoint, { method: 'DELETE' }).then(function() {
    showToast('Entry deleted.');
    refreshData(type);
  }).catch(function(error) {
    showToast(error.message || 'Unable to delete entry.');
  });
}

function findValidatedRecord(recordId) {
  var target = String(recordId || '');
  for (var i = 0; i < dbData.validated.length; i += 1) {
    if (String(dbData.validated[i].id || '') === target) return dbData.validated[i];
  }
  return null;
}

function openValidationEditModal(recordId) {
  var record = findValidatedRecord(recordId);
  if (!record) return;

  var meta = record.shared_meta || {};
  var html = modalHeader('Modify Validated PDF');
  html += '' +
    '<div class="db-form-group"><label>File Name</label><input id="vr_file_name" type="text" value="' + escapeAttr(String(record.file_name || '')) + '" /></div>' +
    '<div class="db-form-group"><label>Specialization</label><input id="vr_spec" type="text" value="' + escapeAttr(String(meta.spec || '')) + '" /></div>' +
    '<div class="db-form-group"><label>Title</label><input id="vr_title" type="text" value="' + escapeAttr(String(meta.title || '')) + '" /></div>' +
    '<div class="db-form-group"><label>Level</label><input id="vr_level" type="text" value="' + escapeAttr(String(meta.level || '')) + '" /></div>' +
    '<div class="db-form-group"><label>Academic Year</label><input id="vr_year" type="text" value="' + escapeAttr(String(meta.year || '')) + '" /></div>' +
    '<div class="db-modal-btns">' +
      '<button class="db-modal-cancel" onclick="closeModal()">Cancel</button>' +
      '<button class="db-modal-save" onclick="saveValidationRecordEdits(\'' + escapeAttr(String(recordId || '')) + '\')">Validate and Save</button>' +
    '</div>';
  openModal(html);
}

function saveValidationRecordEdits(recordId) {
  var original = findValidatedRecord(recordId);
  if (!original) {
    showToast('Validated record not found.');
    return;
  }

  var updated = JSON.parse(JSON.stringify(original));
  updated.file_name = (document.getElementById('vr_file_name').value || '').trim() || updated.file_name;
  if (!updated.shared_meta || typeof updated.shared_meta !== 'object') {
    updated.shared_meta = {};
  }
  updated.shared_meta.spec = (document.getElementById('vr_spec').value || '').trim();
  updated.shared_meta.title = (document.getElementById('vr_title').value || '').trim();
  updated.shared_meta.level = (document.getElementById('vr_level').value || '').trim();
  updated.shared_meta.year = (document.getElementById('vr_year').value || '').trim();

  apiFetch('/verify/validation-record/save', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      record_id: String(recordId || ''),
      source: 'validation_submit',
      record: updated
    })
  }).then(function(payload) {
    closeModal();
    if (payload && payload.db_sync_status && payload.db_sync_status !== 'ok') {
      showToast('Record updated, but DB sync reported an issue.');
    } else {
      showToast('Validated record updated and synced.');
    }
    loadValidatedRecords();
  }).catch(function(error) {
    showToast(error.message || 'Unable to update validated record.');
  });
}

function confirmDeleteValidationRecord(recordId) {
  var record = findValidatedRecord(recordId);
  if (!record) return;
  var label = String(record.file_name || record.id || 'this record');
  if (!window.confirm('Delete validated record "' + label + '" and remove related DB data for this year/spec?')) {
    return;
  }

  var endpoint = '/extract/completed/' + encodeURIComponent(String(recordId || '')) + '?purge_db=true';
  apiFetch(endpoint, { method: 'DELETE' }).then(function(payload) {
    if (payload && payload.db_cleanup_status === 'failed') {
      showToast('Record deleted, but DB cleanup failed.');
    } else {
      showToast('Validated record and related DB data deleted.');
    }
    loadValidatedRecords();
  }).catch(function(error) {
    showToast(error.message || 'Unable to delete validated record.');
  });
}

function openFilterModal() {
  if (dbData.activeTab === 'spec') {
    openFilterSpec();
  } else if (dbData.activeTab === 'mod') {
    openFilterMod();
  }
}

function openFilterSpec() {
  var html = modalHeader('Filter Programmes') +
    '<div class="db-form-group"><label>Diploma</label><select id="ff_diploma">' +
      '<option value="">All</option>' +
      '<option value="Ingenieur"' + (dbData.filters.spec.diploma === 'Ingenieur' ? ' selected' : '') + '>Ingenieur</option>' +
      '<option value="Doctorat"' + (dbData.filters.spec.diploma === 'Doctorat' ? ' selected' : '') + '>Doctorat</option>' +
    '</select></div>' +
    '<div class="db-modal-btns">' +
      '<button class="db-modal-cancel" onclick="resetFilter(\'spec\')">Reset</button>' +
      '<button class="db-modal-save" onclick="applyFilterSpec()">Apply</button>' +
    '</div>';
  openModal(html);
}

function applyFilterSpec() {
  dbData.filters.spec.diploma = document.getElementById('ff_diploma').value || '';
  renderSpec(getFilteredSpec());
  closeModal();
}

function openFilterMod() {
  var periods = [];
  dbData.mod.forEach(function(item) {
    item.periods.forEach(function(period) {
      if (periods.indexOf(period) === -1) periods.push(period);
    });
  });
  periods.sort();

  var html = modalHeader('Filter Matieres') +
    '<div class="db-form-group"><label>Periode</label><select id="ff_period">' +
      '<option value="">All</option>' +
      periods.map(function(period) {
        return '<option value="' + escapeAttr(period) + '"' +
          (dbData.filters.mod.period === period ? ' selected' : '') +
          '>' + escapeHtml(period) + '</option>';
      }).join('') +
    '</select></div>' +
    '<div class="db-form-group"><label>Links</label><select id="ff_linked">' +
      '<option value="0"' + (!dbData.filters.mod.linkedOnly ? ' selected' : '') + '>All matieres</option>' +
      '<option value="1"' + (dbData.filters.mod.linkedOnly ? ' selected' : '') + '>Only linked to modules</option>' +
    '</select></div>' +
    '<div class="db-modal-btns">' +
      '<button class="db-modal-cancel" onclick="resetFilter(\'mod\')">Reset</button>' +
      '<button class="db-modal-save" onclick="applyFilterMod()">Apply</button>' +
    '</div>';
  openModal(html);
}

function applyFilterMod() {
  dbData.filters.mod.period = document.getElementById('ff_period').value || '';
  dbData.filters.mod.linkedOnly = document.getElementById('ff_linked').value === '1';
  renderMod(getFilteredMod());
  closeModal();
}

function resetFilter(type) {
  if (type === 'spec') {
    dbData.filters.spec.diploma = '';
    renderSpec(getFilteredSpec());
  } else {
    dbData.filters.mod.period = '';
    dbData.filters.mod.linkedOnly = false;
    renderMod(getFilteredMod());
  }
  closeModal();
}

function refreshData(type) {
  if (type === 'spec') {
    return loadProgrammes();
  }

  if (type === 'mod') {
    return loadMatieres();
  }

  if (type === 'validated') {
    return loadValidatedRecords();
  }

  return loadBrowserRows();
}

function loadProgrammes() {
  return apiFetch('/database/programmes').then(function(payload) {
    dbData.spec = payload.items || [];
    renderSpec(getFilteredSpec());
  }).catch(function(error) {
    renderSpec([]);
    showToast(error.message || 'Unable to load programmes.');
  });
}

function loadMatieres() {
  return apiFetch('/database/matieres').then(function(payload) {
    dbData.mod = payload.items || [];
    renderMod(getFilteredMod());
  }).catch(function(error) {
    renderMod([]);
    showToast(error.message || 'Unable to load matieres.');
  });
}

function loadValidatedRecords() {
  var tbody = document.getElementById('validatedTbody');
  if (tbody) {
    tbody.innerHTML = '<tr><td colspan="6"><div class="db-empty">Loading validated files...</div></td></tr>';
  }

  return apiFetch('/extract/completed?limit=200').then(function(payload) {
    dbData.validated = payload.records || [];
    renderValidated(getFilteredValidated());
  }).catch(function(error) {
    dbData.validated = [];
    renderValidated([]);
    showToast(error.message || 'Unable to load validated files.');
  });
}

function loadBrowserTables() {
  var listNode = document.getElementById('dbTableList');
  if (listNode) {
    listNode.innerHTML = '<div class="db-empty">Loading tables...</div>';
  }

  return apiFetch('/database/tables').then(function(payload) {
    dbData.browser.tables = payload.items || [];
    renderBrowserTables();

    if (!dbData.browser.tables.length) {
      dbData.browser.selectedTable = '';
      dbData.browser.selectedTablePrimaryKey = [];
      dbData.browser.columns = [];
      dbData.browser.rows = [];
      dbData.browser.totalPages = 0;
      dbData.browser.totalCount = 0;
      resetBrowserSelection(false);
      renderBrowserRows();
      return;
    }

    var selectedStillExists = dbData.browser.tables.some(function(item) {
      return item.name === dbData.browser.selectedTable;
    });

    if (!selectedStillExists) {
      dbData.browser.selectedTable = dbData.browser.tables[0].name;
      dbData.browser.page = 1;
    }

    loadBrowserRows();
  }).catch(function(error) {
    if (listNode) {
      listNode.innerHTML = '<div class="db-empty">Unable to load tables.</div>';
    }
    showToast(error.message || 'Unable to load database tables.');
  });
}

function filterBrowserTables() {
  var input = document.getElementById('dbTableSearch');
  dbData.browser.tableQuery = (input && input.value ? input.value : '').toLowerCase().trim();
  renderBrowserTables();
}

function renderBrowserTables() {
  var listNode = document.getElementById('dbTableList');
  if (!listNode) return;

  var q = dbData.browser.tableQuery;
  var items = dbData.browser.tables.filter(function(item) {
    return !q || item.name.toLowerCase().includes(q);
  });

  if (!items.length) {
    listNode.innerHTML = '<div class="db-empty">No tables match your search.</div>';
    return;
  }

  listNode.innerHTML = items.map(function(item) {
    var selected = item.name === dbData.browser.selectedTable;
    var encodedName = encodeURIComponent(item.name);
    return '<button class="db-table-item' + (selected ? ' active' : '') + '" onclick="selectBrowserTable(decodeURIComponent(\'' + encodedName + '\'))">' +
      '<span class="db-table-item-name">' + escapeHtml(item.name) + '</span>' +
      '<span class="db-table-item-count">' + (item.row_count || 0) + '</span>' +
    '</button>';
  }).join('');
}

function resetBrowserSelection(keepMode) {
  dbData.browser.selectedRows = {};
  if (!keepMode) {
    dbData.browser.selectionMode = false;
  }
  updateBrowserSelectionActions();
}

function updateBrowserSelectionActions() {
  var selectBtn = document.getElementById('dbBrowserSelectBtn');
  var deleteBtn = document.getElementById('dbBrowserDeleteBtn');
  if (!selectBtn || !deleteBtn) return;

  var selectedCount = Object.keys(dbData.browser.selectedRows || {}).length;
  if (dbData.browser.selectionMode) {
    selectBtn.style.display = 'inline-flex';
    selectBtn.textContent = 'Unselect';
    selectBtn.onclick = exitBrowserSelectionMode;
    deleteBtn.style.display = 'inline-flex';
    deleteBtn.textContent = 'Delete (' + selectedCount + ')';
    deleteBtn.disabled = selectedCount === 0;
  } else {
    selectBtn.style.display = 'inline-flex';
    selectBtn.textContent = 'Select';
    selectBtn.onclick = enterBrowserSelectionMode;
    deleteBtn.style.display = 'none';
    deleteBtn.disabled = true;
  }
}

function enterBrowserSelectionMode() {
  if (!dbData.browser.rows.length) return;
  dbData.browser.selectionMode = true;
  dbData.browser.selectedRows = {};
  updateBrowserSelectionActions();
  renderBrowserRows();
}

function exitBrowserSelectionMode() {
  resetBrowserSelection(false);
  renderBrowserRows();
}

function getBrowserRowKey(row, rowIndex) {
  var pkColumns = dbData.browser.selectedTablePrimaryKey || [];
  if (pkColumns.length) {
    var pkValues = pkColumns.map(function(pkColumn) {
      return row[pkColumn];
    });
    if (pkValues.every(function(value) { return value !== null && typeof value !== 'undefined'; })) {
      return JSON.stringify(pkValues);
    }
  }

  if (typeof row.id !== 'undefined' && row.id !== null) {
    return 'id:' + String(row.id);
  }

  return 'idx:' + String(rowIndex);
}

function toggleBrowserRowSelection(key, checked) {
  if (!dbData.browser.selectionMode) return;

  if (checked) {
    for (var i = 0; i < dbData.browser.rows.length; i += 1) {
      var candidate = dbData.browser.rows[i];
      if (getBrowserRowKey(candidate, i) === key) {
        dbData.browser.selectedRows[key] = candidate;
        break;
      }
    }
  } else {
    delete dbData.browser.selectedRows[key];
  }

  updateBrowserSelectionActions();
  renderBrowserRows();
}

function toggleBrowserSelectAll(checked) {
  if (!dbData.browser.selectionMode) return;

  if (!checked) {
    dbData.browser.selectedRows = {};
    updateBrowserSelectionActions();
    renderBrowserRows();
    return;
  }

  var nextSelected = {};
  dbData.browser.rows.forEach(function(row, index) {
    var key = getBrowserRowKey(row, index);
    nextSelected[key] = row;
  });
  dbData.browser.selectedRows = nextSelected;
  updateBrowserSelectionActions();
  renderBrowserRows();
}

function selectBrowserTable(tableName) {
  if (!tableName) return;
  dbData.browser.selectedTable = tableName;
  var selectedTableData = dbData.browser.tables.find(function(item) {
    return item.name === tableName;
  });
  dbData.browser.selectedTablePrimaryKey = selectedTableData && selectedTableData.primary_key
    ? selectedTableData.primary_key
    : [];
  dbData.browser.page = 1;
  dbData.browser.sortBy = '';
  dbData.browser.sortDir = 'asc';
  resetBrowserSelection(false);
  renderBrowserTables();
  loadBrowserRows();
}

function loadBrowserRows() {
  if (!dbData.browser.selectedTable) {
    renderBrowserRows();
    return Promise.resolve();
  }

  var params = new URLSearchParams();
  params.set('page', String(dbData.browser.page));
  params.set('page_size', String(dbData.browser.pageSize));
  if (dbData.browser.query) params.set('q', dbData.browser.query);
  if (dbData.browser.sortBy) {
    params.set('sort_by', dbData.browser.sortBy);
    params.set('sort_dir', dbData.browser.sortDir);
  }

  var endpoint = '/database/tables/' + encodeURIComponent(dbData.browser.selectedTable) + '/rows?' + params.toString();

  var bodyNode = document.getElementById('dbBrowserBody');
  if (bodyNode) {
    bodyNode.innerHTML = '<tr><td><div class="db-empty">Loading rows...</div></td></tr>';
  }

  return apiFetch(endpoint).then(function(payload) {
    dbData.browser.columns = payload.columns || [];
    dbData.browser.rows = payload.items || [];
    dbData.browser.page = payload.page || 1;
    dbData.browser.totalPages = payload.total_pages || 0;
    dbData.browser.totalCount = payload.count || 0;
    dbData.browser.sortBy = payload.sort_by || dbData.browser.sortBy;
    dbData.browser.sortDir = payload.sort_dir || dbData.browser.sortDir;
    resetBrowserSelection(true);
    updateBrowserSelectionActions();
    renderBrowserRows();
  }).catch(function(error) {
    dbData.browser.columns = [];
    dbData.browser.rows = [];
    dbData.browser.totalPages = 0;
    dbData.browser.totalCount = 0;
    resetBrowserSelection(true);
    updateBrowserSelectionActions();
    renderBrowserRows();
    showToast(error.message || 'Unable to load table rows.');
  });
}

function renderBrowserRows() {
  var head = document.getElementById('dbBrowserHead');
  var body = document.getElementById('dbBrowserBody');
  var title = document.getElementById('dbBrowserTitle');
  var meta = document.getElementById('dbBrowserMeta');
  var pageInfo = document.getElementById('dbPageInfo');
  var prevBtn = document.getElementById('dbPrevPageBtn');
  var nextBtn = document.getElementById('dbNextPageBtn');

  if (!head || !body || !title || !meta || !pageInfo || !prevBtn || !nextBtn) return;

  if (!dbData.browser.selectedTable) {
    title.textContent = 'Select a table';
    meta.textContent = 'Choose any table to browse live rows from the database.';
    head.innerHTML = '';
    body.innerHTML = '<tr><td><div class="db-empty">No table selected.</div></td></tr>';
    pageInfo.textContent = 'Page 0 / 0';
    prevBtn.disabled = true;
    nextBtn.disabled = true;
    updateBrowserSelectionActions();
    return;
  }

  title.textContent = dbData.browser.selectedTable;
  meta.textContent = dbData.browser.totalCount + ' rows • ' + dbData.browser.columns.length + ' columns';

  var columns = dbData.browser.columns;
  var selectedCount = Object.keys(dbData.browser.selectedRows || {}).length;
  var hasRows = dbData.browser.rows.length > 0;
  var allRowsSelected = hasRows && selectedCount === dbData.browser.rows.length;
  var headerCells = '';

  if (dbData.browser.selectionMode) {
    headerCells += '<th class="db-checkbox-col">' +
      '<input type="checkbox" class="db-row-check db-row-check-head"' + (allRowsSelected ? ' checked' : '') +
      ' onchange="toggleBrowserSelectAll(this.checked)" />' +
    '</th>';
  }

  headerCells += columns.map(function(column) {
    var encodedName = encodeURIComponent(column.name);
    var isActive = dbData.browser.sortBy === column.name;
    var arrow = isActive ? (dbData.browser.sortDir === 'asc' ? ' ▲' : ' ▼') : '';
    return '<th><button class="db-sort-btn' + (isActive ? ' active' : '') + '" onclick="setBrowserSort(decodeURIComponent(\'' + encodedName + '\'))">' +
      escapeHtml(column.name) + arrow +
    '</button></th>';
  }).join('');

  head.innerHTML = '<tr>' + headerCells + '</tr>';

  if (!dbData.browser.rows.length) {
    body.innerHTML = '<tr><td colspan="' + ((columns.length || 1) + (dbData.browser.selectionMode ? 1 : 0)) + '"><div class="db-empty">No rows found.</div></td></tr>';
  } else {
    body.innerHTML = dbData.browser.rows.map(function(row, rowIndex) {
      var rowKey = getBrowserRowKey(row, rowIndex);
      var encodedKey = encodeURIComponent(rowKey);
      var selected = !!dbData.browser.selectedRows[rowKey];
      var rowCells = '';

      if (dbData.browser.selectionMode) {
        rowCells += '<td class="db-checkbox-col">' +
          '<input type="checkbox" class="db-row-check"' + (selected ? ' checked' : '') +
          ' onchange="toggleBrowserRowSelection(decodeURIComponent(\'' + encodedKey + '\'), this.checked)" />' +
        '</td>';
      }

      rowCells += columns.map(function(column) {
        return '<td>' + formatBrowserCell(row[column.name]) + '</td>';
      }).join('');

      return '<tr class="' + (selected ? 'is-selected' : '') + '">' + rowCells + '</tr>';
    }).join('');
  }

  var currentPage = dbData.browser.totalPages ? dbData.browser.page : 0;
  pageInfo.textContent = 'Page ' + currentPage + ' / ' + dbData.browser.totalPages;
  prevBtn.disabled = dbData.browser.page <= 1;
  nextBtn.disabled = dbData.browser.totalPages === 0 || dbData.browser.page >= dbData.browser.totalPages;
  updateBrowserSelectionActions();
}

function setBrowserSort(columnName) {
  if (!columnName) return;

  if (dbData.browser.sortBy === columnName) {
    dbData.browser.sortDir = dbData.browser.sortDir === 'asc' ? 'desc' : 'asc';
  } else {
    dbData.browser.sortBy = columnName;
    dbData.browser.sortDir = 'asc';
  }

  dbData.browser.page = 1;
  resetBrowserSelection(true);
  loadBrowserRows();
}

function formatBrowserCell(value) {
  if (value === null || typeof value === 'undefined') {
    return '<span class="db-null">null</span>';
  }

  if (typeof value === 'object') {
    return escapeHtml(JSON.stringify(value));
  }

  return escapeHtml(String(value));
}

function onBrowserRowSearchInput() {
  if (browserSearchTimer) {
    clearTimeout(browserSearchTimer);
  }

  browserSearchTimer = setTimeout(function() {
    var input = document.getElementById('dbRowSearch');
    dbData.browser.query = (input && input.value ? input.value : '').trim();
    dbData.browser.page = 1;
    resetBrowserSelection(true);
    loadBrowserRows();
  }, 280);
}

function clearBrowserRowSearch() {
  var input = document.getElementById('dbRowSearch');
  if (input) input.value = '';
  dbData.browser.query = '';
  dbData.browser.page = 1;
  resetBrowserSelection(true);
  loadBrowserRows();
}

function dbBrowserPrevPage() {
  if (dbData.browser.page <= 1) return;
  dbData.browser.page -= 1;
  resetBrowserSelection(true);
  loadBrowserRows();
}

function dbBrowserNextPage() {
  if (dbData.browser.page >= dbData.browser.totalPages) return;
  dbData.browser.page += 1;
  resetBrowserSelection(true);
  loadBrowserRows();
}

function deleteSelectedBrowserRows() {
  var keys = Object.keys(dbData.browser.selectedRows || {});
  if (!keys.length) return;

  var table = dbData.browser.selectedTable;
  if (!table) return;

  if (!window.confirm('Delete ' + keys.length + ' selected row(s)?')) {
    return;
  }

  var normalized = table.toLowerCase();
  var rows = keys.map(function(key) {
    return dbData.browser.selectedRows[key];
  });

  var deletePromise;
  if (normalized === 'programme' || normalized === 'programmes') {
    deletePromise = Promise.all(rows.map(function(row) {
      if (typeof row.id === 'undefined' || row.id === null) {
        return Promise.reject(new Error('Selected rows are missing "id" for programme delete.'));
      }
      return apiFetch('/database/programmes/' + encodeURIComponent(row.id), { method: 'DELETE' });
    }));
  } else if (normalized === 'matiere' || normalized === 'matieres') {
    deletePromise = Promise.all(rows.map(function(row) {
      if (typeof row.id === 'undefined' || row.id === null) {
        return Promise.reject(new Error('Selected rows are missing "id" for matiere delete.'));
      }
      return apiFetch('/database/matieres/' + encodeURIComponent(row.id), { method: 'DELETE' });
    }));
  } else {
    deletePromise = apiFetch('/database/tables/' + encodeURIComponent(table) + '/rows?cascade=true', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: rows })
    });
  }

  deletePromise.then(function(payload) {
    var deletedCount = payload && typeof payload.deleted_count === 'number'
      ? payload.deleted_count
      : rows.length;
    showToast('Selected rows deleted (' + deletedCount + ').');
    exitBrowserSelectionMode();
    loadBrowserTables();
  }).catch(function(error) {
    showToast(error.message || 'Unable to delete selected rows.');
  });
}

function buildPayload(type) {
  if (type === 'spec') {
    return {
      code: (document.getElementById('fm_code').value || '').trim().toUpperCase(),
      title: (document.getElementById('fm_title').value || '').trim(),
      doctorat: document.getElementById('fm_doctorat').value === '1'
    };
  }

  return {
    code: (document.getElementById('fm_code').value || '').trim().toUpperCase(),
    title: (document.getElementById('fm_title').value || '').trim(),
    coefficient: parseFloat(document.getElementById('fm_coefficient').value || '0')
  };
}

function findItem(type, itemId) {
  var pool = type === 'spec' ? dbData.spec : dbData.mod;
  var target = String(itemId || '');
  for (var i = 0; i < pool.length; i += 1) {
    if (String(pool[i].id || '') === target) return pool[i];
  }
  return null;
}

function editIcon() {
  return '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#155DFC" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>';
}

function deleteIcon() {
  return '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#E7000B" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4a1 1 0 011-1h4a1 1 0 011 1v2"/></svg>';
}

function showToast(message) {
  var old = document.getElementById('dbToast');
  if (old) old.remove();
  var toast = document.createElement('div');
  toast.id = 'dbToast';
  toast.style.cssText = 'position:fixed;bottom:32px;right:32px;background:#02112a;color:#fff;padding:14px 22px;border-radius:12px;font-size:14px;font-weight:500;font-family:Inter,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,0.22);z-index:99999;opacity:0;transform:translateY(10px);transition:all .25s ease;';
  toast.textContent = message;
  document.body.appendChild(toast);
  requestAnimationFrame(function() {
    toast.style.opacity = '1';
    toast.style.transform = 'translateY(0)';
  });
  setTimeout(function() {
    toast.style.opacity = '0';
    toast.style.transform = 'translateY(10px)';
    setTimeout(function() {
      if (toast.parentNode) toast.remove();
    }, 300);
  }, 2600);
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeAttr(value) {
  return escapeHtml(value);
}

document.addEventListener('DOMContentLoaded', function() {
  var days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  var months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  var now = new Date();
  var dateNode = document.getElementById('currentDate');
  if (dateNode) {
    dateNode.textContent = days[now.getDay()] + ', ' + months[now.getMonth()] + ' ' + now.getDate() + ', ' + now.getFullYear();
  }

  loadProgrammes();
  loadMatieres();
  loadValidatedRecords();
  loadBrowserTables();
});
