(function () {
  var api = new window.DigitizationApiClient();
  var conflicts = [];
  var currentConflictId = null;

  var statusFilter = document.getElementById('statusFilter');
  var refreshBtn = document.getElementById('refreshBtn');
  var conflictCount = document.getElementById('conflictCount');
  var conflictList = document.getElementById('conflictList');
  var detailEmpty = document.getElementById('detailEmpty');
  var detailContent = document.getElementById('detailContent');
  var conflictMeta = document.getElementById('conflictMeta');

  var candidateStudentId = document.getElementById('candidateStudentId');
  var ownerStudentId = document.getElementById('ownerStudentId');
  var candidateProfile = document.getElementById('candidateProfile');
  var ownerProfile = document.getElementById('ownerProfile');

  var targetStudentSelect = document.getElementById('targetStudentSelect');
  var selectedMatriculeInput = document.getElementById('selectedMatriculeInput');
  var chooseMatriculeBtn = document.getElementById('chooseMatriculeBtn');

  var sourceStudentSelect = document.getElementById('sourceStudentSelect');
  var targetMergeStudentSelect = document.getElementById('targetMergeStudentSelect');
  var mergeMatriculeInput = document.getElementById('mergeMatriculeInput');
  var mergeStudentsBtn = document.getElementById('mergeStudentsBtn');

  function escapeHtml(value) {
    return String(value || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function toDateLabel(value) {
    if (!value) {
      return 'N/A';
    }
    try {
      var d = new Date(value);
      if (Number.isNaN(d.getTime())) {
        return String(value);
      }
      return d.toLocaleString();
    } catch (_err) {
      return String(value);
    }
  }

  function getCurrentStatusFilter() {
    return String(statusFilter && statusFilter.value || 'open').trim() || 'open';
  }

  function setCurrentDate() {
    var currentDateEl = document.getElementById('currentDate');
    if (!currentDateEl) {
      return;
    }
    var now = new Date();
    currentDateEl.textContent = now.toLocaleDateString('en-US', {
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric'
    });
  }

  function initSidebar() {
    var sidebar = document.getElementById('sidebar');
    var collapseBtn = document.getElementById('collapseBtn');

    if (sidebar && collapseBtn) {
      collapseBtn.addEventListener('click', function () {
        sidebar.classList.toggle('collapsed');
      });
    }

    if (sidebar) {
      var logo = sidebar.querySelector('.sidebar-logo-img');
      if (logo) {
        logo.style.cursor = 'pointer';
        logo.addEventListener('click', function () {
          sidebar.classList.remove('collapsed');
        });
      }

      var compactLogo = sidebar.querySelector('.esi');
      if (compactLogo) {
        compactLogo.style.cursor = 'pointer';
        compactLogo.addEventListener('click', function () {
          sidebar.classList.remove('collapsed');
        });
      }
    }
  }

  function setNotice(message, ok) {
    var old = document.querySelector('.notice');
    if (old && old.parentNode) {
      old.parentNode.removeChild(old);
    }

    var notice = document.createElement('div');
    notice.className = 'notice ' + (ok ? 'ok' : 'err');
    notice.textContent = message;

    var parent = detailContent && !detailContent.classList.contains('hidden')
      ? detailContent
      : (detailEmpty || document.body);
    parent.appendChild(notice);

    window.setTimeout(function () {
      if (notice.parentNode) {
        notice.parentNode.removeChild(notice);
      }
    }, 4500);
  }

  function profileLines(profile) {
    if (!profile || typeof profile !== 'object') {
      return '<div>Profile unavailable.</div>';
    }

    var years = Array.isArray(profile.academic_years) ? profile.academic_years.join(', ') : 'N/A';
    var periods = Array.isArray(profile.periods) ? profile.periods.length : 0;

    var lines = [
      '<div><strong>Name:</strong> ' + escapeHtml((profile.last_name || '') + ' ' + (profile.first_name || '')) + '</div>',
      '<div><strong>Matricule:</strong> ' + escapeHtml(profile.matricule || 'N/A') + '</div>',
      '<div><strong>Specialization:</strong> ' + escapeHtml(profile.specialization || 'N/A') + '</div>',
      '<div><strong>Group:</strong> ' + escapeHtml(profile.group || 'N/A') + '</div>',
      '<div><strong>Jury Decision:</strong> ' + escapeHtml(profile.jury_decision || 'N/A') + '</div>',
      '<div><strong>Yearly Average:</strong> ' + escapeHtml(profile.yearly_average == null ? 'N/A' : String(profile.yearly_average)) + '</div>',
      '<div><strong>Yearly Rank:</strong> ' + escapeHtml(profile.yearly_rank == null ? 'N/A' : String(profile.yearly_rank)) + '</div>',
      '<div><strong>Academic Years:</strong> ' + escapeHtml(years || 'N/A') + '</div>',
      '<div><strong>Semesters in selected year:</strong> ' + escapeHtml(String(periods)) + '</div>'
    ];

    return lines.join('');
  }

  function renderConflictList() {
    if (!conflictList) {
      return;
    }

    conflictCount.textContent = String(conflicts.length);

    if (!conflicts.length) {
      conflictList.innerHTML = '<div class="empty-state">No conflicts found for this filter.</div>';
      currentConflictId = null;
      detailContent.classList.add('hidden');
      detailEmpty.classList.remove('hidden');
      return;
    }

    conflictList.innerHTML = conflicts.map(function (item) {
      var cid = String(item.conflict_id || '');
      var activeClass = cid === currentConflictId ? ' active' : '';
      var candidate = item.candidate_student || {};
      var owner = item.owner_student || {};
      var title = (candidate.last_name || candidate.nom || 'Candidate') + ' -> ' + (owner.last_name || owner.nom || 'Owner');

      return '<div class="conflict-item' + activeClass + '" data-id="' + escapeHtml(cid) + '">' +
        '<div class="conflict-item-title">' + escapeHtml(title) + '</div>' +
        '<div class="conflict-item-meta">Provided: ' + escapeHtml(item.provided_matricule || 'N/A') + '</div>' +
        '<div class="conflict-item-meta">Reason: ' + escapeHtml(item.reason || 'N/A') + '</div>' +
        '<div class="conflict-item-meta">Created: ' + escapeHtml(toDateLabel(item.created_at)) + '</div>' +
      '</div>';
    }).join('');
  }

  function setSelectOptions(selectEl, options, selectedValue) {
    if (!selectEl) {
      return;
    }

    selectEl.innerHTML = options.map(function (item) {
      var value = String(item.value || '');
      var label = String(item.label || value);
      var selected = value === String(selectedValue || '') ? ' selected' : '';
      return '<option value="' + escapeHtml(value) + '"' + selected + '>' + escapeHtml(label) + '</option>';
    }).join('');
  }

  function fillActionSelectors(conflict, detail) {
    var conflictData = conflict || {};
    var candidateProfileData = detail && detail.candidate_profile ? detail.candidate_profile : {};
    var ownerProfileData = detail && detail.owner_profile ? detail.owner_profile : {};

    var candidateId = String(conflictData.candidate_student_id || candidateProfileData.student_id || '').trim();
    var ownerId = String(conflictData.owner_student_id || ownerProfileData.student_id || '').trim();

    var candidateLabel = 'Candidate ' + (candidateId || 'N/A') + ' - ' + (candidateProfileData.last_name || conflictData.candidate_student && conflictData.candidate_student.last_name || 'N/A');
    var ownerLabel = 'Owner ' + (ownerId || 'N/A') + ' - ' + (ownerProfileData.last_name || conflictData.owner_student && conflictData.owner_student.last_name || 'N/A');

    var options = [];
    if (candidateId) {
      options.push({ value: String(candidateId), label: candidateLabel });
    }
    if (ownerId) {
      options.push({ value: String(ownerId), label: ownerLabel });
    }

    setSelectOptions(targetStudentSelect, options, candidateId || '');
    setSelectOptions(sourceStudentSelect, options, candidateId || '');
    setSelectOptions(targetMergeStudentSelect, options, ownerId || '');

    var defaultMatricule = String(conflictData.provided_matricule || ownerProfileData.matricule || candidateProfileData.matricule || '').trim();
    if (selectedMatriculeInput) {
      selectedMatriculeInput.value = defaultMatricule;
    }
    if (mergeMatriculeInput) {
      mergeMatriculeInput.value = defaultMatricule;
    }
  }

  async function loadConflictDetail(conflictId) {
    if (!conflictId) {
      return;
    }

    var detail = await api.getMatriculeConflictDetail(conflictId);
    var conflict = detail.conflict || {};
    var candidate = detail.candidate_profile || null;
    var owner = detail.owner_profile || null;

    detailEmpty.classList.add('hidden');
    detailContent.classList.remove('hidden');

    candidateStudentId.textContent = candidate && candidate.student_id ? String(candidate.student_id) : '-';
    ownerStudentId.textContent = owner && owner.student_id ? String(owner.student_id) : '-';

    candidateProfile.innerHTML = profileLines(candidate);
    ownerProfile.innerHTML = profileLines(owner);

    conflictMeta.innerHTML =
      '<strong>Conflict:</strong> ' + escapeHtml(conflict.conflict_id || 'N/A') +
      ' | <strong>Status:</strong> ' + escapeHtml(conflict.status || 'N/A') +
      ' | <strong>Provided:</strong> ' + escapeHtml(conflict.provided_matricule || 'N/A') +
      ' | <strong>Reason:</strong> ' + escapeHtml(conflict.reason || 'N/A');

    fillActionSelectors(conflict, detail);
  }

  async function loadConflicts() {
    try {
      var response = await api.getMatriculeConflicts(getCurrentStatusFilter());
      conflicts = Array.isArray(response.conflicts) ? response.conflicts : [];

      if (!conflicts.length) {
        currentConflictId = null;
      } else if (!currentConflictId || !conflicts.some(function (item) { return String(item.conflict_id || '') === currentConflictId; })) {
        currentConflictId = String(conflicts[0].conflict_id || '');
      }

      renderConflictList();

      if (currentConflictId) {
        await loadConflictDetail(currentConflictId);
      }
    } catch (err) {
      setNotice(String(err && err.message || 'Failed to load conflicts'), false);
    }
  }

  async function chooseMatricule() {
    if (!currentConflictId) {
      return;
    }

    var targetStudentId = String(targetStudentSelect && targetStudentSelect.value || '').trim();
    var selectedMatricule = String(selectedMatriculeInput && selectedMatriculeInput.value || '').trim();

    if (!targetStudentId || !selectedMatricule) {
      setNotice('Select target student and matricule first.', false);
      return;
    }

    try {
      await api.resolveMatriculeConflictChoose(currentConflictId, {
        target_student_id: targetStudentId,
        selected_matricule: selectedMatricule
      });
      setNotice('Matricule choice applied and conflict resolved.', true);
      await loadConflicts();
    } catch (err) {
      setNotice(String(err && err.message || 'Failed to resolve conflict'), false);
    }
  }

  async function mergeConflictStudents() {
    if (!currentConflictId) {
      return;
    }

    var sourceStudentId = String(sourceStudentSelect && sourceStudentSelect.value || '').trim();
    var targetStudentId = String(targetMergeStudentSelect && targetMergeStudentSelect.value || '').trim();
    var selectedMatricule = String(mergeMatriculeInput && mergeMatriculeInput.value || '').trim();

    if (!sourceStudentId || !targetStudentId) {
      setNotice('Select source and target students first.', false);
      return;
    }
    if (sourceStudentId === targetStudentId) {
      setNotice('Source and target students must be different.', false);
      return;
    }

    try {
      await api.resolveMatriculeConflictMerge(currentConflictId, {
        source_student_id: sourceStudentId,
        target_student_id: targetStudentId,
        selected_matricule: selectedMatricule || null
      });
      setNotice('Students merged and conflict resolved.', true);
      await loadConflicts();
    } catch (err) {
      setNotice(String(err && err.message || 'Failed to merge students'), false);
    }
  }

  function bindEvents() {
    if (refreshBtn) {
      refreshBtn.addEventListener('click', function () {
        loadConflicts();
      });
    }

    if (statusFilter) {
      statusFilter.addEventListener('change', function () {
        loadConflicts();
      });
    }

    if (conflictList) {
      conflictList.addEventListener('click', function (event) {
        var item = event.target.closest('.conflict-item');
        if (!item) {
          return;
        }
        currentConflictId = String(item.getAttribute('data-id') || '');
        renderConflictList();
        loadConflictDetail(currentConflictId);
      });
    }

    if (chooseMatriculeBtn) {
      chooseMatriculeBtn.addEventListener('click', chooseMatricule);
    }

    if (mergeStudentsBtn) {
      mergeStudentsBtn.addEventListener('click', mergeConflictStudents);
    }
  }

  setCurrentDate();
  initSidebar();
  bindEvents();
  loadConflicts();
})();
