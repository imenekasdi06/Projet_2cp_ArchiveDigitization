(function () {
  var PAGE_SIZE = 15;
  var currentPage = 1;
  var totalStudents = 0;
  var currentRows = [];
  var currentProfileStudentId = null;
  var suppressAcademicYearChange = false;
  var api = new window.DigitizationApiClient();

  function normalizeText(value) {
    return String(value || '').trim().toLowerCase();
  }

  function setCurrentDate() {
    var currentDateEl = document.getElementById('currentDate');
    if (!currentDateEl) return;
    var now = new Date();
    currentDateEl.textContent = now.toLocaleDateString('en-US', {
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    });
  }

  function formatJuryLabel(value) {
    var raw = String(value || '').trim();
    if (!raw || raw.toUpperCase() === 'N/A') return 'N/A';
    if (normalizeText(raw) === 'admis') return 'Admis';
    return raw;
  }

  function buildStatusClass(value) {
    return normalizeText(value) === 'admis' ? 'badge-admitted' : 'badge-retake';
  }

  function specName(code) {
    var m = {
      AH:  'Architecture Hardware',
      IH:  'Informatique Hardware',
      TRC: 'Telecommunications et Reseaux',
      OI:  'Optique et Instrumentation'
    };
    return m[String(code || '').trim()] || String(code || '');
  }

  function formatFormationLine(student) {
    var spec  = String(student.specialization || 'N/A').trim();
    var group = String(student.group || 'A').trim() || 'A';
    return 'Formation: ' + spec + ' - Group ' + group;
  }

  function formatNumber(value) {
    var num = Number(value);
    return Number.isFinite(num) ? num.toFixed(2) : 'N/A';
  }

  function escapeHtml(value) {
    return String(value || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function buildGradeStatusClass(statusCode) {
    return statusCode === 'validated' ? 'badge-admitted' : 'badge-failed';
  }

  function renderPeriods(periods) {
    var container = document.getElementById('profilePeriodsContainer');
    if (!container) return;

    var list = Array.isArray(periods) ? periods : [];
    if (!list.length) {
      container.innerHTML = '<div style="padding:12px;color:#6B7280;">No semester data available for this academic year.</div>';
      return;
    }

    container.innerHTML = list.map(function (period, index) {
      var modules = Array.isArray(period.modules) ? period.modules : [];
      var label = String(period.label || ('Semester ' + (index + 1)));
      var isS1 = normalizeText(label) === 's1' || normalizeText(label).indexOf('1') !== -1;
      var tableClass = isS1 ? 'modules-table semestre-1' : 'sem2-table';
      var finalClass = isS1 ? 'sem1-final' : 'sem2-final';
      var statusClass = isS1 ? 'sem1-status' : 'sem2-status';

      var rowsHtml = modules.map(function (item) {
        var statusLabel = String(item.status || 'N/A');
        var statusCode = String(item.status_code || '').trim().toLowerCase();
        var badgeClass = statusCode === 'validated' || statusCode === 'failed'
          ? buildGradeStatusClass(statusCode)
          : 'badge-retake';

        return '<tr>' +
          '<td><div class="mod-code">' + escapeHtml(item.module || 'N/A') + '</div></td>' +
          '<td><div class="mod-subject">' + escapeHtml(item.subject || 'N/A') + '</div></td>' +
          '<td>' + escapeHtml(item.coef == null ? 'N/A' : String(item.coef)) + '</td>' +
          '<td class="mod-final ' + finalClass + '">' + escapeHtml(formatNumber(item.final)) + '</td>' +
          '<td class="' + statusClass + '"><span class="status-badge ' + badgeClass + '">' + escapeHtml(statusLabel) + '</span></td>' +
          '</tr>';
      }).join('');

      if (!rowsHtml) {
        rowsHtml = '<tr><td colspan="5" style="text-align:center;padding:12px;color:#6B7280;">No modules found for this semester.</td></tr>';
      }

      return '<div class="semester-section">' +
        '<div class="sem-title-row">' +
          '<div class="sem-title">' + escapeHtml(label) + '</div>' +
          '<div class="sem-count">(' + modules.length + ' modules)</div>' +
        '</div>' +
        '<table class="' + tableClass + '">' +
          '<thead><tr>' +
            '<th>Module</th><th>Subject</th><th>Coef.</th>' +
            '<th class="' + finalClass + '">Final</th>' +
            '<th class="' + statusClass + '">Status</th>' +
          '</tr></thead>' +
          '<tbody>' + rowsHtml + '</tbody>' +
        '</table>' +
      '</div>';
    }).join('');
  }

  function setAcademicYearOptions(years, selectedYear) {
    var select = document.getElementById('academicYearSelect');
    var valueEl = document.getElementById('academicYearValue');
    if (!select || !valueEl) return;

    var options = Array.isArray(years) ? years : [];
    suppressAcademicYearChange = true;

    if (!options.length) {
      select.innerHTML = '<option value="">N/A</option>';
      select.value = '';
      valueEl.textContent = 'N/A';
      suppressAcademicYearChange = false;
      return;
    }

    select.innerHTML = options.map(function (year) {
      var y = String(year || '').trim();
      return '<option value="' + escapeHtml(y) + '">' + escapeHtml(y) + '</option>';
    }).join('');

    if (selectedYear && options.indexOf(selectedYear) !== -1) {
      select.value = selectedYear;
    } else {
      select.value = options[options.length - 1];
    }

    valueEl.textContent = select.value || 'N/A';
    suppressAcademicYearChange = false;
  }

  function applyProfileData(profile) {
    var data = profile || {};

    var mat = String(data.matricule || 'N/A');
    var matNum = mat.replace('/', '');
    var spec = String(data.specialization || 'N/A').trim();
    var jury = String(data.jury_decision || 'N/A');
    var juryLabel = formatJuryLabel(jury);
    var graduationStatus = String(data.graduation_status || 'N/A');

    var matriculeEl = document.getElementById('prof-matricule');
    var nameEl = document.getElementById('prof-name');
    var diplomaEl = document.getElementById('prof-diploma');
    var specEl = document.getElementById('prof-spec');
    var resultEl = document.getElementById('prof-result');
    var yearEl = document.getElementById('prof-year');
    var academicLevelEl = document.getElementById('academicYearLevelValue');
    var formationLineEl = document.getElementById('prof-formation-line');
    var juryBadgeEl = document.getElementById('prof-jury-badge');
    var graduationStatusEl = document.getElementById('prof-graduation-status');
    var yearlyAverageEl = document.getElementById('prof-yearly-average');
    var yearlyRankEl = document.getElementById('prof-yearly-rank');
    var noteDeStageEl = document.getElementById('prof-note-de-stage');
    var retakeEl = document.getElementById('prof-retake');

    if (matriculeEl) matriculeEl.textContent = matNum;
    if (nameEl) nameEl.textContent = (data.last_name || '') + ' ' + (data.first_name || '');
    if (diplomaEl) diplomaEl.textContent = 'Ingenieur en Informatique';
    if (specEl) specEl.textContent = spec + (specName(spec) !== spec ? ' - ' + specName(spec) : '');
    if (resultEl) resultEl.textContent = String(data.overall_result || ('Ingenieur en Informatique - ' + spec));
    if (yearEl) yearEl.textContent = String(data.graduation_year || 'N/A');
    if (academicLevelEl) academicLevelEl.textContent = String(data.selected_level || 'N/A');
    if (formationLineEl) formationLineEl.textContent = String(data.formation_line || formatFormationLine(data));
    if (yearlyAverageEl) yearlyAverageEl.textContent = formatNumber(data.yearly_average);
    if (yearlyRankEl) yearlyRankEl.textContent = data.yearly_rank == null ? 'N/A' : String(data.yearly_rank);
    if (noteDeStageEl) noteDeStageEl.textContent = data.note_de_stage == null ? 'N/A' : String(data.note_de_stage);
    if (retakeEl) retakeEl.textContent = data.retake ? 'Yes' : 'No';

    if (juryBadgeEl) {
      juryBadgeEl.textContent = juryLabel;
      juryBadgeEl.classList.remove('badge-admitted', 'badge-retake');
      juryBadgeEl.classList.add(buildStatusClass(jury));
    }

    if (graduationStatusEl) {
      graduationStatusEl.textContent = graduationStatus;
      graduationStatusEl.classList.remove('badge-admitted', 'badge-retake');
      graduationStatusEl.classList.add(normalizeText(graduationStatus) === 'graduated' ? 'badge-admitted' : 'badge-retake');
    }

    setAcademicYearOptions(data.academic_years || [], data.selected_academic_year || '');
    renderPeriods(data.periods || []);

    // Show export button only when a profile is loaded
    try {
      var exportBtn = document.querySelector('.transcript-btn');
      if (exportBtn) exportBtn.style.display = 'inline-flex';
    } catch (e) {
      /* ignore */
    }
  }

  function getSearchValue() {
    var el = document.getElementById('searchInput');
    return el ? String(el.value || '').trim() : '';
  }

  function getDiplomaFilter() {
    var el = document.getElementById('diplomaFilter');
    return el ? String(el.value || '').trim() : '';
  }

  function getSpecFilter() {
    var el = document.getElementById('specFilter');
    return el ? String(el.value || '').trim() : '';
  }

  function updateSpecFilterOptions(items) {
    var select = document.getElementById('specFilter');
    if (!select) return;

    var selected = String(select.value || '');
    var values = {};
    (Array.isArray(items) ? items : []).forEach(function (item) {
      var spec = String(item && item.specialization || '').trim();
      if (spec && spec.toUpperCase() !== 'N/A') values[spec] = true;
    });

    var options = Object.keys(values).sort();
    var html = ['<option value="">All Specs</option>'];
    options.forEach(function (spec) {
      html.push('<option value="' + spec + '">' + spec + '</option>');
    });
    select.innerHTML = html.join('');

    if (selected && values[selected]) select.value = selected;
  }

  function renderTable() {
    var tbody      = document.getElementById('tableBody');
    var resultsCount = document.getElementById('resultsCount');
    var pagInfo    = document.getElementById('pagInfo');
    var prevBtn    = document.getElementById('prevBtn');
    var nextBtn    = document.getElementById('nextBtn');

    if (!tbody || !resultsCount || !pagInfo || !prevBtn || !nextBtn) return;

    if (!currentRows.length) {
      tbody.innerHTML = '<tr><td colspan="11" style="text-align:center;padding:18px;color:#6B7280;">No students found.</td></tr>';
      resultsCount.textContent = 'Showing 0 of ' + totalStudents + ' students';
      pagInfo.textContent = '0 - 0';
      prevBtn.disabled = true;
      nextBtn.disabled = true;
      return;
    }

    var start = ((currentPage - 1) * PAGE_SIZE) + 1;
    var end   = start + currentRows.length - 1;

    resultsCount.textContent = 'Showing ' + totalStudents + ' of ' + totalStudents + ' students';
    pagInfo.textContent = start + ' - ' + end;
    prevBtn.disabled = currentPage <= 1;
    nextBtn.disabled = end >= totalStudents;

    tbody.innerHTML = currentRows.map(function (s) {
      var jury = String(s.jury_decision || 'N/A');
      var badgeClass = buildStatusClass(jury);

      return '<tr>' +
        '<td><span class="cell-id" data-id="' + s.student_id + '">' + s.student_id + '</span></td>' +
        '<td><span class="cell-mono">' + (s.matricule || 'N/A') + '</span></td>' +
        '<td>' + (s.last_name  || 'N/A') + '</td>' +
        '<td>' + (s.first_name || 'N/A') + '</td>' +
        '<td>' + (s.diploma    || 'Ingenieur') + '</td>' +
        '<td><span class="spec-badge">' + (s.specialization || 'N/A') + '</span></td>' +
        '<td><span class="cell-formation">' + (s.formation || 'N/A') + '</span></td>' +
        '<td>' + (s.group      || 'N/A') + '</td>' +
        '<td>' + (s.graduation || 'N/A') + '</td>' +
        '<td><span class="status-badge ' + badgeClass + '">' + formatJuryLabel(jury) + '</span></td>' +
        '<td><button class="btn-view" data-id="' + s.student_id + '">' +
          '<svg viewBox="0 0 15 15" fill="none" xmlns="http://www.w3.org/2000/svg"><g clip-path="url(#view-profile-clip)"><path d="M1.2407 7.42268C1.1906 7.28771 1.1906 7.13925 1.2407 7.00428C1.72865 5.82114 2.55692 4.80954 3.62049 4.0977C4.68405 3.38587 5.93505 3.00586 7.21485 3.00586C8.49466 3.00586 9.74564 3.38587 10.8092 4.0977C11.8728 4.80954 12.701 5.82114 13.189 7.00428C13.2391 7.13925 13.2391 7.28771 13.189 7.42268C12.701 8.60581 11.8728 9.61743 10.8092 10.3293C9.74564 11.0411 8.49466 11.4211 7.21485 11.4211C5.93505 11.4211 4.68405 11.0411 3.62049 10.3293C2.55692 9.61743 1.72865 8.60581 1.2407 7.42268Z" stroke="#0A0A0A" stroke-width="1.20229" stroke-linecap="round" stroke-linejoin="round"/><path d="M7.21431 9.018C8.21059 9.018 9.01823 8.21035 9.01823 7.21408C9.01823 6.2178 8.21059 5.41016 7.21431 5.41016C6.21804 5.41016 5.4104 6.2178 5.4104 7.21408C5.4104 8.21035 6.21804 9.018 7.21431 9.018Z" stroke="#0A0A0A" stroke-width="1.20229" stroke-linecap="round" stroke-linejoin="round"/></g><defs><clipPath id="view-profile-clip"><rect width="14.4274" height="14.4274" fill="white"/></clipPath></defs></svg>' +
          'View Profile</button></td>' +
        '</tr>';
    }).join('');

    tbody.onclick = function (event) {
      var trigger = event.target.closest('[data-id]');
      if (!trigger) return;
      var id = String(trigger.getAttribute('data-id') || '').trim();
      if (!id) return;
      viewProfile(id);
    };
  }

  function renderError(message) {
    var tbody        = document.getElementById('tableBody');
    var resultsCount = document.getElementById('resultsCount');
    var pagInfo      = document.getElementById('pagInfo');
    var prevBtn      = document.getElementById('prevBtn');
    var nextBtn      = document.getElementById('nextBtn');

    if (tbody) {
      tbody.innerHTML = '<tr><td colspan="11" style="text-align:center;padding:18px;color:#B42318;">' +
        String(message || 'Failed to load students.') + '</td></tr>';
    }
    if (resultsCount) resultsCount.textContent = 'Showing 0 of 0 students';
    if (pagInfo)      pagInfo.textContent = '0 - 0';
    if (prevBtn)      prevBtn.disabled = true;
    if (nextBtn)      nextBtn.disabled = true;
  }

  async function loadStudents() {
    var tbody = document.getElementById('tableBody');
    if (tbody) {
      tbody.innerHTML = '<tr><td colspan="11" style="text-align:center;padding:18px;color:#6B7280;">Loading students...</td></tr>';
    }

    var query   = getSearchValue();
    var spec    = getSpecFilter();
    var diploma = getDiplomaFilter();

    try {
      var response = await api.getStudents({
        q:             query   || undefined,
        specialization: spec   || undefined,
        diploma:        diploma || undefined,
        page:           currentPage,
        pageSize:       PAGE_SIZE,
      });

      currentRows   = Array.isArray(response.items) ? response.items : [];
      totalStudents = Number(response.total || 0);

      if (!spec) updateSpecFilterOptions(currentRows);

      renderTable();
    } catch (error) {
      renderError(error && error.message ? error.message : 'Failed to load students from backend.');
    }
  }

  async function loadProfile(studentId, academicYear) {
    var container = document.getElementById('profilePeriodsContainer');
    if (container) {
      container.innerHTML = '<div style="padding:12px;color:#6B7280;">Loading profile...</div>';
    }

    var payload = {};
    if (academicYear) payload.academicYear = academicYear;
    var profile = await api.getStudentProfile(studentId, payload);
    applyProfileData(profile);
  }

  async function viewProfile(studentId) {
    currentProfileStudentId = String(studentId || '').trim();
    if (!currentProfileStudentId) {
      alert('Invalid student id');
      return;
    }

    try {
      await loadProfile(currentProfileStudentId);
    } catch (_err) {
      alert('Unable to load student profile details.');
      return;
    }

    var studentsPage = document.getElementById('page-students');
    var profilePage = document.getElementById('page-profile');
    if (studentsPage) studentsPage.classList.remove('active');
    if (profilePage) profilePage.classList.add('active');
  }

  async function openProfileFromQuery() {
    var search = window.location && window.location.search ? window.location.search : '';
    if (!search) return;

    var params = new URLSearchParams(search);
    var studentId = String(params.get('student_id') || '').trim();
    if (!studentId) return;

    try {
      await viewProfile(studentId);
    } finally {
      if (window.history && window.history.replaceState) {
        var cleanUrl = window.location.pathname;
        window.history.replaceState({}, document.title, cleanUrl);
      }
    }
  }

  function showStudentsList() {
    var profilePage  = document.getElementById('page-profile');
    var studentsPage = document.getElementById('page-students');
    if (profilePage)  profilePage.classList.remove('active');
    if (studentsPage) studentsPage.classList.add('active');
  }

  function setActive(el) {
    document.querySelectorAll('.nav-item').forEach(function (n) {
      n.classList.remove('active');
    });
    if (!el) return;
    el.classList.add('active');

    var label     = el.querySelector('.nav-label');
    var pageTitle = document.getElementById('pageTitle');
    if (!label) return;

    var text = String(label.textContent || '').trim();
    if (pageTitle) pageTitle.textContent = text;

    if (normalizeText(text) === 'students') showStudentsList();
  }

  function initSidebar() {
    var sidebar = document.getElementById('sidebar');
    var btn     = document.getElementById('collapseBtn');
    var logoRow = sidebar ? sidebar.querySelector('.sidebar-logo') : null;
    if (btn && sidebar) {
      btn.addEventListener('click', function (event) {
        event.preventDefault();
        event.stopPropagation();
        sidebar.classList.toggle('collapsed');
      });
    }

    var logoImg = sidebar ? sidebar.querySelector('.sidebar-logo-img') : null;
    if (logoImg && sidebar) {
      logoImg.style.cursor = 'pointer';
      logoImg.addEventListener('click', function () {
        sidebar.classList.remove('collapsed');
      });
    }

    var esi = sidebar ? sidebar.querySelector('.esi') : null;
    if (esi && sidebar) {
      esi.style.cursor = 'pointer';
      esi.addEventListener('click', function () {
        sidebar.classList.remove('collapsed');
      });
    }

    if (logoRow && sidebar) {
      logoRow.style.cursor = 'pointer';
      logoRow.addEventListener('click', function (event) {
        if (btn && (event.target === btn || btn.contains(event.target))) {
          return;
        }
        sidebar.classList.remove('collapsed');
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

  function setupAcademicYearSelect() {
    var academicYearSelect = document.getElementById('academicYearSelect');
    var academicYearValue  = document.getElementById('academicYearValue');
    var academicYearCard   = document.querySelector('.year-select-card');

    if (!academicYearSelect || !academicYearValue || academicYearSelect.dataset.bound === 'true') return;

    function syncAcademicYear() {
      academicYearValue.textContent = academicYearSelect.value;
    }

    academicYearSelect.dataset.bound = 'true';
    syncAcademicYear();

    academicYearSelect.addEventListener('change', async function () {
      syncAcademicYear();
      if (suppressAcademicYearChange || !currentProfileStudentId) return;
      try {
        await loadProfile(currentProfileStudentId, academicYearSelect.value);
      } catch (_err) {
        alert('Unable to load selected academic year.');
      }
    });
    academicYearSelect.addEventListener('click',  function (e) { e.stopPropagation(); });

    if (academicYearCard) {
      academicYearCard.addEventListener('click', function (e) {
        if (e.target === academicYearSelect) return;
        if (typeof academicYearSelect.showPicker === 'function') {
          academicYearSelect.showPicker();
        } else {
          academicYearSelect.focus();
          academicYearSelect.click();
        }
      });
    }
  }

  function setupTranscriptExport() {
    var exportBtn = document.querySelector('.transcript-btn');
    var academicYearSelect = document.getElementById('academicYearSelect');

    if (!exportBtn || exportBtn.dataset.bound === 'true') return;

    exportBtn.dataset.bound = 'true';
    exportBtn.addEventListener('click', function () {
      if (!currentProfileStudentId) {
        alert('Open a student profile first.');
        return;
      }

      var academicYear = academicYearSelect ? String(academicYearSelect.value || '').trim() : '';
      var reportPath = '/students/' + encodeURIComponent(currentProfileStudentId) + '/report';
      var reportUrl = api._buildUrl(reportPath);
      if (academicYear) {
        reportUrl += (reportUrl.indexOf('?') === -1 ? '?' : '&') + 'academic_year=' + encodeURIComponent(academicYear);
      }

      window.location.href = reportUrl;
    });
  }

  function filterTable() {
    currentPage = 1;
    loadStudents();
  }

  function changePage(direction) {
    var next    = currentPage + Number(direction || 0);
    if (next < 1) return;

    var maxPage = Math.max(1, Math.ceil(totalStudents / PAGE_SIZE));
    if (next > maxPage) return;

    currentPage = next;
    loadStudents();
  }

  // Expose globals
  window.filterTable       = filterTable;
  window.changePage        = changePage;
  window.viewProfile       = viewProfile;
  window.showStudentsList  = showStudentsList;
  window.setActive         = setActive;

  // Init
  setCurrentDate();
  initSidebar();
  syncSidebarActiveByPath();
  setupAcademicYearSelect();
  setupTranscriptExport();
  loadStudents();
  openProfileFromQuery();
})();
