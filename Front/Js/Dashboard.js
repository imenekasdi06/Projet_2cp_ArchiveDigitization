
/* ═══════════════════════════════════════════════════
   FONCTIONS GLOBALES — accessibles depuis onclick=
   ═══════════════════════════════════════════════════ */

function setActive(el) {
  document.querySelectorAll('.nav-item').forEach(function(n) {
    n.classList.remove('active');
    var svg = n.querySelector('svg');
    if (svg) {
      if (svg.classList.contains('doc-svg')) { svg.setAttribute('fill','#266FA3'); svg.setAttribute('stroke','none'); }
      else { svg.setAttribute('stroke','#266FA3'); svg.setAttribute('fill','none'); }
    }
  });
  el.classList.add('active');
  var svg = el.querySelector('svg');
  if (svg) {
    if (svg.classList.contains('doc-svg')) { svg.setAttribute('fill','white'); svg.setAttribute('stroke','none'); }
    else { svg.setAttribute('stroke','white'); svg.setAttribute('fill','none'); }
  }
}

function syncSidebarActiveByPath() {
  var current = (window.location.pathname.split('/').pop() || 'Dashboard.html').toLowerCase();
  document.querySelectorAll('.nav-item').forEach(function(item) {
    item.classList.remove('active');
    var link = item.closest('a[href]');
    var href = String(link ? link.getAttribute('href') : '').toLowerCase();
    href = href.split('?')[0].replace(/^\.\//, '').replace(/^\.\.\//, '');
    if (href && (current === href || current.indexOf(href) !== -1)) {
      item.classList.add('active');
    }
  });
}

function openModal(html) {
  var old = document.getElementById('modalOverlay');
  if (old) old.remove();
  var overlay = document.createElement('div');
  overlay.id = 'modalOverlay';
  overlay.style.cssText = 'position:fixed;inset:0;background:rgba(4,31,73,0.45);-webkit-backdrop-filter:blur(4px);backdrop-filter:blur(4px);z-index:9999;display:flex;align-items:center;justify-content:center;opacity:0;transition:opacity .22s ease;';
  overlay.addEventListener('click', function(e) { if (e.target === overlay) closeModal(); });
  overlay.innerHTML = '<div id="modalBox" style="background:#fff;border-radius:20px;padding:32px 36px;min-width:380px;max-width:520px;width:90%;box-shadow:0 24px 60px rgba(4,31,73,.22);transform:scale(.92) translateY(20px);transition:all .25s cubic-bezier(.4,0,.2,1);position:relative;">' + html + '</div>';
  document.body.appendChild(overlay);
  requestAnimationFrame(function() {
    overlay.style.opacity = '1';
    var box = document.getElementById('modalBox');
    if (box) box.style.transform = 'scale(1) translateY(0)';
  });
}

function closeModal() {
  var overlay = document.getElementById('modalOverlay');
  if (!overlay) return;
  var box = document.getElementById('modalBox');
  overlay.style.opacity = '0';
  if (box) box.style.transform = 'scale(.92) translateY(20px)';
  setTimeout(function() { if (overlay.parentNode) overlay.remove(); }, 220);
}

function modalHeader(title) {
  return '<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:24px;"><div style="font-size:18px;font-weight:700;color:#02112a;">' + title + '</div><button onclick="closeModal()" style="background:rgba(4,31,73,.07);border:none;border-radius:8px;width:32px;height:32px;cursor:pointer;font-size:18px;color:#02112a;display:flex;align-items:center;justify-content:center;">✕</button></div>';
}

function viewStudent(s) {
  if (typeof s === 'string') s = JSON.parse(s);
  openModal(
    modalHeader('Student Profile') +
    '<div style="display:flex;flex-direction:column;gap:14px;">' +
      '<div style="background:linear-gradient(116deg,#3c8bc1,#70b2e9);border-radius:14px;padding:20px 24px;color:#fff;display:flex;align-items:center;gap:16px;">' +
        '<div style="width:52px;height:52px;border-radius:50%;background:rgba(255,255,255,.25);display:flex;align-items:center;justify-content:center;font-size:22px;font-weight:700;">' + s.name[0].toUpperCase() + '</div>' +
        '<div><div style="font-size:20px;font-weight:700;text-transform:capitalize;">' + s.name + '</div><div style="opacity:.85;font-size:14px;">' + s.mat + '</div></div>' +
        '<div style="margin-left:auto;text-align:right;"><div style="font-size:28px;font-weight:800;">' + s.avg + '/20</div><div style="opacity:.85;font-size:13px;">Final Average</div></div>' +
      '</div>' +
      '<div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;">' +
        '<div style="background:#f8faff;border-radius:12px;padding:14px 16px;"><div style="font-size:11px;font-weight:600;color:#6b7280;margin-bottom:4px;">PROMOTION</div><div style="font-size:15px;font-weight:600;color:#02112a;">' + s.promo + '</div></div>' +
        '<div style="background:#f8faff;border-radius:12px;padding:14px 16px;"><div style="font-size:11px;font-weight:600;color:#6b7280;margin-bottom:4px;">RANK</div><div style="font-size:15px;font-weight:600;color:#02112a;">#' + s.rank + ' / 150</div></div>' +
        '<div style="background:#f8faff;border-radius:12px;padding:14px 16px;"><div style="font-size:11px;font-weight:600;color:#6b7280;margin-bottom:4px;">STATUS</div><div style="font-size:13px;font-weight:600;background:#00a63e;color:#fff;padding:3px 12px;border-radius:8px;display:inline-block;">' + s.status + '</div></div>' +
        '<div style="background:#f8faff;border-radius:12px;padding:14px 16px;"><div style="font-size:11px;font-weight:600;color:#6b7280;margin-bottom:4px;">MATRICULE</div><div style="font-size:15px;font-weight:600;color:#9810fa;">' + s.mat + '</div></div>' +
      '</div>' +
    '</div>'
  );
}

function handlePdfSelect(input) {
  var file = input.files[0];
  if (!file) return;
  var status = document.getElementById('pdfStatus');
  if (status) status.innerHTML = '<span style="color:#00a63e;font-weight:600;">✓ ' + file.name + '</span> — ready to import';
  var btn = document.getElementById('importConfirmBtn');
  if (btn) { btn.disabled = false; btn.style.opacity = '1'; }
}

function simulateImport() {
  var status = document.getElementById('pdfStatus');
  var btn = document.getElementById('importConfirmBtn');
  var input = document.getElementById('pdfFileInput');
  var file = input && input.files ? input.files[0] : null;
  if (!file) {
    alert('Please select a PDF file first.');
    return;
  }
  if (status) status.innerHTML = '<span style="color:#3c8bc1;">Importing...</span>';
  if (btn) btn.disabled = true;
  if (!window.DigitizationApiClient) {
    if (status) status.innerHTML = '<span style="color:#e7000b;font-weight:600;">Import unavailable</span>';
    if (btn) btn.disabled = false;
    alert('Import service is not loaded (DigitizationApiClient missing).');
    return;
  }
  var api = new window.DigitizationApiClient();
  api.extractPdf(file)
    .then(function() {
      if (status) status.innerHTML = '<span style="color:#00a63e;font-weight:600;">Import successful!</span>';
      setTimeout(closeModal, 1200);
    })
    .catch(function(err) {
      if (status) status.innerHTML = '<span style="color:#e7000b;font-weight:600;">Import failed</span>';
      if (btn) btn.disabled = false;
      alert('Import failed: ' + String(err && err.message ? err.message : err));
    });
}

function setSelectLoading(el, label) {
  if (!el) return;
  el.innerHTML = '';
  var opt = document.createElement('option');
  opt.value = '';
  opt.textContent = label;
  opt.disabled = true;
  opt.selected = true;
  el.appendChild(opt);
}

function fillExportSelect(el, items, allLabel, getLabel, getValue) {
  if (!el) return;
  el.innerHTML = '';
  var optAll = document.createElement('option');
  optAll.value = '';
  optAll.textContent = allLabel;
  el.appendChild(optAll);

  if (!Array.isArray(items) || items.length === 0) {
    var optEmpty = document.createElement('option');
    optEmpty.value = '';
    optEmpty.textContent = 'No data';
    optEmpty.disabled = true;
    el.appendChild(optEmpty);
    return;
  }

  var labelFn = getLabel || function(item) { return String(item); };
  var valueFn = getValue || function(item) { return String(item); };

  items.forEach(function(item) {
    var value = valueFn(item);
    if (value === null || value === undefined || value === '') return;
    var opt = document.createElement('option');
    opt.value = value;
    opt.textContent = labelFn(item);
    el.appendChild(opt);
  });
}

function exportSelectHasValue(el, value) {
  if (!el || value === null || value === undefined || value === '') return false;
  for (var i = 0; i < el.options.length; i++) {
    if (el.options[i].value === value) return true;
  }
  return false;
}

function buildExportFiltersQuery(filters) {
  var parts = [];
  if (filters.programme_code) parts.push('programme_code=' + encodeURIComponent(filters.programme_code));
  if (filters.academic_year) parts.push('academic_year=' + encodeURIComponent(filters.academic_year));
  if (filters.annee_etude) parts.push('annee_etude=' + encodeURIComponent(filters.annee_etude));
  return parts.length ? ('?' + parts.join('&')) : '';
}

var exportFiltersUpdating = false;

function applyExportFilters(payload, current) {
  var programmeEl = document.getElementById('exportProgrammeCode');
  var academicYearEl = document.getElementById('exportAcademicYear');
  var anneeEtudeEl = document.getElementById('exportAnneeEtude');
  if (!programmeEl || !academicYearEl || !anneeEtudeEl) return false;

  var programmes = payload && Array.isArray(payload.programmes) ? payload.programmes : [];
  var academicYears = payload && Array.isArray(payload.academic_years) ? payload.academic_years : [];
  var anneeEtudes = payload && Array.isArray(payload.annee_etudes) ? payload.annee_etudes : [];

  fillExportSelect(
    programmeEl,
    programmes,
    'All programmes',
    function(item) {
      var code = String(item.code || '').trim();
      var title = String(item.title || '').trim();
      return title ? (code + ' - ' + title) : code;
    },
    function(item) {
      return String(item.code || '').trim();
    }
  );
  fillExportSelect(academicYearEl, academicYears, 'All academic years');
  fillExportSelect(anneeEtudeEl, anneeEtudes, 'All levels');

  var changed = false;
  if (current.programme_code && exportSelectHasValue(programmeEl, current.programme_code)) {
    programmeEl.value = current.programme_code;
  } else if (programmeEl.value !== '') {
    programmeEl.value = '';
    if (current.programme_code) changed = true;
  }

  if (current.academic_year && exportSelectHasValue(academicYearEl, current.academic_year)) {
    academicYearEl.value = current.academic_year;
  } else if (academicYearEl.value !== '') {
    academicYearEl.value = '';
    if (current.academic_year) changed = true;
  }

  if (current.annee_etude && exportSelectHasValue(anneeEtudeEl, current.annee_etude)) {
    anneeEtudeEl.value = current.annee_etude;
  } else if (anneeEtudeEl.value !== '') {
    anneeEtudeEl.value = '';
    if (current.annee_etude) changed = true;
  }

  return changed;
}

function updateExportFilters() {
  if (exportFiltersUpdating) return;
  var programmeEl = document.getElementById('exportProgrammeCode');
  var academicYearEl = document.getElementById('exportAcademicYear');
  var anneeEtudeEl = document.getElementById('exportAnneeEtude');
  if (!programmeEl || !academicYearEl || !anneeEtudeEl) return;

  var filters = {
    programme_code: programmeEl.value ? programmeEl.value.trim() : '',
    academic_year: academicYearEl.value ? academicYearEl.value.trim() : '',
    annee_etude: anneeEtudeEl.value ? anneeEtudeEl.value.trim() : ''
  };

  exportFiltersUpdating = true;
  var apiBaseUrl = getApiBaseUrlDashboard();
  fetch(apiBaseUrl + '/exports/filters' + buildExportFiltersQuery(filters))
    .then(function(res) {
      if (!res.ok) throw new Error('filters failed: ' + res.status);
      return res.json();
    })
    .then(function(payload) {
      var changed = applyExportFilters(payload, filters);
      exportFiltersUpdating = false;
      if (changed) updateExportFilters();
    })
    .catch(function(err) {
      exportFiltersUpdating = false;
      console.error('Export filters failed:', err);
    });
}

function loadExportFilters() {
  var programmeEl = document.getElementById('exportProgrammeCode');
  var academicYearEl = document.getElementById('exportAcademicYear');
  var anneeEtudeEl = document.getElementById('exportAnneeEtude');
  if (!programmeEl || !academicYearEl || !anneeEtudeEl) return;

  setSelectLoading(programmeEl, 'Loading programmes...');
  setSelectLoading(academicYearEl, 'Loading academic years...');
  setSelectLoading(anneeEtudeEl, 'Loading levels...');

  if (!programmeEl.dataset.bound) {
    programmeEl.dataset.bound = '1';
    academicYearEl.dataset.bound = '1';
    anneeEtudeEl.dataset.bound = '1';

    programmeEl.addEventListener('change', updateExportFilters);
    academicYearEl.addEventListener('change', updateExportFilters);
    anneeEtudeEl.addEventListener('change', updateExportFilters);
  }

  updateExportFilters();
}

function simulateGenerate(exportType) {
  var endpointMap = {
    matieres: { endpoint: '/exports/matieres', type: 'matieres' },
    etudiants: { endpoint: '/exports/etudiants', type: 'etudiants' },
    decision_moyenne_annuel: { endpoint: '/exports/decision-moyenne-annuel', type: 'decision_moyenne_annuel' },
    notes_s1: { endpoint: '/exports/notes-s1', type: 'notes_s1' },
    notes_s2: { endpoint: '/exports/notes-s2', type: 'notes_s2' },
    moyenne_semestrielle_s1: { endpoint: '/exports/moyenne-semestrielle-s1', type: 'moyenne_semestrielle_s1' },
    moyenne_semestrielle_s2: { endpoint: '/exports/moyenne-semestrielle-s2', type: 'moyenne_semestrielle_s2' }
  };

  var item = endpointMap[exportType];
  if (!item) {
    alert('No valid export selected.');
    return;
  }

  var programmeCodeEl = document.getElementById('exportProgrammeCode');
  var academicYearEl = document.getElementById('exportAcademicYear');
  var anneeEtudeEl = document.getElementById('exportAnneeEtude');

  var filters = {
    programme_code: programmeCodeEl ? programmeCodeEl.value.trim() : '',
    academic_year: academicYearEl ? academicYearEl.value.trim() : '',
    annee_etude: anneeEtudeEl ? anneeEtudeEl.value.trim() : ''
  };

  var hasFilters = !!(filters.programme_code || filters.academic_year || filters.annee_etude);

  var apiBaseUrl = (function() {
    try {
      return (localStorage.getItem('apiBaseUrl') || 'http://127.0.0.1:8000').replace(/\/$/, '');
    } catch (e) {
      return 'http://127.0.0.1:8000';
    }
  })();

  var box = document.getElementById('modalBox');
  box.innerHTML = '<div style="text-align:center;padding:20px 0;"><div style="font-size:40px;margin-bottom:16px;">📄</div><div style="font-size:17px;font-weight:700;color:#02112a;margin-bottom:8px;">Generating Report...</div><div style="background:#e5e7eb;border-radius:99px;height:6px;overflow:hidden;margin:16px 0;"><div id="progressBar" style="height:100%;background:linear-gradient(90deg,#3c8bc1,#70b2e9);width:0%;transition:width 1.2s ease;border-radius:99px;"></div></div><div id="genStatus" style="font-size:13px;color:#6b7280;">Preparing data...</div></div>';
  requestAnimationFrame(function() {
    var pb = document.getElementById('progressBar');
    if (pb) pb.style.width = '100%';
  });

  var requestOptions = { method: 'POST' };

  if (hasFilters) {
    requestOptions.headers = { 'Content-Type': 'application/json' };
    requestOptions.body = JSON.stringify(filters);
  }

  fetch(apiBaseUrl + item.endpoint, requestOptions)
    .then(function(res) {
      if (!res.ok) {
        return res.text().then(function(text) {
          throw new Error(item.type + ': ' + text);
        });
      }
      return res.json();
    })
    .then(function(payload) {
      var fileName = payload && payload.file_name ? payload.file_name : null;
      var downloadUrl = payload && payload.download_url ? payload.download_url : null;
      var href = downloadUrl ? (apiBaseUrl + downloadUrl) : '#';
      var label = fileName || (item.type + '.xlsx');

      box.innerHTML = '<div style="padding:12px 2px;"><div style="text-align:center;"><div style="font-size:40px;margin-bottom:10px;">✅</div><div style="font-size:17px;font-weight:700;color:#02112a;margin-bottom:4px;">Excel export ready</div><div style="font-size:13px;color:#6b7280;margin-bottom:16px;">1 file generated</div></div><div style="display:flex;flex-direction:column;gap:10px;max-height:220px;overflow:auto;"><a href="' + href + '" target="_blank" rel="noopener" style="display:flex;align-items:center;justify-content:space-between;padding:10px 12px;border:1px solid #dbe5ff;border-radius:10px;background:#f8faff;text-decoration:none;color:#0f2d55;"><span style="font-size:13px;font-weight:600;">' + label + '</span><span style="font-size:12px;color:#3c8bc1;font-weight:700;">Download</span></a></div><div style="display:flex;gap:10px;margin-top:16px;"><button onclick="closeModal()" style="flex:1;background:#f3f4f6;border:none;border-radius:10px;padding:12px;font-size:14px;font-weight:600;color:#374151;cursor:pointer;">Close</button></div></div>';
    })
    .catch(function(err) {
      box.innerHTML = '<div style="text-align:center;padding:20px 0;"><div style="font-size:44px;margin-bottom:12px;">⚠️</div><div style="font-size:17px;font-weight:700;color:#02112a;margin-bottom:8px;">Unexpected error</div><div style="font-size:13px;color:#6b7280;margin-bottom:16px;">' + String(err && err.message ? err.message : err) + '</div><button onclick="closeModal()" style="background:linear-gradient(116deg,#3c8bc1,#70b2e9);border:none;border-radius:10px;padding:12px 32px;font-size:14px;font-weight:600;color:#fff;cursor:pointer;">Close</button></div>';
    });
}

function searchStudents(q) {
  var res = document.getElementById('searchResults');
  if (!res) return;
  if (!q.trim()) { res.innerHTML = '<div style="text-align:center;color:#6b7280;font-size:13px;padding:20px;">Type to search...</div>'; return; }
  var allData = window._allStudentsData || [];
  var found = allData.filter(function(s) { return s.name.toLowerCase().indexOf(q.toLowerCase()) !== -1 || s.mat.indexOf(q) !== -1; });
  if (!found.length) { res.innerHTML = '<div style="text-align:center;color:#6b7280;font-size:13px;padding:20px;">No students found.</div>'; return; }
  res.innerHTML = found.slice(0, 20).map(function(s) {
    return '<div onclick=\'closeModal();setTimeout(function(){viewStudent(' + JSON.stringify(s) + ')},230)\' style="display:flex;align-items:center;justify-content:space-between;padding:12px 14px;border-radius:10px;background:#f8faff;cursor:pointer;" onmouseover="this.style.background=\'#eef4ff\'" onmouseout="this.style.background=\'#f8faff\'"><div><div style="font-size:14px;font-weight:600;color:#02112a;text-transform:capitalize;">' + s.name + '</div><div style="font-size:12px;color:#9810fa;">' + s.mat + ' · ' + s.promo + '</div></div><span style="background:#9810fa;color:#fff;padding:3px 10px;border-radius:8px;font-size:13px;font-weight:700;">' + s.avg + '/20</span></div>';
  }).join('');
}

function applyBrowseFilter() {
  var q      = (document.getElementById('browseSearch') ? document.getElementById('browseSearch').value : '').toLowerCase().trim();
  var promo  = document.getElementById('browsePromo')  ? document.getElementById('browsePromo').value  : 'All Promotions';
  var status = document.getElementById('browseStatus') ? document.getElementById('browseStatus').value : 'All Status';
  var allData = window._allStudentsData || [];
  window._browseFiltered = allData.filter(function(s) {
    return (!q || s.name.toLowerCase().indexOf(q) !== -1 || s.mat.indexOf(q) !== -1) &&
           (promo  === 'All Promotions' || s.promo  === promo) &&
           (status === 'All Status'     || s.status === status);
  });
  window._browsePage = 0;
  renderBrowseTable();
}

function browsePagerNav(dir) {
  var total = Math.ceil((window._browseFiltered || []).length / 10);
  window._browsePage = Math.max(0, Math.min((window._browsePage || 0) + dir, total - 1));
  renderBrowseTable();
}

function renderBrowseTable() {
  var BROWSE_PAGE    = 10;
  var browseFiltered = window._browseFiltered || [];
  var browsePage     = window._browsePage || 0;
  var tbody   = document.getElementById('browseTbody');
  var countEl = document.getElementById('browseCount');
  var labelEl = document.getElementById('browsePageLabel');
  var prevBtn = document.getElementById('browsePrev');
  var nextBtn = document.getElementById('browseNext');
  if (!tbody) return;
  var total = Math.ceil(browseFiltered.length / BROWSE_PAGE) || 1;
  var start = browsePage * BROWSE_PAGE;
  var page  = browseFiltered.slice(start, start + BROWSE_PAGE);
  if (countEl) countEl.textContent = 'Showing ' + browseFiltered.length + ' student' + (browseFiltered.length !== 1 ? 's' : '');
  if (labelEl) labelEl.textContent = 'Page ' + (browsePage + 1) + ' / ' + total;
  if (prevBtn) prevBtn.disabled = (browsePage === 0);
  if (nextBtn) nextBtn.disabled = (browsePage >= total - 1);
  if (!page.length) { tbody.innerHTML = '<tr><td colspan="7" style="padding:24px;text-align:center;color:#6b7280;font-size:13px;">No students found.</td></tr>'; return; }
  tbody.innerHTML = page.map(function(s, i) {
    var avgColor    = s.avg >= 14 ? '#9810fa' : s.avg >= 10 ? '#3c8bc1' : '#e7000b';
    var statusColor = s.status === 'Graduate' ? '#00a63e' : '#e7000b';
    return '<tr style="border-bottom:1px solid rgba(150,180,230,.18);background:' + (i%2===0?'rgba(215,225,245,.13)':'transparent') + ';"><td style="padding:9px 10px;color:#6b7280;font-size:12px;">#' + s.rank + '</td><td style="padding:9px 10px;color:#9810fa;font-weight:600;font-size:12px;">' + s.mat + '</td><td style="padding:9px 10px;color:#101828;font-weight:500;text-transform:capitalize;">' + s.name + '</td><td style="padding:9px 10px;color:#4a5565;font-size:12px;">' + s.promo + '</td><td style="padding:9px 10px;text-align:center;"><span style="background:' + avgColor + ';color:#fff;padding:3px 10px;border-radius:8px;font-weight:700;font-size:12px;">' + s.avg + '/20</span></td><td style="padding:9px 10px;text-align:center;"><span style="background:' + statusColor + ';color:#fff;padding:3px 10px;border-radius:8px;font-weight:600;font-size:11px;">' + s.status + '</span></td><td style="padding:9px 10px;text-align:center;"><button onclick=\'closeModal();setTimeout(function(){viewStudent(' + JSON.stringify(s) + ')},230)\' style="background:#fff;border:1.4px solid rgba(0,0,0,.12);border-radius:8px;padding:4px 14px;font-size:12px;font-weight:600;color:#101828;cursor:pointer;">View</button></td></tr>';
  }).join('');
}

/* ═══════════════════════════════════════════════════
   INIT — après chargement du DOM
   ═══════════════════════════════════════════════════ */
document.addEventListener('DOMContentLoaded', function() {
  syncSidebarActiveByPath();

  /* Date */
  var days   = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
  var months = ['January','February','March','April','May','June','July','August','September','October','November','December'];
  var now = new Date();
  var el = document.getElementById('currentDate');
  if (el) el.textContent = days[now.getDay()] + ', ' + months[now.getMonth()] + ' ' + now.getDate() + ', ' + now.getFullYear();

  /* Ripple */
  document.addEventListener('click', function(e) {
    var t = e.target.closest('button, .nav-item, .tab-btn');
    if (!t) return;
    var old = t.querySelector('.ripple-circle');
    if (old) old.remove();
    var rect = t.getBoundingClientRect();
    var size = Math.max(rect.width, rect.height) * 1.8;
    var x = (e.clientX - rect.left) - size / 2;
    var y = (e.clientY - rect.top)  - size / 2;
    var c = document.createElement('span');
    c.className = 'ripple-circle';
    c.style.cssText = 'position:absolute;border-radius:50%;pointer-events:none;width:' + size + 'px;height:' + size + 'px;left:' + x + 'px;top:' + y + 'px;background:rgba(255,255,255,0.28);transform:scale(0);transition:transform .45s ease,opacity .45s ease;opacity:1;z-index:9;';
    t.style.position = t.style.position || 'relative';
    t.style.overflow = 'hidden';
    t.appendChild(c);
    requestAnimationFrame(function() { c.style.transform = 'scale(1)'; c.style.opacity = '0'; });
    setTimeout(function() { if (c.parentNode) c.remove(); }, 500);
  });

  /* Tabs */
  var tabsBar = document.getElementById('tabsBar');
  if (tabsBar) {
    tabsBar.addEventListener('click', function(e) {
      var btn = e.target.closest('.tab-btn');
      if (!btn) return;
      document.querySelectorAll('.tab-btn').forEach(function(b) { b.classList.remove('active'); });
      btn.classList.add('active');
      var tab     = btn.dataset.tab;
      var current = document.querySelector('.panel.active');
      var next    = document.getElementById('panel-' + tab);
      if (!next || current === next) return;
      if (current) {
        current.style.transition = 'opacity .18s ease, transform .18s ease';
        current.style.opacity    = '0';
        current.style.transform  = 'translateY(-8px)';
        setTimeout(function() {
          current.classList.remove('active');
          current.style.opacity   = '';
          current.style.transform = '';
          current.style.transition = '';
          next.classList.add('active');
        }, 180);
      } else {
        next.classList.add('active');
      }
    });
  }

  /* Sidebar collapse */
  var collapseBtn = document.getElementById('collapseBtn');
  if (collapseBtn) {
    collapseBtn.addEventListener('click', function(event) {
      event.preventDefault();
      event.stopPropagation();
      var sb = document.querySelector('.sidebar');
      if (sb) sb.classList.toggle('collapsed');
    });
  }
  var sidebar = document.getElementById('sidebar');
  var logoRow = sidebar ? sidebar.querySelector('.sidebar-logo') : null;
  if (sidebar && logoRow) {
    logoRow.style.cursor = 'pointer';
    logoRow.addEventListener('click', function(event) {
      if (collapseBtn && (event.target === collapseBtn || collapseBtn.contains(event.target))) return;
      sidebar.classList.remove('collapsed');
    });
  }

  /* ── CHART DEFAULTS ── */
  var gc = 'rgba(150,180,230,.3)';
  var tc = '#253048';
  var tooltipBase = {
    backgroundColor: 'rgba(255,255,255,.95)', titleColor: '#041f49', bodyColor: '#041f49',
    borderColor: '#c0d4f8', borderWidth: 1, padding: 10, cornerRadius: 8
  };

  function safeChart(id, config) {
    try {
      var el = document.getElementById(id);
      if (!el) return;
      if (typeof Chart === 'undefined') {
        el.parentElement.innerHTML = '<div style="display:flex;align-items:center;justify-content:center;height:100%;color:#aaa;font-size:13px;">Chart unavailable offline</div>';
        return;
      }
      return new Chart(el, config);
    } catch(e) { console.warn('Chart error:', id, e); }
  }

  /* Line Chart */
  safeChart('lineChart', {
    type: 'line',
    data: {
      labels: [],
      datasets: [{ label: 'Success Rate (%)', data: [], borderColor: '#5b8def', borderWidth: 2.5, pointBackgroundColor: '#ffffff', pointBorderColor: '#5b8def', pointRadius: 4, pointHoverRadius: 6, pointBorderWidth: 2, fill: false, tension: 0 }]
    },
    options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false }, tooltip: Object.assign({}, tooltipBase, { callbacks: { label: function(ctx) { return ' ' + ctx.parsed.y + '%'; } } }) }, scales: { x: { grid: { color: gc, borderDash: [4,4] }, ticks: { color: '#8a9cc0', font: { size: 11 }, maxTicksLimit: 7 }, border: { display: false } }, y: { min: 0, max: 100, grid: { color: gc, borderDash: [4,4] }, ticks: { color: '#8a9cc0', font: { size: 11 }, stepSize: 10 }, border: { display: false } } } }
  });

  /* Donut Chart */
  safeChart('donutChart', {
    type: 'pie',
    data: { labels: ['No data','No data'], datasets: [{ data: [1,1], backgroundColor: ['#cbd5e1','#e2e8f0'], borderWidth: 2, borderColor: '#ffffff', hoverOffset: 6 }] },
    options: { responsive: true, maintainAspectRatio: false, rotation: -215, plugins: { legend: { display: false }, tooltip: Object.assign({}, tooltipBase, { callbacks: { label: function(ctx) { return ' ' + ctx.label + ': ' + ctx.parsed + '%'; } } }) }, layout: { padding: { left: 20, right: 20, top: 10, bottom: 10 } } }
  });

  /* Promo charts */
  var promoLabels4yr = [];
  var promoLabelsYr  = [];
  var promoSuccess   = [];
  var promoFailure   = [];
  var promoAvgGrade  = [];

  safeChart('promoSuccessChart', {
    type: 'bar',
    data: { labels: promoLabelsYr, datasets: [{ label: 'Success Rate (%)', data: promoSuccess, backgroundColor: '#22c55e', borderRadius: 3, barPercentage: 0.8, categoryPercentage: 0.9 }, { label: 'Failure Rate (%)', data: promoFailure, backgroundColor: '#ef4444', borderRadius: 3, barPercentage: 0.8, categoryPercentage: 0.9 }] },
    options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false }, tooltip: tooltipBase }, scales: { x: { grid: { color: gc, borderDash: [4,4] }, ticks: { color: tc, font: { size: 11 } }, border: { display: false } }, y: { min: 0, max: 100, ticks: { color: tc, font: { size: 11 }, stepSize: 25 }, grid: { color: gc, borderDash: [4,4] }, border: { display: false } } } }
  });

  safeChart('promoFailureChart', {
    type: 'bar',
    data: { labels: promoLabels4yr, datasets: [{ label: 'Failure Rate (%)', data: [], backgroundColor: 'rgba(239,68,68,0.7)', borderRadius: 3, barPercentage: 0.5 }] },
    options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false }, tooltip: tooltipBase }, scales: { x: { grid: { color: gc, borderDash: [4,4] }, ticks: { color: tc, font: { size: 10 }, maxRotation: 45, minRotation: 45 }, border: { display: false } }, y: { min: 0, max: 100, ticks: { color: tc, font: { size: 11 }, stepSize: 10 }, grid: { color: gc, borderDash: [4,4] }, border: { display: false } } } }
  });

  safeChart('promoGradeChart', {
    type: 'line',
    data: { labels: promoLabels4yr, datasets: [{ label: 'Avg Final Grade', data: promoAvgGrade, borderColor: '#9333ea', borderWidth: 2.5, backgroundColor: 'transparent', pointBackgroundColor: '#ffffff', pointBorderColor: '#9333ea', pointBorderWidth: 2, pointRadius: 5, pointHoverRadius: 7, tension: 0.35, fill: false }] },
    options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false }, tooltip: tooltipBase }, scales: { x: { grid: { color: gc, borderDash: [4,4] }, ticks: { color: tc, font: { size: 10 }, maxRotation: 45, minRotation: 45 }, border: { display: false } }, y: { min: 0, max: 20, ticks: { color: tc, font: { size: 11 }, stepSize: 5 }, grid: { color: gc, borderDash: [4,4] }, border: { display: false } } } }
  });

  /* Module charts */
  var modLabels  = [];
  var modGrades  = [];
  var modSuccess = [];
  var modFailure = [];

  safeChart('modSuccessChart', {
    type: 'bar',
    data: { labels: modLabels, datasets: [{ label: 'Success Rate (%)', data: modSuccess, backgroundColor: '#10b981', borderRadius: 4, barPercentage: 0.85, categoryPercentage: 0.9 }, { label: 'Failure Rate (%)', data: modFailure, backgroundColor: '#ef4444', borderRadius: 4, barPercentage: 0.85, categoryPercentage: 0.9 }] },
    options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false }, tooltip: tooltipBase }, scales: { x: { grid: { color: gc, borderDash: [4,4] }, ticks: { color: tc, font: { size: 10 } }, border: { display: false } }, y: { min: 0, max: 100, ticks: { color: tc, font: { size: 11 }, stepSize: 25 }, grid: { color: gc, borderDash: [4,4] }, border: { display: false } } } }
  });

  safeChart('modGradeChart', {
    type: 'bar',
    data: { labels: modLabels, datasets: [{ label: 'Avg Grade', data: modGrades, backgroundColor: '#9333ea', borderRadius: 4, barPercentage: 0.85, categoryPercentage: 0.9 }] },
    options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false }, tooltip: tooltipBase }, scales: { x: { grid: { color: gc, borderDash: [4,4] }, ticks: { color: tc, font: { size: 10 } }, border: { display: false } }, y: { min: 0, max: 20, ticks: { color: tc, font: { size: 11 }, stepSize: 5 }, grid: { color: gc, borderDash: [4,4] }, border: { display: false } } } }
  });

  /* Modules table */
  var modulesData = [];
  var modTbody = document.getElementById('modulesTableBody');
  if (modTbody) {
    modTbody.innerHTML = modulesData.map(function(m, i) {
      return '<tr style="border-bottom:1px solid rgba(150,180,230,.2);background:' + (i%2===0?'rgba(215,225,245,.13)':'transparent') + ';"><td style="padding:11px 14px;color:#2563eb;font-weight:700;">' + m.code + '</td><td style="padding:11px 14px;color:#1e293b;">' + m.name + '</td><td style="padding:11px 14px;text-align:center;color:#7c3aed;font-weight:600;">' + m.students + '</td><td style="padding:11px 14px;text-align:center;"><span style="background:#0f2044;color:#fff;padding:4px 12px;border-radius:8px;font-weight:700;font-size:13px;">' + m.grade + '/20</span></td><td style="padding:11px 14px;text-align:center;color:#16a34a;font-weight:700;">' + m.success + '%</td><td style="padding:11px 14px;text-align:center;color:#dc2626;font-weight:700;">' + m.failure + '%</td><td style="padding:11px 14px;text-align:center;color:#7c3aed;font-weight:600;">' + m.disp.toFixed(2) + '</td></tr>';
    }).join('');
  }

  /* Students data */
  var studentsData = [];

  var iconGold   = '<svg width="22" height="22" viewBox="0 0 23 23" fill="none"><path d="M14.7141 12.2559L16.1546 20.3623C16.1707 20.4578 16.1573 20.5559 16.1162 20.6435C16.0751 20.7311 16.0082 20.8041 15.9244 20.8527C15.8407 20.9013 15.7441 20.9232 15.6476 20.9154C15.5511 20.9076 15.4593 20.8706 15.3844 20.8092L11.9806 18.2544C11.8163 18.1316 11.6167 18.0653 11.4116 18.0653C11.2065 18.0653 11.0068 18.1316 10.8425 18.2544L7.43298 20.8082C7.35817 20.8695 7.26646 20.9065 7.17008 20.9143C7.0737 20.9221 6.97724 20.9003 6.89356 20.8518C6.80988 20.8034 6.74296 20.7306 6.70174 20.6431C6.66052 20.5556 6.64695 20.4577 6.66284 20.3623L8.10233 12.2559" stroke="#F0B100" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/><path d="M11.4118 13.3118C14.5624 13.3118 17.1165 10.7577 17.1165 7.60709C17.1165 4.45645 14.5624 1.90234 11.4118 1.90234C8.26113 1.90234 5.70703 4.45645 5.70703 7.60709C5.70703 10.7577 8.26113 13.3118 11.4118 13.3118Z" stroke="#F0B100" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  var iconSilver = '<svg width="22" height="22" viewBox="0 0 23 23" fill="none"><path d="M14.7141 12.2559L16.1546 20.3623C16.1707 20.4578 16.1573 20.5559 16.1162 20.6435C16.0751 20.7311 16.0082 20.8041 15.9244 20.8527C15.8407 20.9013 15.7441 20.9232 15.6476 20.9154C15.5511 20.9076 15.4593 20.8706 15.3844 20.8092L11.9806 18.2544C11.8163 18.1316 11.6167 18.0653 11.4116 18.0653C11.2065 18.0653 11.0068 18.1316 10.8425 18.2544L7.43298 20.8082C7.35817 20.8695 7.26646 20.9065 7.17008 20.9143C7.0737 20.9221 6.97724 20.9003 6.89356 20.8518C6.80988 20.8034 6.74296 20.7306 6.70174 20.6431C6.66052 20.5556 6.64695 20.4577 6.66284 20.3623L8.10233 12.2559" stroke="#99A1AF" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/><path d="M11.4118 13.3118C14.5624 13.3118 17.1165 10.7577 17.1165 7.60709C17.1165 4.45645 14.5624 1.90234 11.4118 1.90234C8.26113 1.90234 5.70703 4.45645 5.70703 7.60709C5.70703 10.7577 8.26113 13.3118 11.4118 13.3118Z" stroke="#99A1AF" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  var iconBronze = '<svg width="22" height="22" viewBox="0 0 23 23" fill="none"><path d="M14.7141 12.2559L16.1546 20.3623C16.1707 20.4578 16.1573 20.5559 16.1162 20.6435C16.0751 20.7311 16.0082 20.8041 15.9244 20.8527C15.8407 20.9013 15.7441 20.9232 15.6476 20.9154C15.5511 20.9076 15.4593 20.8706 15.3844 20.8092L11.9806 18.2544C11.8163 18.1316 11.6167 18.0653 11.4116 18.0653C11.2065 18.0653 11.0068 18.1316 10.8425 18.2544L7.43298 20.8082C7.35817 20.8695 7.26646 20.9065 7.17008 20.9143C7.0737 20.9221 6.97724 20.9003 6.89356 20.8518C6.80988 20.8034 6.74296 20.7306 6.70174 20.6431C6.66052 20.5556 6.64695 20.4577 6.66284 20.3623L8.10233 12.2559" stroke="#F54900" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/><path d="M11.4118 13.3118C14.5624 13.3118 17.1165 10.7577 17.1165 7.60709C17.1165 4.45645 14.5624 1.90234 11.4118 1.90234C8.26113 1.90234 5.70703 4.45645 5.70703 7.60709C5.70703 10.7577 8.26113 13.3118 11.4118 13.3118Z" stroke="#F54900" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  var stTbody = document.getElementById('studentsTableBody');
  if (stTbody) {
    stTbody.innerHTML = studentsData.map(function(s, i) {
      var medal = s.rank === 1 ? iconGold : s.rank === 2 ? iconSilver : s.rank === 3 ? iconBronze : '';
      return '<tr style="border-bottom:1px solid rgba(150,180,230,.2);background:' + (i%2===0?'rgba(215,225,245,.13)':'transparent') + ';"><td style="padding:13px 14px;"><div style="display:flex;align-items:center;gap:8px;">' + medal + '<b style="color:#101828;">#' + s.rank + '</b></div></td><td style="padding:13px 14px;color:#9810fa;font-weight:600;">' + s.mat + '</td><td style="padding:13px 14px;color:#101828;">' + s.name + '</td><td style="padding:13px 14px;color:#4a5565;">' + s.promo + '</td><td style="padding:13px 14px;text-align:center;"><span style="background:#9810fa;color:#fff;padding:4px 12px;border-radius:10px;font-weight:700;font-size:13px;">' + s.avg + '/20</span></td><td style="padding:13px 14px;text-align:center;"><span style="background:#00a63e;color:#fff;padding:4px 14px;border-radius:10px;font-weight:600;font-size:13px;">' + s.status + '</span></td><td style="padding:13px 14px;text-align:center;"><button onclick=\'viewStudent(' + JSON.stringify(s) + ')\' style="background:#fff;border:1.4px solid rgba(0,0,0,.12);border-radius:10px;padding:6px 20px;font-size:13px;font-weight:600;color:#101828;cursor:pointer;">View</button></td></tr>';
    }).join('');
  }

  /* allStudentsData (150) */
  var promos     = [];
  var firstNames = [];
  var surNames   = [];
  var allData    = studentsData.slice();
  var usedMats   = {};
  studentsData.forEach(function(s) { usedMats[s.mat] = true; });
  var rankCnt = 11;
  for (var p = 0; p < 0; p++) {
    var yr = parseInt(promos[p]);
    for (var i = 0; i < 14 && allData.length < 150; i++) {
      var avg = parseFloat((10 + Math.random() * 8).toFixed(1));
      var mat = (yr % 100) + '/' + (100 + rankCnt * 7 + i);
      if (usedMats[mat]) continue;
      usedMats[mat] = true;
      allData.push({ rank: rankCnt++, mat: mat, name: firstNames[(rankCnt * 3 + i) % firstNames.length] + ' ' + surNames[(rankCnt + i) % surNames.length], promo: promos[p], avg: avg, status: avg >= 10 ? 'Graduate' : 'Non-Graduate' });
    }
  }
  allData.sort(function(a,b) { return a.rank - b.rank; });
  window._allStudentsData  = allData;
  window._browseFiltered   = allData.slice();
  window._browsePage       = 0;

  /* Browse All button */
  var browseBtn = document.getElementById('browseAllBtn');
  if (browseBtn) {
    browseBtn.addEventListener('click', function() {
      var promoValues = ['All Promotions'].concat(
        Array.from(new Set(allData.map(function(s) { return String(s.promo || '').trim(); }).filter(Boolean))).sort()
      );
      var promoOpts  = promoValues.map(function(p) { return '<option value="' + p + '">' + p + '</option>'; }).join('');
      var statusOpts = ['All Status','Graduate','Non-Graduate'].map(function(s) { return '<option value="' + s + '">' + s + '</option>'; }).join('');
      openModal(
        modalHeader('Browse All Students') +
        '<div style="display:flex;gap:8px;margin-bottom:14px;flex-wrap:wrap;"><div style="position:relative;flex:1;min-width:140px;"><svg width="14" height="14" viewBox="0 0 20 20" fill="none" style="position:absolute;left:11px;top:50%;transform:translateY(-50%);"><circle cx="8.5" cy="8.5" r="5.5" stroke="#6b7280" stroke-width="1.6"/><path d="M14.5 14.5l3 3" stroke="#6b7280" stroke-width="1.6" stroke-linecap="round"/></svg><input id="browseSearch" type="text" placeholder="Search name or mat..." style="width:100%;padding:9px 10px 9px 34px;border:1.4px solid #d1d5db;border-radius:10px;font-size:13px;outline:none;box-sizing:border-box;" oninput="applyBrowseFilter()" onfocus="this.style.borderColor=\'#9810fa\'" onblur="this.style.borderColor=\'#d1d5db\'"/></div><select id="browsePromo" onchange="applyBrowseFilter()" style="padding:9px 10px;border:1.4px solid #d1d5db;border-radius:10px;font-size:13px;outline:none;color:#374151;background:#fff;cursor:pointer;">' + promoOpts + '</select><select id="browseStatus" onchange="applyBrowseFilter()" style="padding:9px 10px;border:1.4px solid #d1d5db;border-radius:10px;font-size:13px;outline:none;color:#374151;background:#fff;cursor:pointer;">' + statusOpts + '</select></div>' +
        '<div id="browseCount" style="font-size:12px;color:#6b7280;margin-bottom:10px;">Showing all ' + allData.length + ' students</div>' +
        '<div style="overflow-x:auto;"><table style="width:100%;border-collapse:collapse;font-size:12.5px;"><thead><tr style="border-bottom:2px solid rgba(150,180,230,.4);"><th style="padding:8px 10px;text-align:left;color:#041f49;font-weight:700;">#</th><th style="padding:8px 10px;text-align:left;color:#041f49;font-weight:700;">Mat</th><th style="padding:8px 10px;text-align:left;color:#041f49;font-weight:700;">Name</th><th style="padding:8px 10px;text-align:left;color:#041f49;font-weight:700;">Promotion</th><th style="padding:8px 10px;text-align:center;color:#041f49;font-weight:700;">Avg</th><th style="padding:8px 10px;text-align:center;color:#041f49;font-weight:700;">Status</th><th style="padding:8px 10px;text-align:center;color:#041f49;font-weight:700;"></th></tr></thead><tbody id="browseTbody"></tbody></table></div>' +
        '<div style="display:flex;align-items:center;justify-content:space-between;margin-top:14px;gap:8px;"><button id="browsePrev" onclick="browsePagerNav(-1)" style="padding:7px 18px;border:1.4px solid #d1d5db;border-radius:9px;background:#fff;font-size:13px;font-weight:600;cursor:pointer;color:#374151;">← Prev</button><span id="browsePageLabel" style="font-size:13px;color:#6b7280;"></span><button id="browseNext" onclick="browsePagerNav(1)" style="padding:7px 18px;border:1.4px solid #d1d5db;border-radius:9px;background:#fff;font-size:13px;font-weight:600;cursor:pointer;color:#374151;">Next →</button></div>'
      );
      var box = document.getElementById('modalBox');
      if (box) { box.style.maxWidth = '720px'; box.style.width = '94vw'; }
      window._browseFiltered = allData.slice();
      window._browsePage = 0;
      renderBrowseTable();
    });
  }

  /* Import PDF button */
  var importBtn = document.querySelector('.btn.btn-primary');
  if (importBtn) {
    importBtn.addEventListener('click', function() {
      openModal(
        modalHeader('Import Scanned PDF') +
        '<div id="dropZone" onclick="document.getElementById(\'pdfFileInput\').click()" style="border:2px dashed #96abde;border-radius:14px;padding:36px 20px;text-align:center;cursor:pointer;background:#f8faff;"><svg width="40" height="40" viewBox="0 0 20 20" fill="none" style="margin:0 auto 12px;display:block;"><path d="M3 13v2a2 2 0 002 2h10a2 2 0 002-2v-2" stroke="#3c8bc1" stroke-width="1.6" stroke-linecap="round"/><path d="M10 3v9" stroke="#3c8bc1" stroke-width="1.6" stroke-linecap="round"/><path d="M7 6l3-3 3 3" stroke="#3c8bc1" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg><div style="font-size:15px;font-weight:600;color:#02112a;margin-bottom:6px;">Drop your PDF here</div><div style="font-size:13px;color:#6b7280;">or click to browse</div><input id="pdfFileInput" type="file" accept=".pdf" style="display:none;" onchange="handlePdfSelect(this)"/></div>' +
        '<div id="pdfStatus" style="margin-top:14px;font-size:13px;color:#6b7280;text-align:center;"></div>' +
        '<div style="display:flex;gap:10px;margin-top:20px;"><button onclick="closeModal()" style="flex:1;background:#f3f4f6;border:none;border-radius:10px;padding:12px;font-size:14px;font-weight:600;color:#374151;cursor:pointer;">Cancel</button><button id="importConfirmBtn" disabled onclick="simulateImport()" style="flex:1;background:linear-gradient(116deg,#3c8bc1,#70b2e9);border:none;border-radius:10px;padding:12px;font-size:14px;font-weight:600;color:#fff;cursor:pointer;opacity:.5;">Import</button></div>'
      );
      var dz = document.getElementById('dropZone');
      if (dz) {
        dz.addEventListener('dragover', function(e) { e.preventDefault(); dz.style.borderColor='#3c8bc1'; dz.style.background='#eef4ff'; });
        dz.addEventListener('dragleave', function() { dz.style.borderColor='#96abde'; dz.style.background='#f8faff'; });
        dz.addEventListener('drop', function(e) { e.preventDefault(); handlePdfSelect({ files: e.dataTransfer.files }); });
      }
    });
  }

  /* Search Student button */
  var searchBtns = document.querySelectorAll('.btn.btn-secondary');
  if (searchBtns[0]) {
    searchBtns[0].addEventListener('click', function() {
      openModal(
        modalHeader('Search Student') +
        '<div style="position:relative;margin-bottom:16px;"><svg width="16" height="16" viewBox="0 0 20 20" fill="none" style="position:absolute;left:14px;top:50%;transform:translateY(-50%);"><circle cx="8.5" cy="8.5" r="5.5" stroke="#6b7280" stroke-width="1.6"/><path d="M14.5 14.5l3 3" stroke="#6b7280" stroke-width="1.6" stroke-linecap="round"/></svg><input id="searchInput" type="text" placeholder="Name or Matricule..." oninput="searchStudents(this.value)" style="width:100%;padding:12px 14px 12px 40px;border:1.4px solid #d1d5db;border-radius:12px;font-size:14px;outline:none;box-sizing:border-box;" onfocus="this.style.borderColor=\'#3c8bc1\'" onblur="this.style.borderColor=\'#d1d5db\'"/></div>' +
        '<div id="searchResults" style="max-height:280px;overflow-y:auto;display:flex;flex-direction:column;gap:6px;"><div style="text-align:center;color:#6b7280;font-size:13px;padding:20px;">Type to search...</div></div>'
      );
      setTimeout(function() { var si = document.getElementById('searchInput'); if (si) si.focus(); }, 100);
    });
  }

  /* Generate Reports button */
  if (searchBtns[1]) {
    searchBtns[1].addEventListener('click', function() {
      var reports = [
        ['matieres', 'Matieres Excel', 'code, titre, coef, programme, diplôme(cycle)'],
        ['etudiants', 'Etudiants Excel', 'student registry export'],
        ['decision_moyenne_annuel', 'Decision Moyenne Annuel', 'annual decision and average'],
        ['notes_s1', 'Notes S1', 'dynamic module columns for S1'],
        ['notes_s2', 'Notes S2', 'dynamic module columns for S2'],
        ['moyenne_semestrielle_s1', 'Moyenne Semestrielle S1', 'Matricule, Moy, RACMoy, Formation, Annee'],
        ['moyenne_semestrielle_s2', 'Moyenne Semestrielle S2', 'Matricule, Moy, RACMoy, Formation, Annee']
      ];
      openModal(
        modalHeader('Generate Excel Files') +
        '<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:14px;">' +
          '<select id="exportProgrammeCode" style="padding:9px 10px;border:1.4px solid #d1d5db;border-radius:10px;font-size:13px;outline:none;background:#fff;"></select>' +
          '<select id="exportAcademicYear" style="padding:9px 10px;border:1.4px solid #d1d5db;border-radius:10px;font-size:13px;outline:none;background:#fff;"></select>' +
          '<select id="exportAnneeEtude" style="padding:9px 10px;border:1.4px solid #d1d5db;border-radius:10px;font-size:13px;outline:none;background:#fff;grid-column:1 / span 2;"></select>' +
        '</div>' +
        '<div style="font-size:12px;color:#6b7280;margin:-4px 0 12px;">Use one button to generate one Excel file. Filters apply to Notes S1/S2 only.</div>' +
        '<div style="display:flex;flex-direction:column;gap:10px;margin-bottom:20px;">' +
        reports.map(function(r) {
          return '<button onclick="simulateGenerate(\'' + r[0] + '\')" style="display:flex;align-items:center;justify-content:space-between;gap:14px;padding:14px 16px;border-radius:12px;border:1.4px solid #e5e7eb;cursor:pointer;background:#fff;text-align:left;" onmouseover="this.style.borderColor=\'#3c8bc1\';this.style.background=\'#f0f7ff\'" onmouseout="this.style.borderColor=\'#e5e7eb\';this.style.background=\'#fff\'"><div><div style="font-size:14px;font-weight:600;color:#02112a;">' + r[1] + '</div><div style="font-size:12px;color:#6b7280;">' + r[2] + '</div></div><span style="font-size:12px;font-weight:700;color:#3c8bc1;white-space:nowrap;">Generate</span></button>';
        }).join('') +
        '</div><div style="display:flex;gap:10px;"><button onclick="closeModal()" style="flex:1;background:#f3f4f6;border:none;border-radius:10px;padding:12px;font-size:14px;font-weight:600;color:#374151;cursor:pointer;">Close</button></div>'
      );
      loadExportFilters();
    });
  }

  setTimeout(function() {
    loadDashboardOverviewFromBackend();
  }, 0);

}); // fin DOMContentLoaded

function getApiBaseUrlDashboard() {
  try {
    return (localStorage.getItem('apiBaseUrl') || 'http://127.0.0.1:8000').replace(/\/$/, '');
  } catch (e) {
    return 'http://127.0.0.1:8000';
  }
}

function getApiBaseCandidatesDashboard() {
  var candidates = [];
  function pushUnique(url) {
    if (!url) return;
    var clean = String(url).replace(/\/$/, '');
    if (!clean) return;
    if (candidates.indexOf(clean) === -1) candidates.push(clean);
  }

  try {
    pushUnique(localStorage.getItem('apiBaseUrl'));
  } catch (_err) {
    // ignore storage access errors
  }

  if (window.location && /^https?:/i.test(window.location.protocol || '')) {
    pushUnique(window.location.origin);
  }
  pushUnique('http://127.0.0.1:8000');
  pushUnique('http://localhost:8000');
  return candidates;
}

async function fetchBackendJsonDashboard(path, options) {
  var candidates = getApiBaseCandidatesDashboard();
  var lastError = null;
  for (var i = 0; i < candidates.length; i++) {
    var base = candidates[i];
    try {
      var response = await fetch(base + path, options || {});
      if (!response.ok) {
        lastError = new Error(path + ' failed on ' + base + ' (' + response.status + ')');
        continue;
      }
      var payload = await response.json();
      if (base !== getApiBaseUrlDashboard()) {
        try {
          localStorage.setItem('apiBaseUrl', base);
        } catch (_err) {
          // ignore storage errors
        }
      }
      return payload;
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError || new Error('Backend unreachable');
}

function renderStudentsFromBackendDashboard(students) {
  if (!Array.isArray(students)) return;
  window._allStudentsData = students.slice();
  window._browseFiltered = students.slice();
  window._browsePage = 0;
}

function renderModulesFromBackendDashboard(modules) {
  var modTbody = document.getElementById('modulesTableBody');
  if (!modTbody || !Array.isArray(modules)) return;
  modTbody.innerHTML = modules.map(function(m, i) {
    return '<tr style="border-bottom:1px solid rgba(150,180,230,.2);background:' + (i%2===0?'rgba(215,225,245,.13)':'transparent') + ';"><td style="padding:11px 14px;color:#2563eb;font-weight:700;">' + m.code + '</td><td style="padding:11px 14px;color:#1e293b;">' + m.name + '</td><td style="padding:11px 14px;text-align:center;color:#7c3aed;font-weight:600;">' + m.students + '</td><td style="padding:11px 14px;text-align:center;"><span style="background:#0f2044;color:#fff;padding:4px 12px;border-radius:8px;font-weight:700;font-size:13px;">' + Number(m.grade || 0).toFixed(2) + '/20</span></td><td style="padding:11px 14px;text-align:center;color:#16a34a;font-weight:700;">' + Number(m.success || 0).toFixed(2) + '%</td><td style="padding:11px 14px;text-align:center;color:#dc2626;font-weight:700;">' + Number(m.failure || 0).toFixed(2) + '%</td><td style="padding:11px 14px;text-align:center;color:#7c3aed;font-weight:600;">' + Number(m.disp || 0).toFixed(2) + '</td></tr>';
  }).join('');
}

function renderTopStudentsFromBackendDashboard(studentsTop10) {
  var stTbody = document.getElementById('studentsTableBody');
  if (!stTbody || !Array.isArray(studentsTop10)) return;
  stTbody.innerHTML = studentsTop10.map(function(s, i) {
    var isGrad = String(s.status || '').toLowerCase() === 'graduate';
    var statusBg = isGrad ? '#00a63e' : '#dc2626';
    var statusText = isGrad ? 'Graduate' : 'Non-Graduate';
    return '<tr style="border-bottom:1px solid rgba(150,180,230,.2);background:' + (i%2===0?'rgba(215,225,245,.13)':'transparent') + ';"><td style="padding:13px 14px;"><b style="color:#101828;">#' + Number(s.rank || i + 1) + '</b></td><td style="padding:13px 14px;color:#9810fa;font-weight:600;">' + s.mat + '</td><td style="padding:13px 14px;color:#101828;">' + s.name + '</td><td style="padding:13px 14px;color:#4a5565;">' + s.promo + '</td><td style="padding:13px 14px;text-align:center;"><span style="background:#9810fa;color:#fff;padding:4px 12px;border-radius:10px;font-weight:700;font-size:13px;">' + Number(s.avg || 0).toFixed(2) + '/20</span></td><td style="padding:13px 14px;text-align:center;"><span style="background:' + statusBg + ';color:#fff;padding:5px 12px;border-radius:999px;font-weight:700;font-size:12px;display:inline-block;white-space:nowrap;line-height:1;">' + statusText + '</span></td><td style="padding:13px 14px;text-align:center;"><button onclick=\'viewStudent(' + JSON.stringify(s) + ')\' style="background:#fff;border:1.4px solid rgba(0,0,0,.12);border-radius:10px;padding:6px 20px;font-size:13px;font-weight:600;color:#101828;cursor:pointer;">View</button></td></tr>';
  }).join('');
}

function formatPercentDashboard(value) {
  return Number(value || 0).toFixed(2) + '%';
}

function formatGradeDashboard(value) {
  return Number(value || 0).toFixed(2) + '/20';
}

function computeMedianDashboard(values) {
  if (!Array.isArray(values) || !values.length) return 0;
  var sorted = values.slice().sort(function (a, b) { return a - b; });
  var mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 0) {
    return (sorted[mid - 1] + sorted[mid]) / 2;
  }
  return sorted[mid];
}

function computeStdDeviationDashboard(values) {
  if (!Array.isArray(values) || !values.length) return 0;
  var mean = values.reduce(function (sum, value) { return sum + value; }, 0) / values.length;
  var variance = values.reduce(function (sum, value) {
    var delta = value - mean;
    return sum + (delta * delta);
  }, 0) / values.length;
  return Math.sqrt(variance);
}

function updatePromotionHighlightsFromSeries(years, success, average, students) {
  if (!Array.isArray(years) || !years.length) return;
  var rows = years.map(function(y, i) {
    return {
      year: String(y),
      success: Number((success && success[i]) || 0),
      average: Number((average && average[i]) || 0),
      students: Number((students && students[i]) || 0),
    };
  }).filter(function(item) { return item.students > 0; });
  if (!rows.length) return;

  var best = rows.reduce(function(prev, cur) { return cur.success > prev.success ? cur : prev; }, rows[0]);
  var worst = rows.reduce(function(prev, cur) { return cur.success < prev.success ? cur : prev; }, rows[0]);

  var bestYear = document.getElementById('bestPromoYear');
  var bestSuccess = document.getElementById('bestPromoSuccess');
  var bestAvg = document.getElementById('bestPromoAvg');
  var bestStudents = document.getElementById('bestPromoStudents');
  var worstYear = document.getElementById('worstPromoYear');
  var worstSuccess = document.getElementById('worstPromoSuccess');
  var worstAvg = document.getElementById('worstPromoAvg');
  var worstStudents = document.getElementById('worstPromoStudents');

  if (bestYear) bestYear.textContent = best.year;
  if (bestSuccess) bestSuccess.textContent = formatPercentDashboard(best.success);
  if (bestAvg) bestAvg.textContent = formatGradeDashboard(best.average);
  if (bestStudents) bestStudents.textContent = String(best.students);

  if (worstYear) worstYear.textContent = worst.year;
  if (worstSuccess) worstSuccess.textContent = formatPercentDashboard(worst.success);
  if (worstAvg) worstAvg.textContent = formatGradeDashboard(worst.average);
  if (worstStudents) worstStudents.textContent = String(worst.students);
}

function updateModuleHighlightsFromTable(modules) {
  if (!Array.isArray(modules) || !modules.length) return;
  var hardest = modules.reduce(function(prev, cur) { return Number(cur.grade || 0) < Number(prev.grade || 0) ? cur : prev; }, modules[0]);
  var easiest = modules.reduce(function(prev, cur) { return Number(cur.grade || 0) > Number(prev.grade || 0) ? cur : prev; }, modules[0]);

  var hardCode = document.getElementById('hardModuleCode');
  var hardName = document.getElementById('hardModuleName');
  var hardAvg = document.getElementById('hardModuleAvg');
  var hardSuccess = document.getElementById('hardModuleSuccess');
  var hardDisp = document.getElementById('hardModuleDisp');
  if (hardCode) hardCode.textContent = String(hardest.code || 'N/A');
  if (hardName) hardName.textContent = String(hardest.name || 'N/A');
  if (hardAvg) hardAvg.textContent = formatGradeDashboard(hardest.grade);
  if (hardSuccess) hardSuccess.textContent = formatPercentDashboard(hardest.success);
  if (hardDisp) hardDisp.textContent = 'σ = ' + Number(hardest.disp || 0).toFixed(2);

  var easyCode = document.getElementById('easyModuleCode');
  var easyName = document.getElementById('easyModuleName');
  var easyAvg = document.getElementById('easyModuleAvg');
  var easySuccess = document.getElementById('easyModuleSuccess');
  var easyDisp = document.getElementById('easyModuleDisp');
  if (easyCode) easyCode.textContent = String(easiest.code || 'N/A');
  if (easyName) easyName.textContent = String(easiest.name || 'N/A');
  if (easyAvg) easyAvg.textContent = formatGradeDashboard(easiest.grade);
  if (easySuccess) easySuccess.textContent = formatPercentDashboard(easiest.success);
  if (easyDisp) easyDisp.textContent = 'σ = ' + Number(easiest.disp || 0).toFixed(2);
}

function updateStudentSummaryCards(allStudents, topStudents) {
  var top = Array.isArray(topStudents) && topStudents.length ? topStudents[0] : null;
  var topName = document.getElementById('studentTopName');
  var topAvg = document.getElementById('studentTopAvg');
  var topPromo = document.getElementById('studentTopPromo');
  var totalRanked = document.getElementById('studentTotalRanked');
  if (topName) topName.textContent = top ? String(top.name || 'N/A') : '-';
  if (topAvg) topAvg.textContent = top ? formatGradeDashboard(top.avg) : '-';
  if (topPromo) topPromo.textContent = top ? String(top.promo || 'N/A') : '-';
  if (totalRanked) totalRanked.textContent = String(Array.isArray(allStudents) ? allStudents.length : 0);
}

function updateModuleChartsFromBackendDashboard(topModules) {
  if (!Array.isArray(topModules) || typeof Chart === 'undefined') return;
  var labels = topModules.map(function(item) { return item.code; });
  var success = topModules.map(function(item) { return Number(item.success || 0); });
  var failure = topModules.map(function(item) { return Number(item.failure || 0); });
  var grades = topModules.map(function(item) { return Number(item.grade || 0); });

  var successChart = Chart.getChart('modSuccessChart');
  if (successChart) {
    successChart.data.labels = labels;
    successChart.data.datasets[0].data = success;
    successChart.data.datasets[1].data = failure;
    successChart.update();
  }
  var gradeChart = Chart.getChart('modGradeChart');
  if (gradeChart) {
    gradeChart.data.labels = labels;
    gradeChart.data.datasets[0].data = grades;
    gradeChart.update();
  }
}

function applyDashboardGenderValues(donutChart, male, female) {
  if (!donutChart || !donutChart.data || !donutChart.data.datasets || !donutChart.data.datasets[0]) return;
  var m = Number(male || 0);
  var f = Number(female || 0);
  var total = m + f;
  var ds = donutChart.data.datasets[0];
  var maleLabel = document.getElementById('dashGenderMaleLabel');
  var femaleLabel = document.getElementById('dashGenderFemaleLabel');
  if (!(total > 0)) {
    donutChart.data.labels = ['No data', 'No data'];
    ds.data = [1, 1];
    ds.backgroundColor = ['#cbd5e1', '#e2e8f0'];
    if (maleLabel) maleLabel.textContent = 'Male --';
    if (femaleLabel) femaleLabel.textContent = 'Female --';
  } else {
    donutChart.data.labels = ['Male', 'Female'];
    ds.data = [m, f];
    ds.backgroundColor = ['#00BFFF', '#ff2d9b'];
    if (maleLabel) maleLabel.textContent = 'Male ' + formatPercentDashboard(m);
    if (femaleLabel) femaleLabel.textContent = 'Female ' + formatPercentDashboard(f);
  }
}

async function loadDashboardOverviewFromBackend() {
  try {
    var payload = await fetchBackendJsonDashboard('/dashboard/overview');
    var allStudents = payload && payload.students && Array.isArray(payload.students.all) ? payload.students.all : [];
    var topStudents = payload && payload.students && Array.isArray(payload.students.top10) ? payload.students.top10 : [];
    var modulesTable = payload && payload.modules && Array.isArray(payload.modules.table) ? payload.modules.table : [];
    var topModules = payload && payload.modules && Array.isArray(payload.modules.top10_success) ? payload.modules.top10_success : [];
    var promotionSeries = payload && payload.promotion_series ? payload.promotion_series : null;
    var gender = payload && payload.gender_distribution ? payload.gender_distribution : null;
    var kpis = payload && payload.kpis ? payload.kpis : null;

    renderStudentsFromBackendDashboard(allStudents);
    renderTopStudentsFromBackendDashboard(topStudents);
    renderModulesFromBackendDashboard(modulesTable);
    updateModuleChartsFromBackendDashboard(topModules);
    updateModuleHighlightsFromTable(modulesTable);
    updateStudentSummaryCards(allStudents, topStudents);

    if (promotionSeries && typeof Chart !== 'undefined') {
      var yearsRaw = Array.isArray(promotionSeries.years) ? promotionSeries.years : [];
      var successRaw = Array.isArray(promotionSeries.success) ? promotionSeries.success : [];
      var failureRaw = Array.isArray(promotionSeries.failure) ? promotionSeries.failure : [];
      var averageRaw = Array.isArray(promotionSeries.average) ? promotionSeries.average : [];
      var studentsRaw = Array.isArray(promotionSeries.students) ? promotionSeries.students : [];
      var filtered = [];
      for (var pi = 0; pi < yearsRaw.length; pi++) {
        if (Number(studentsRaw[pi] || 0) > 0) {
          filtered.push({
            y: String(yearsRaw[pi]),
            s: Number(successRaw[pi] || 0),
            f: Number(failureRaw[pi] || 0),
            a: Number(averageRaw[pi] || 0),
          });
        }
      }
      var years = (filtered.length ? filtered.map(function(item) { return item.y; }) : yearsRaw.map(String));
      var success = (filtered.length ? filtered.map(function(item) { return item.s; }) : successRaw);
      var failure = (filtered.length ? filtered.map(function(item) { return item.f; }) : failureRaw);
      var average = (filtered.length ? filtered.map(function(item) { return item.a; }) : averageRaw);
      var studentsSeries = (filtered.length
        ? filtered.map(function(item) {
            var idx = yearsRaw.findIndex(function(y) { return String(y) === item.y; });
            return idx >= 0 ? Number(studentsRaw[idx] || 0) : 0;
          })
        : studentsRaw.map(function(v) { return Number(v || 0); }));
      var maxRate = Math.max(5, Math.ceil(Math.max.apply(null, success.concat(failure, [0])) / 10) * 10);
      var stepRate = maxRate <= 20 ? 2 : 10;

      var lineChart = Chart.getChart('lineChart');
      if (lineChart) {
        lineChart.data.labels = years;
        lineChart.data.datasets[0].data = success;
        if (lineChart.options && lineChart.options.scales && lineChart.options.scales.y) {
          lineChart.options.scales.y.max = maxRate;
          lineChart.options.scales.y.ticks.stepSize = stepRate;
        }
        lineChart.update();
      }

      var promoSuccessChart = Chart.getChart('promoSuccessChart');
      if (promoSuccessChart) {
        promoSuccessChart.data.labels = years;
        promoSuccessChart.data.datasets[0].data = success;
        promoSuccessChart.data.datasets[1].data = failure;
        if (promoSuccessChart.options && promoSuccessChart.options.scales && promoSuccessChart.options.scales.y) {
          promoSuccessChart.options.scales.y.max = maxRate;
          promoSuccessChart.options.scales.y.ticks.stepSize = stepRate;
        }
        promoSuccessChart.update();
      }

      var promoFailureChart = Chart.getChart('promoFailureChart');
      if (promoFailureChart) {
        promoFailureChart.data.labels = years;
        promoFailureChart.data.datasets[0].data = failure;
        if (promoFailureChart.options && promoFailureChart.options.scales && promoFailureChart.options.scales.y) {
          promoFailureChart.options.scales.y.max = maxRate;
          promoFailureChart.options.scales.y.ticks.stepSize = stepRate;
        }
        promoFailureChart.update();
      }

      var promoGradeChart = Chart.getChart('promoGradeChart');
      if (promoGradeChart) {
        promoGradeChart.data.labels = years;
        promoGradeChart.data.datasets[0].data = average;
        promoGradeChart.update();
      }

      updatePromotionHighlightsFromSeries(years, success, average, studentsSeries);
    }

    if (gender && typeof Chart !== 'undefined') {
      var donutChart = Chart.getChart('donutChart');
      if (donutChart) {
        var maleCount = Number(gender.male_count || 0);
        var femaleCount = Number(gender.female_count || 0);
        if (maleCount + femaleCount > 0) {
          applyDashboardGenderValues(donutChart, gender.male, gender.female);
        } else {
          applyDashboardGenderValues(donutChart, 0, 0);
        }
        donutChart.update();
      }
    }

    if (kpis) {
      var totalStudentsEl = document.getElementById('dashTotalStudentsValue');
      var totalPromotionsEl = document.getElementById('dashTotalPromotionsValue');
      var graduatesEl = document.getElementById('dashGraduatesValue');
      var nonGraduatesEl = document.getElementById('dashNonGraduatesValue');
      var totalStudentsSubEl = document.getElementById('dashTotalStudentsSub');
      var totalPromotionsSubEl = document.getElementById('dashTotalPromotionsSub');
      var graduatesSubEl = document.getElementById('dashGraduatesSub');
      var nonGraduatesSubEl = document.getElementById('dashNonGraduatesSub');
      var graduationRateEl = document.getElementById('dashGraduationRateValue');
      var failureRateEl = document.getElementById('dashFailureRateValue');
      var avgFinalGradeEl = document.getElementById('dashAvgFinalGradeValue');
      var medianGradeEl = document.getElementById('dashMedianGradeValue');
      var stdDeviationEl = document.getElementById('dashStdDeviationValue');
      var documentsEl = document.getElementById('dashDocumentsValue');
      var documentsSubEl = document.getElementById('dashDocumentsSub');

      var promotionStudents = (promotionSeries && Array.isArray(promotionSeries.students))
        ? promotionSeries.students
        : [];
      var promotionCount = promotionStudents.filter(function (count) {
        return Number(count || 0) > 0;
      }).length;

      var studentGrades = allStudents
        .map(function (item) { return Number(item && item.avg); })
        .filter(function (value) { return Number.isFinite(value); });

      var medianGrade = Number(kpis.median_grade);
      var stdDeviation = Number(kpis.std_deviation);
      if (!Number.isFinite(medianGrade)) {
        medianGrade = computeMedianDashboard(studentGrades);
      }
      if (!Number.isFinite(stdDeviation)) {
        stdDeviation = computeStdDeviationDashboard(studentGrades);
      }
      var studentsCount = Number(kpis.students_count || 0);
      var graduatesCount = Number(kpis.graduates_count);
      var nonGraduatesCount = Number(kpis.non_graduates_count);
      if (!Number.isFinite(graduatesCount)) {
        graduatesCount = Math.round((studentsCount * Number(kpis.success_rate || 0)) / 100);
      }
      if (!Number.isFinite(nonGraduatesCount)) {
        nonGraduatesCount = Math.max(0, studentsCount - graduatesCount);
      }
      if (Number.isFinite(Number(kpis.promotions_count))) {
        promotionCount = Number(kpis.promotions_count);
      }

      if (totalStudentsEl) totalStudentsEl.textContent = String(studentsCount);
      if (totalPromotionsEl) totalPromotionsEl.textContent = String(promotionCount);
      if (graduatesEl) graduatesEl.textContent = String(graduatesCount);
      if (nonGraduatesEl) nonGraduatesEl.textContent = String(nonGraduatesCount);
      if (totalStudentsSubEl) totalStudentsSubEl.textContent = 'Loaded from backend';
      if (totalPromotionsSubEl) totalPromotionsSubEl.textContent = 'Loaded from backend';
      if (graduatesSubEl) graduatesSubEl.textContent = 'Students admitted';
      if (nonGraduatesSubEl) nonGraduatesSubEl.textContent = 'Students not admitted';
      if (graduationRateEl) graduationRateEl.textContent = Number(kpis.success_rate || 0).toFixed(2) + '%';
      if (failureRateEl) failureRateEl.textContent = Number(kpis.failure_rate || 0).toFixed(2) + '%';
      if (avgFinalGradeEl) avgFinalGradeEl.textContent = Number(kpis.avg_grade || 0).toFixed(2) + '/20';
      if (medianGradeEl) medianGradeEl.textContent = Number(medianGrade || 0).toFixed(2) + '/20';
      if (stdDeviationEl) stdDeviationEl.textContent = Number(stdDeviation || 0).toFixed(2);
      if (documentsEl) documentsEl.textContent = String(kpis.documents_count || 0);
      if (documentsSubEl) documentsSubEl.textContent = 'Completed batches';
    }
  } catch (err) {
    console.error('Dashboard backend integration failed:', err);
  }
}





