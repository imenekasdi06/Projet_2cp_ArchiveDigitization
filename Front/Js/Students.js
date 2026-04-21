(function () {
  var PAGE_SIZE = 15;
  var currentPage = 1;
  var totalStudents = 0;
  var currentRows = [];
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

  function getAcademicYear(graduationYear) {
    var year = Number(graduationYear);
    if (!Number.isFinite(year) || year <= 1) return 'Academic Year: 1978-1979';
    return 'Academic Year: ' + (year - 1) + '-' + year;
  }

  function formatFormationLine(student) {
    var spec  = String(student.specialization || 'N/A').trim();
    var group = String(student.group || 'A').trim() || 'A';
    return 'Formation: ' + spec + ' - Group ' + group;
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
      var id = Number(trigger.getAttribute('data-id'));
      if (!Number.isFinite(id)) return;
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

  async function viewProfile(studentId) {
    var student = currentRows.find(function (item) {
      return Number(item.student_id) === Number(studentId);
    });

    if (!student) {
      try {
        student = await api.getStudentById(studentId);
      } catch (_err) {
        alert('Unable to load student profile details.');
        return;
      }
    }

    var mat      = String(student.matricule || 'N/A');
    var matNum   = mat.replace('/', '');
    var spec     = String(student.specialization || 'N/A').trim();
    var diplomaRaw = String(student.diploma || 'Ingenieur').trim();
    var diplomaFull = normalizeText(diplomaRaw) === 'ingenieur'
      ? 'Ingenieur en Informatique'
      : diplomaRaw;
    var jury      = String(student.jury_decision || 'Admis');
    var juryLabel = formatJuryLabel(jury);

    var matriculeEl       = document.getElementById('prof-matricule');
    var nameEl            = document.getElementById('prof-name');
    var diplomaEl         = document.getElementById('prof-diploma');
    var specEl            = document.getElementById('prof-spec');
    var resultEl          = document.getElementById('prof-result');
    var yearEl            = document.getElementById('prof-year');
    var yearHeaderEl      = document.getElementById('prof-year-header');
    var formationLineEl   = document.getElementById('prof-formation-line');
    var juryBadgeEl       = document.getElementById('prof-jury-badge');
    var graduationStatusEl = document.getElementById('prof-graduation-status');

    if (matriculeEl)     matriculeEl.textContent = matNum;
    if (nameEl)          nameEl.textContent = (student.last_name || '') + ' ' + (student.first_name || '');
    if (diplomaEl)       diplomaEl.textContent = diplomaFull;
    if (specEl)          specEl.textContent = spec + (specName(spec) !== spec ? ' - ' + specName(spec) : '');
    if (resultEl)        resultEl.textContent = diplomaFull + ' - ' + spec;
    if (yearEl)          yearEl.textContent = String(student.graduation || 'N/A');
    if (yearHeaderEl)    yearHeaderEl.textContent = getAcademicYear(student.graduation);
    if (formationLineEl) formationLineEl.textContent = formatFormationLine(student);

    if (juryBadgeEl) {
      juryBadgeEl.textContent = juryLabel;
      juryBadgeEl.classList.remove('badge-admitted', 'badge-retake');
      juryBadgeEl.classList.add(buildStatusClass(jury));
    }

    if (graduationStatusEl) {
      graduationStatusEl.textContent = normalizeText(jury) === 'admis' ? 'Graduated' : 'Retake';
      graduationStatusEl.classList.remove('badge-admitted', 'badge-retake');
      graduationStatusEl.classList.add(buildStatusClass(jury));
    }

    var studentsPage = document.getElementById('page-students');
    var profilePage  = document.getElementById('page-profile');
    if (studentsPage) studentsPage.classList.remove('active');
    if (profilePage)  profilePage.classList.add('active');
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
    if (btn && sidebar) {
      btn.addEventListener('click', function () {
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

    academicYearSelect.addEventListener('change', syncAcademicYear);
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
    if (!exportBtn || exportBtn.dataset.bound === 'true') return;

    exportBtn.dataset.bound = 'true';
    exportBtn.addEventListener('click', function () {
      var currentTitle = document.title;
      document.title = 'Academic Transcript';
      window.print();
      setTimeout(function () {
        document.title = currentTitle;
      }, 300);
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
  setupAcademicYearSelect();
  setupTranscriptExport();
  loadStudents();
})();
