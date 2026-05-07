(function () {
  var api = new window.DigitizationApiClient();
  var conflicts = [];

  var sameNameTab = document.getElementById('same-name-tab');
  var sameMatriculeTab = document.getElementById('same-matricule-tab');
  var sameNamePanel = document.getElementById('same-name-panel');
  var sameMatriculePanel = document.getElementById('same-matricule-panel');
  var sameNameCount = document.getElementById('sameNameCount');
  var sameMatriculeCount = document.getElementById('sameMatriculeCount');
  var initialView = (new URLSearchParams(window.location.search).get('view') || 'same-name').toLowerCase();

  function escapeHtml(value) {
    return String(value || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function setCurrentDate() {
    var currentDateEl = document.getElementById('currentDate');
    if (!currentDateEl) return;
    currentDateEl.textContent = new Date().toLocaleDateString('en-US', {
      weekday: 'long', year: 'numeric', month: 'long', day: 'numeric'
    });
  }

  function initSidebar() {
    var sidebar = document.getElementById('sidebar');
    var collapseBtn = document.getElementById('collapseBtn');
    var logoImg = document.querySelector('.sidebar-logo-img');
    var esiLogo = document.querySelector('.sidebar-logo .esi');
    if (sidebar && collapseBtn) {
      collapseBtn.addEventListener('click', function () { sidebar.classList.toggle('collapsed'); });
    }
    if (logoImg) {
      logoImg.style.cursor = 'pointer';
      logoImg.addEventListener('click', function () { window.location.href = 'Dashboard.html'; });
    }
    if (esiLogo) {
      esiLogo.style.cursor = 'pointer';
      esiLogo.addEventListener('click', function () { window.location.href = 'Dashboard.html'; });
    }
  }

  function setNotice(message, ok) {
    var old = document.querySelector('.notice');
    if (old && old.parentNode) old.parentNode.removeChild(old);
    var notice = document.createElement('div');
    notice.className = 'notice ' + (ok ? 'ok' : 'err');
    notice.textContent = message;
    (sameNamePanel || sameMatriculePanel || document.body).prepend(notice);
    setTimeout(function () { if (notice.parentNode) notice.parentNode.removeChild(notice); }, 4000);
  }

  function categoryFor(conflict) {
    var reason = String(conflict && conflict.reason || '').toLowerCase();
    if (reason.indexOf('provided_matricule_already_assigned') !== -1) return 'same-matricule';
    if (reason.indexOf('real_matricule_already_assigned') !== -1) return 'same-matricule';
    var hasSameName = reason.indexOf('same name') !== -1;
    var hasSameMatricule = reason.indexOf('same matricule') !== -1;

    if (hasSameMatricule && !hasSameName) return 'same-matricule';
    if (hasSameName && !hasSameMatricule) return 'same-name';
    if (hasSameMatricule) return 'same-matricule';
    if (hasSameName) return 'same-name';
    return 'unknown';
  }

  function normalizeName(value) {
    return String(value || '').trim().toLowerCase().replace(/\s+/g, ' ');
  }

  function normalizeMatricule(value) {
    return String(value || '').trim().toLowerCase().replace(/\s+/g, '');
  }

  function categoryFromDetail(detail) {
    var conflict = detail && detail.conflict || {};
    var candidate = detail && detail.candidate_profile || {};
    var owner = detail && detail.owner_profile || {};

    var candidateName = normalizeName(profileName(candidate));
    var ownerName = normalizeName(profileName(owner));
    var candidateMatricule = normalizeMatricule(candidate.matricule || conflict.provided_matricule || '');
    var ownerMatricule = normalizeMatricule(owner.matricule || conflict.provided_matricule || '');

    var sameName = candidateName && ownerName && candidateName === ownerName;
    var sameMatricule = candidateMatricule && ownerMatricule && candidateMatricule === ownerMatricule;

    if (sameMatricule && !sameName) return 'same-matricule';
    if (sameName && !sameMatricule) return 'same-name';
    if (sameMatricule) return 'same-matricule';
    if (sameName) return 'same-name';
    return categoryFor(conflict);
  }

  function profileName(profile) {
    return ((profile && profile.last_name) || '') + ' ' + ((profile && profile.first_name) || '');
  }

  function toCardHtml(conflictId, detail, category, fallbackConflict) {
    var conflict = (detail && detail.conflict) || fallbackConflict || {};
    var candidate = (detail && detail.candidate_profile) || conflict.candidate_student || {};
    var owner = (detail && detail.owner_profile) || conflict.owner_student || {};
    var title = category === 'same-name' ? 'Same Name, Different Matricules' : 'Same Matricule, Different Names';
    var cardClass = category === 'same-matricule' ? 'conflict-card same-matricule-card' : 'conflict-card';
    var actionsHtml = category === 'same-matricule'
      ? '' +
        '<div class="actions-row actions-row-matricule">' +
          '<button class="merge-btn" type="button" data-action="merge" data-conflict-id="' + escapeHtml(conflictId) + '" data-source-id="' + escapeHtml(candidate.student_id || '') + '" data-target-id="' + escapeHtml(owner.student_id || '') + '" data-matricule="' + escapeHtml(conflict.provided_matricule || owner.matricule || '') + '"><span class="btn-ic merge-ic" aria-hidden="true"></span><span class="btn-txt">Merge Profiles</span></button>' +
          '<button class="ghost-btn" type="button" data-action="edit-matricule" data-conflict-id="' + escapeHtml(conflictId) + '" data-target-id="' + escapeHtml(candidate.student_id || '') + '" data-current-matricule="' + escapeHtml(candidate.matricule || conflict.provided_matricule || '') + '"><span class="btn-ic edit-ic" aria-hidden="true"></span><span class="btn-txt">Edit Matricule #1</span></button>' +
          '<button class="ghost-btn" type="button" data-action="edit-matricule" data-conflict-id="' + escapeHtml(conflictId) + '" data-target-id="' + escapeHtml(owner.student_id || '') + '" data-current-matricule="' + escapeHtml(owner.matricule || conflict.provided_matricule || '') + '"><span class="btn-ic edit-ic" aria-hidden="true"></span><span class="btn-txt">Edit Matricule #2</span></button>' +
        '</div>'
      : '' +
        '<div class="actions-row">' +
          '<button class="ghost-btn" type="button" data-action="keep-both" data-conflict-id="' + escapeHtml(conflictId) + '" data-candidate-id="' + escapeHtml(candidate.student_id || '') + '" data-candidate-matricule="' + escapeHtml(candidate.matricule || '') + '"><span class="btn-ic keep-ic" aria-hidden="true"></span><span class="btn-txt">Keep Both</span></button>' +
          '<button class="merge-btn" type="button" data-action="merge" data-conflict-id="' + escapeHtml(conflictId) + '" data-source-id="' + escapeHtml(candidate.student_id || '') + '" data-target-id="' + escapeHtml(owner.student_id || '') + '" data-matricule="' + escapeHtml(conflict.provided_matricule || owner.matricule || '') + '"><span class="btn-ic merge-ic" aria-hidden="true"></span><span class="btn-txt">Merge Profiles</span></button>' +
        '</div>';

    return '' +
      '<article class="' + cardClass + '" data-id="' + escapeHtml(conflictId) + '">' +
        '<div class="conflict-head">' +
          '<h2 class="conflict-title">' + escapeHtml(title) + '</h2>' +
          '<span class="conflict-id">ID: ' + escapeHtml(conflict.conflict_id || conflictId) + '</span>' +
        '</div>' +
        '<div class="profiles-row">' +
          '<section class="student-profile">' +
            '<span class="label">FULL NAME</span>' +
            '<p class="value-name">' + escapeHtml(profileName(candidate).trim() || 'N/A') + '</p>' +
            '<span class="label">MATRICULE</span>' +
            '<p class="value-mat">' + escapeHtml(candidate.matricule || conflict.provided_matricule || 'N/A') + '</p>' +
          '</section>' +
          '<div class="warning-dot">!</div>' +
          '<section class="student-profile">' +
            '<span class="label">FULL NAME</span>' +
            '<p class="value-name">' + escapeHtml(profileName(owner).trim() || 'N/A') + '</p>' +
            '<span class="label">MATRICULE</span>' +
            '<p class="value-mat">' + escapeHtml(owner.matricule || conflict.provided_matricule || 'N/A') + '</p>' +
          '</section>' +
        '</div>' +
        '<div class="view-row">' +
          '<button class="view-btn" type="button" data-action="view" data-student-id="' + escapeHtml(candidate.student_id || '') + '"><span class="btn-ic view-ic" aria-hidden="true"></span><span class="btn-txt">View Full Profile</span></button>' +
          '<button class="view-btn" type="button" data-action="view" data-student-id="' + escapeHtml(owner.student_id || '') + '"><span class="btn-ic view-ic" aria-hidden="true"></span><span class="btn-txt">View Full Profile</span></button>' +
        '</div>' +
        actionsHtml +
      '</article>';
  }

  function emptyPreviewHtml(category) {
    var label = category === 'same-name'
      ? 'Same Name, Different Matricules'
      : 'Same Matricule, Different Names';
    return '<div class="empty">No open conflicts found for "' + escapeHtml(label) + '".</div>';
  }

  async function renderPanels() {
    if (sameNamePanel) sameNamePanel.innerHTML = '<div class="empty">Loading...</div>';
    if (sameMatriculePanel) sameMatriculePanel.innerHTML = '<div class="empty">Loading...</div>';

    var sameNameParts = [];
    var sameMatriculeParts = [];

    for (var i = 0; i < conflicts.length; i += 1) {
      var conflictItem = conflicts[i] || {};
      var id = String(conflictItem.conflict_id || '');
      if (!id) continue;

      var detail = null;
      try {
        detail = await api.getMatriculeConflictDetail(id);
      } catch (_detailErr) {
        detail = { conflict: conflictItem, candidate_profile: conflictItem.candidate_student || {}, owner_profile: conflictItem.owner_student || {} };
      }

      var listCategory = categoryFor(conflictItem);
      var detailCategory = categoryFromDetail(detail);
      var category = listCategory !== 'unknown' ? listCategory : detailCategory;

      if (category === 'same-name') {
        sameNameParts.push(toCardHtml(id, detail, 'same-name', conflictItem));
      } else if (category === 'same-matricule') {
        sameMatriculeParts.push(toCardHtml(id, detail, 'same-matricule', conflictItem));
      }
    }

    if (sameNameCount) sameNameCount.textContent = String(sameNameParts.length);
    if (sameMatriculeCount) sameMatriculeCount.textContent = String(sameMatriculeParts.length);

    var activeView = initialView === 'same-matricule' ? 'same-matricule' : 'same-name';
    if (sameNameTab && sameNameTab.classList.contains('tab-active')) activeView = 'same-name';
    if (sameMatriculeTab && sameMatriculeTab.classList.contains('tab-active')) activeView = 'same-matricule';

    if (activeView === 'same-matricule') {
      if (sameNamePanel) sameNamePanel.innerHTML = '';
      if (sameMatriculePanel) sameMatriculePanel.innerHTML = sameMatriculeParts.length ? sameMatriculeParts.join('') : emptyPreviewHtml('same-matricule');
      return;
    }

    if (sameMatriculePanel) sameMatriculePanel.innerHTML = '';
    if (sameNamePanel) sameNamePanel.innerHTML = sameNameParts.length ? sameNameParts.join('') : emptyPreviewHtml('same-name');
  }

  function switchTab(target) {
    if (!sameNameTab || !sameMatriculeTab || !sameNamePanel || !sameMatriculePanel) return;
    var sameNameActive = target === 'same-name';
    sameNameTab.classList.toggle('tab-active', sameNameActive);
    sameMatriculeTab.classList.toggle('tab-active', !sameNameActive);
    sameNameTab.setAttribute('aria-selected', sameNameActive ? 'true' : 'false');
    sameMatriculeTab.setAttribute('aria-selected', sameNameActive ? 'false' : 'true');
    sameNamePanel.hidden = !sameNameActive;
    sameMatriculePanel.hidden = sameNameActive;
  }

  async function loadConflicts() {
    try {
      var response = await api.getMatriculeConflicts('open');
      var openConflicts = Array.isArray(response.conflicts) ? response.conflicts : [];

      if (!openConflicts.length) {
        try {
          await api.applyPendingMatricules(false);
          response = await api.getMatriculeConflicts('open');
          openConflicts = Array.isArray(response.conflicts) ? response.conflicts : [];
        } catch (_syncErr) {
          // If writes are disabled, we keep graceful read-only behavior.
        }
      }

      conflicts = openConflicts;
      await renderPanels();
    } catch (err) {
      if (sameNamePanel) sameNamePanel.innerHTML = '<div class="empty">Failed to load conflicts.</div>';
      if (sameMatriculePanel) sameMatriculePanel.innerHTML = '<div class="empty">Failed to load conflicts.</div>';
      setNotice(String(err && err.message || 'Failed to load conflicts'), false);
    }
  }

  async function handleKeepBoth(btn) {
    var conflictId = String(btn.getAttribute('data-conflict-id') || '');
    var candidateId = String(btn.getAttribute('data-candidate-id') || '');
    var currentMatricule = String(btn.getAttribute('data-candidate-matricule') || '');
    if (!conflictId || !candidateId) return;

    var selectedMatricule = window.prompt('Enter new matricule for this profile to keep both records:', currentMatricule);
    selectedMatricule = String(selectedMatricule || '').trim();
    if (!selectedMatricule) return;

    try {
      await api.resolveMatriculeConflictChoose(conflictId, {
        target_student_id: candidateId,
        selected_matricule: selectedMatricule
      });
      setNotice('Keep Both applied successfully.', true);
      await loadConflicts();
    } catch (err) {
      setNotice(String(err && err.message || 'Failed to keep both'), false);
    }
  }

  async function handleMerge(btn) {
    var conflictId = String(btn.getAttribute('data-conflict-id') || '');
    var sourceId = String(btn.getAttribute('data-source-id') || '');
    var targetId = String(btn.getAttribute('data-target-id') || '');
    var matricule = String(btn.getAttribute('data-matricule') || '').trim();
    if (!conflictId || !sourceId || !targetId) return;

    try {
      await api.resolveMatriculeConflictMerge(conflictId, {
        source_student_id: sourceId,
        target_student_id: targetId,
        selected_matricule: matricule || null
      });
      setNotice('Profiles merged successfully.', true);
      await loadConflicts();
    } catch (err) {
      setNotice(String(err && err.message || 'Failed to merge profiles'), false);
    }
  }

  async function handleEditMatricule(btn) {
    var conflictId = String(btn.getAttribute('data-conflict-id') || '');
    var targetId = String(btn.getAttribute('data-target-id') || '');
    var currentMatricule = String(btn.getAttribute('data-current-matricule') || '');
    if (!conflictId || !targetId) return;

    var selectedMatricule = window.prompt('Edit matricule for this profile:', currentMatricule);
    selectedMatricule = String(selectedMatricule || '').trim();
    if (!selectedMatricule) return;

    try {
      await api.resolveMatriculeConflictChoose(conflictId, {
        target_student_id: targetId,
        selected_matricule: selectedMatricule
      });
      setNotice('Matricule updated successfully.', true);
      await loadConflicts();
    } catch (err) {
      setNotice(String(err && err.message || 'Failed to update matricule'), false);
    }
  }

  function bindEvents() {
    function panelClickHandler(event) {
      var viewBtn = event.target.closest('[data-action="view"]');
      if (viewBtn) {
        var studentId = String(viewBtn.getAttribute('data-student-id') || '').trim();
        if (studentId) window.location.href = 'Students.html?student_id=' + encodeURIComponent(studentId);
        return;
      }

      var keepBtn = event.target.closest('[data-action="keep-both"]');
      if (keepBtn) {
        handleKeepBoth(keepBtn);
        return;
      }

      var mergeBtn = event.target.closest('[data-action="merge"]');
      if (mergeBtn) {
        handleMerge(mergeBtn);
        return;
      }

      var editBtn = event.target.closest('[data-action="edit-matricule"]');
      if (editBtn) {
        handleEditMatricule(editBtn);
      }
    }

    if (sameNamePanel) sameNamePanel.addEventListener('click', panelClickHandler);
    if (sameMatriculePanel) sameMatriculePanel.addEventListener('click', panelClickHandler);
  }

  setCurrentDate();
  initSidebar();
  bindEvents();
  switchTab(initialView === 'same-matricule' ? 'same-matricule' : 'same-name');
  loadConflicts();
})();
