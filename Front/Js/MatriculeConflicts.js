(function () {
  var api = new window.DigitizationApiClient();
  var conflicts = [];
  var conflictDetails = {};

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
    var logoRow = document.querySelector('.sidebar-logo');
    var esiLogo = document.querySelector('.sidebar-logo .esi');
    if (sidebar && collapseBtn) {
      collapseBtn.addEventListener('click', function (event) {
        event.preventDefault();
        event.stopPropagation();
        sidebar.classList.toggle('collapsed');
      });
    }
    if (logoRow && sidebar) {
      logoRow.style.cursor = 'pointer';
      logoRow.addEventListener('click', function () {
        if (sidebar.classList.contains('collapsed')) {
          sidebar.classList.remove('collapsed');
        }
      });
    }
    if (logoImg) {
      logoImg.style.cursor = 'pointer';
    }
    if (esiLogo) {
      esiLogo.style.cursor = 'pointer';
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

  function setNotice(message, ok) {
    var old = document.querySelector('.notice');
    if (old && old.parentNode) old.parentNode.removeChild(old);
    var notice = document.createElement('div');
    notice.className = 'notice ' + (ok ? 'ok' : 'err');
    notice.textContent = message;
    (sameNamePanel || sameMatriculePanel || document.body).prepend(notice);
    setTimeout(function () { if (notice.parentNode) notice.parentNode.removeChild(notice); }, 4000);
  }

  function ensureModalRoot(rootId, className) {
    var root = document.getElementById(rootId);
    if (!root) {
      root = document.createElement('div');
      root.id = rootId;
      root.className = className || 'modal-root';
      document.body.appendChild(root);
    }
    return root;
  }

  function openModal(rootId, className, html, options) {
    var root = ensureModalRoot(rootId, className);
    root.innerHTML = html;
    root.classList.add('open');

    var closeOnBackdrop = !options || options.closeOnBackdrop !== false;
    var backdrop = root.querySelector('.modal-backdrop');
    var closeBtn = root.querySelector('[data-modal-close]');
    var escHandler = function (event) {
      if (event.key !== 'Escape') return;
      var confirmRoot = document.getElementById('confirmRoot');
      var confirmOpen = confirmRoot && confirmRoot.classList.contains('open');
      if (confirmOpen && rootId !== 'confirmRoot') return;
      close();
    };

    function close() {
      root.classList.remove('open');
      root.innerHTML = '';
      document.removeEventListener('keydown', escHandler);
    }

    if (backdrop && closeOnBackdrop) {
      backdrop.addEventListener('click', function (event) {
        if (event.target === backdrop) close();
      });
    }
    if (closeBtn) closeBtn.addEventListener('click', close);
    document.addEventListener('keydown', escHandler);

    return { root: root, close: close };
  }

  function confirmAction(options) {
    return new Promise(function (resolve) {
      var title = (options && options.title) || 'Confirm';
      var message = (options && options.message) || 'Are you sure?';
      var confirmLabel = (options && options.confirmLabel) || 'Confirm';
      var cancelLabel = (options && options.cancelLabel) || 'Cancel';

      var html = '' +
        '<div class="modal-backdrop">' +
          '<div class="modal modal-compact">' +
            '<div class="modal-header">' +
              '<div>' +
                '<h3 class="modal-title">' + escapeHtml(title) + '</h3>' +
                '<p class="modal-subtitle">' + escapeHtml(message) + '</p>' +
              '</div>' +
              '<button class="modal-close" type="button" data-modal-close aria-label="Close">&times;</button>' +
            '</div>' +
            '<div class="modal-actions">' +
              '<button class="modal-btn ghost" type="button" data-action="cancel">' + escapeHtml(cancelLabel) + '</button>' +
              '<button class="modal-btn primary" type="button" data-action="confirm">' + escapeHtml(confirmLabel) + '</button>' +
            '</div>' +
          '</div>' +
        '</div>';

      var modal = openModal('confirmRoot', 'modal-root confirm-root', html, { closeOnBackdrop: false });
      var cancelBtn = modal.root.querySelector('[data-action="cancel"]');
      var confirmBtn = modal.root.querySelector('[data-action="confirm"]');

      if (cancelBtn) cancelBtn.addEventListener('click', function () { modal.close(); resolve(false); });
      if (confirmBtn) confirmBtn.addEventListener('click', function () { modal.close(); resolve(true); });
    });
  }

  function getProfileInfo(detail, fallbackConflict) {
    var conflict = (detail && detail.conflict) || fallbackConflict || {};
    var candidate = (detail && detail.candidate_profile) || conflict.candidate_student || {};
    var owner = (detail && detail.owner_profile) || conflict.owner_student || {};
    return {
      conflict: conflict,
      candidate: candidate,
      owner: owner
    };
  }

  function profileId(profile, fallbackId) {
    return String((profile && (profile.student_id || profile.id)) || fallbackId || '').trim();
  }

  function profileMatricule(profile, conflict) {
    return String((profile && profile.matricule) || (conflict && conflict.provided_matricule) || '').trim();
  }

  function openMatriculeEditor(options) {
    return new Promise(function (resolve) {
      var title = (options && options.title) || 'Edit matricule';
      var subtitle = (options && options.subtitle) || 'Update the matricule for this profile.';
      var defaultValue = (options && options.defaultValue) || '';
      var confirmLabel = (options && options.confirmLabel) || 'Save';
      var yearToken = (options && options.yearToken) || '';
      var targetStudentId = (options && options.targetStudentId) || '';

      var html = '' +
        '<div class="modal-backdrop">' +
          '<div class="modal">' +
            '<div class="modal-header">' +
              '<div>' +
                '<h3 class="modal-title">' + escapeHtml(title) + '</h3>' +
                '<p class="modal-subtitle">' + escapeHtml(subtitle) + '</p>' +
              '</div>' +
              '<button class="modal-close" type="button" data-modal-close aria-label="Close">&times;</button>' +
            '</div>' +
            '<div class="modal-body">' +
              '<div class="field-block">' +
                '<label class="field-label" for="matriculeInput">Matricule</label>' +
                '<input class="field-input" id="matriculeInput" type="text" value="' + escapeHtml(defaultValue) + '" placeholder="Enter matricule" />' +
                '<div class="field-warning" data-warning hidden></div>' +
              '</div>' +
              '<div class="field-block">' +
                '<label class="field-label" for="yearTokenInput">Year token (optional)</label>' +
                '<div class="inline-row">' +
                  '<input class="field-input" id="yearTokenInput" type="text" maxlength="2" value="' + escapeHtml(yearToken) + '" placeholder="YY" />' +
                  '<button class="modal-btn ghost" type="button" data-action="generate">Generate</button>' +
                '</div>' +
                '<div class="field-help">Leave empty to use the current year.</div>' +
              '</div>' +
              '<div class="modal-error" data-error hidden></div>' +
            '</div>' +
            '<div class="modal-actions">' +
              '<button class="modal-btn ghost" type="button" data-action="cancel">Cancel</button>' +
              '<button class="modal-btn primary" type="button" data-action="save">' + escapeHtml(confirmLabel) + '</button>' +
            '</div>' +
          '</div>' +
        '</div>';

      var modal = openModal('modalRoot', 'modal-root', html, { closeOnBackdrop: false });
      var input = modal.root.querySelector('#matriculeInput');
      var yearInput = modal.root.querySelector('#yearTokenInput');
      var errorEl = modal.root.querySelector('[data-error]');
      var warningEl = modal.root.querySelector('[data-warning]');
      var cancelBtn = modal.root.querySelector('[data-action="cancel"]');
      var saveBtn = modal.root.querySelector('[data-action="save"]');
      var generateBtn = modal.root.querySelector('[data-action="generate"]');
      var availability = bindMatriculeAvailability(input, warningEl, function () { return targetStudentId; });
      availability.checkNow();

      function setError(message) {
        if (!errorEl) return;
        if (!message) {
          errorEl.textContent = '';
          errorEl.hidden = true;
          return;
        }
        errorEl.textContent = message;
        errorEl.hidden = false;
      }

      function closeWith(value) {
        modal.close();
        resolve(value || null);
      }

      if (cancelBtn) cancelBtn.addEventListener('click', function () { closeWith(null); });
      if (saveBtn) saveBtn.addEventListener('click', function () {
        var value = String(input && input.value || '').trim();
        if (!value) {
          setError('Please enter a matricule.');
          return;
        }
        closeWith(value);
      });

      if (input) {
        input.addEventListener('input', function () { setError(''); });
        input.addEventListener('keydown', function (event) {
          if (event.key === 'Enter') {
            event.preventDefault();
            if (saveBtn) saveBtn.click();
          }
        });
      }

      if (generateBtn) {
        generateBtn.addEventListener('click', async function () {
          if (generateBtn.disabled) return;
          generateBtn.disabled = true;
          generateBtn.textContent = 'Generating...';
          setError('');
          try {
            var token = String(yearInput && yearInput.value || '').trim();
            var payload = token ? { year_token: token } : {};
            var result = await api.generateMatriculeCandidate(payload);
            if (input && result && result.matricule) {
              input.value = stripPermanentPrefix(String(result.matricule || '').trim());
              availability.checkNow();
            }
          } catch (err) {
            setError(String(err && err.message || 'Failed to generate matricule'));
          } finally {
            generateBtn.disabled = false;
            generateBtn.textContent = 'Generate';
          }
        });
      }
    });
  }

  function openMergeModal(options) {
    return new Promise(function (resolve) {
      var conflictId = (options && options.conflictId) || '';
      var candidate = (options && options.candidate) || {};
      var owner = (options && options.owner) || {};
      var conflict = (options && options.conflict) || {};

      var candidateId = profileId(candidate, conflict.candidate_student_id);
      var ownerId = profileId(owner, conflict.owner_student_id);
      var candidateName = profileName(candidate).trim() || 'Candidate';
      var ownerName = profileName(owner).trim() || 'Owner';
      var candidateMat = profileMatricule(candidate, conflict);
      var ownerMat = profileMatricule(owner, conflict);

      var candidateMatLabel = candidateMat || 'No matricule';
      var ownerMatLabel = ownerMat || 'No matricule';

      var keepCandidateChecked = ownerId ? '' : ' checked';
      var keepOwnerChecked = ownerId ? ' checked' : '';

      var candidateMatDisabled = candidateMat ? '' : ' disabled';
      var ownerMatDisabled = ownerMat ? '' : ' disabled';

      var matChoiceOwnerChecked = ownerMat ? ' checked' : '';
      var matChoiceCandidateChecked = (!ownerMat && candidateMat) ? ' checked' : '';
      var matChoiceCustomChecked = (!candidateMat && !ownerMat) ? ' checked' : '';

      var html = '' +
        '<div class="modal-backdrop">' +
          '<div class="modal">' +
            '<div class="modal-header">' +
              '<div>' +
                '<h3 class="modal-title">Merge profiles</h3>' +
                '<p class="modal-subtitle">Select the profile to keep and the matricule to use.</p>' +
              '</div>' +
              '<button class="modal-close" type="button" data-modal-close aria-label="Close">&times;</button>' +
            '</div>' +
            '<div class="modal-body">' +
              '<div class="choice-group">' +
                '<div class="field-label">Profile to keep</div>' +
                '<label class="choice-row">' +
                  '<input type="radio" name="keepProfile" value="candidate"' + keepCandidateChecked + '>' +
                  '<div>' +
                    '<div class="choice-title">' + escapeHtml(candidateName) + '</div>' +
                    '<div class="choice-sub">Matricule: ' + escapeHtml(candidateMatLabel) + '</div>' +
                  '</div>' +
                '</label>' +
                '<label class="choice-row">' +
                  '<input type="radio" name="keepProfile" value="owner"' + keepOwnerChecked + '>' +
                  '<div>' +
                    '<div class="choice-title">' + escapeHtml(ownerName) + '</div>' +
                    '<div class="choice-sub">Matricule: ' + escapeHtml(ownerMatLabel) + '</div>' +
                  '</div>' +
                '</label>' +
              '</div>' +
              '<div class="choice-group">' +
                '<div class="field-label">Matricule to use</div>' +
                '<label class="choice-row">' +
                  '<input type="radio" name="matriculeChoice" value="candidate"' + matChoiceCandidateChecked + candidateMatDisabled + '>' +
                  '<div>' +
                    '<div class="choice-title">Use candidate matricule</div>' +
                    '<div class="choice-sub">' + escapeHtml(candidateMatLabel) + '</div>' +
                  '</div>' +
                '</label>' +
                '<label class="choice-row">' +
                  '<input type="radio" name="matriculeChoice" value="owner"' + matChoiceOwnerChecked + ownerMatDisabled + '>' +
                  '<div>' +
                    '<div class="choice-title">Use owner matricule</div>' +
                    '<div class="choice-sub">' + escapeHtml(ownerMatLabel) + '</div>' +
                  '</div>' +
                '</label>' +
                '<label class="choice-row">' +
                  '<input type="radio" name="matriculeChoice" value="custom"' + matChoiceCustomChecked + '>' +
                  '<div>' +
                    '<div class="choice-title">Use custom matricule</div>' +
                    '<div class="choice-sub">Enter or generate a new matricule</div>' +
                  '</div>' +
                '</label>' +
                '<div class="inline-row" data-custom-row>' +
                  '<input class="field-input" type="text" data-field="custom-matricule" placeholder="Custom matricule" />' +
                '</div>' +
                '<div class="field-warning" data-warning hidden></div>' +
                '<div class="inline-row" data-year-row>' +
                  '<input class="field-input" type="text" maxlength="2" data-field="year-token" placeholder="YY" />' +
                  '<button class="modal-btn ghost" type="button" data-action="generate">Generate</button>' +
                '</div>' +
                '<div class="field-help">Leave year empty to use the current year.</div>' +
              '</div>' +
              '<div class="modal-error" data-error hidden></div>' +
            '</div>' +
            '<div class="modal-actions">' +
              '<button class="modal-btn ghost" type="button" data-action="cancel">Cancel</button>' +
              '<button class="modal-btn primary" type="button" data-action="save">Merge</button>' +
            '</div>' +
          '</div>' +
        '</div>';

      var modal = openModal('modalRoot', 'modal-root', html, { closeOnBackdrop: false });
      var errorEl = modal.root.querySelector('[data-error]');
      var cancelBtn = modal.root.querySelector('[data-action="cancel"]');
      var saveBtn = modal.root.querySelector('[data-action="save"]');
      var customRow = modal.root.querySelector('[data-custom-row]');
      var yearRow = modal.root.querySelector('[data-year-row]');
      var customInput = modal.root.querySelector('[data-field="custom-matricule"]');
      var yearInput = modal.root.querySelector('[data-field="year-token"]');
      var generateBtn = modal.root.querySelector('[data-action="generate"]');
      var warningEl = modal.root.querySelector('[data-warning]');
      var availability = bindMatriculeAvailability(
        customInput,
        warningEl,
        function () {
          return selectedValue('keepProfile') === 'candidate' ? candidateId : ownerId;
        },
        function () {
          return selectedValue('matriculeChoice') === 'custom';
        }
      );

      function setError(message) {
        if (!errorEl) return;
        if (!message) {
          errorEl.textContent = '';
          errorEl.hidden = true;
          return;
        }
        errorEl.textContent = message;
        errorEl.hidden = false;
      }

      function closeWith(payload) {
        modal.close();
        resolve(payload || null);
      }

      function selectedValue(name) {
        var selected = modal.root.querySelector('input[name="' + name + '"]:checked');
        return selected ? String(selected.value || '') : '';
      }

      function updateCustomVisibility() {
        var choice = selectedValue('matriculeChoice');
        var showCustom = choice === 'custom';
        if (customRow) customRow.style.display = showCustom ? 'flex' : 'none';
        if (yearRow) yearRow.style.display = showCustom ? 'flex' : 'none';
        if (!showCustom) {
          availability.clear();
        } else {
          availability.checkNow();
        }
      }

      if (cancelBtn) cancelBtn.addEventListener('click', function () { closeWith(null); });
      if (saveBtn) saveBtn.addEventListener('click', function () {
        setError('');
        var keep = selectedValue('keepProfile');
        var choice = selectedValue('matriculeChoice');
        var selectedMat = '';

        if (!keep) {
          setError('Please select the profile to keep.');
          return;
        }

        if (!choice) {
          setError('Please select the matricule to use.');
          return;
        }

        if (choice === 'candidate') selectedMat = candidateMat;
        if (choice === 'owner') selectedMat = ownerMat;
        if (choice === 'custom') selectedMat = String(customInput && customInput.value || '').trim();

        if (choice === 'custom' && !selectedMat) {
          setError('Please enter a custom matricule.');
          return;
        }

        var targetId = keep === 'candidate' ? candidateId : ownerId;
        var sourceId = keep === 'candidate' ? ownerId : candidateId;
        if (!targetId || !sourceId) {
          setError('Missing student information for this conflict.');
          return;
        }

        closeWith({
          conflictId: conflictId,
          sourceId: sourceId,
          targetId: targetId,
          selectedMatricule: selectedMat
        });
      });

      var matriculeChoices = modal.root.querySelectorAll('input[name="matriculeChoice"]');
      matriculeChoices.forEach(function (input) {
        input.addEventListener('change', updateCustomVisibility);
      });

      var keepChoices = modal.root.querySelectorAll('input[name="keepProfile"]');
      keepChoices.forEach(function (input) {
        input.addEventListener('change', function () {
          availability.checkNow();
        });
      });
      updateCustomVisibility();

      if (generateBtn) {
        generateBtn.addEventListener('click', async function () {
          if (generateBtn.disabled) return;
          generateBtn.disabled = true;
          generateBtn.textContent = 'Generating...';
          setError('');
          try {
            var token = String(yearInput && yearInput.value || '').trim();
            var payload = token ? { year_token: token } : {};
            var result = await api.generateMatriculeCandidate(payload);
            if (customInput && result && result.matricule) {
              customInput.value = stripPermanentPrefix(String(result.matricule || '').trim());
              availability.checkNow();
            }
          } catch (err) {
            setError(String(err && err.message || 'Failed to generate matricule'));
          } finally {
            generateBtn.disabled = false;
            generateBtn.textContent = 'Generate';
          }
        });
      }
    });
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

  function stripPermanentPrefix(value) {
    var text = String(value || '').trim();
    var match = text.match(/^00(\d{2}\/\d{4})$/);
    if (match) return match[1];
    return text;
  }

  function normalizeMatriculeForCheck(value) {
    var text = String(value || '').trim().replace(/\s+/g, '').toUpperCase();
    if (!text) return '';
    return stripPermanentPrefix(text);
  }

  async function findMatriculeOwner(value, targetId) {
    var query = String(value || '').trim();
    if (!query) return null;
    var response = await api.getStudents({ q: query, page: 1, pageSize: 50 });
    var items = Array.isArray(response && response.items) ? response.items : [];
    var normalized = normalizeMatriculeForCheck(query);
    var target = String(targetId || '').trim();

    for (var i = 0; i < items.length; i += 1) {
      var row = items[i] || {};
      var rowId = String(row.student_id || '').trim();
      var rowMat = normalizeMatriculeForCheck(row.matricule || '');
      if (!rowMat || rowMat !== normalized) continue;
      if (target && rowId === target) continue;
      return row;
    }

    return null;
  }

  function bindMatriculeAvailability(input, warningEl, getTargetId, enabledFn) {
    if (!input) return { checkNow: function () {}, clear: function () {} };
    var timer = null;
    var seq = 0;

    function clearWarning() {
      input.classList.remove('taken');
      if (warningEl) {
        warningEl.textContent = '';
        warningEl.hidden = true;
      }
    }

    function setWarning(message) {
      input.classList.add('taken');
      if (warningEl) {
        warningEl.textContent = message || 'Matricule already assigned.';
        warningEl.hidden = false;
      }
    }

    async function runCheck() {
      if (enabledFn && !enabledFn()) {
        clearWarning();
        return;
      }

      var value = String(input.value || '').trim();
      if (!value) {
        clearWarning();
        return;
      }

      var normalized = normalizeMatriculeForCheck(value);
      if (!normalized) {
        clearWarning();
        return;
      }

      var currentSeq = (seq += 1);
      var targetId = typeof getTargetId === 'function' ? getTargetId() : getTargetId;

      try {
        var owner = await findMatriculeOwner(value, targetId);
        if (currentSeq !== seq) return;
        if (owner) {
          var name = (String(owner.first_name || '').trim() + ' ' + String(owner.last_name || '').trim()).trim();
          setWarning(name ? ('Matricule already assigned to ' + name + '.') : 'Matricule already assigned.');
        } else {
          clearWarning();
        }
      } catch (_err) {
        if (currentSeq !== seq) return;
        clearWarning();
      }
    }

    function scheduleCheck() {
      if (timer) clearTimeout(timer);
      timer = setTimeout(runCheck, 350);
    }

    input.addEventListener('input', scheduleCheck);
    input.addEventListener('blur', runCheck);

    return { checkNow: runCheck, clear: clearWarning };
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

    conflictDetails = {};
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

      conflictDetails[id] = detail;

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

    var detail = conflictDetails[conflictId] || null;
    var info = getProfileInfo(detail, null);
    var candidateName = profileName(info.candidate).trim() || 'this profile';

    var selectedMatricule = await openMatriculeEditor({
      title: 'Keep both profiles',
      subtitle: 'Set a new matricule for ' + candidateName + ' to keep both records.',
      defaultValue: currentMatricule,
      confirmLabel: 'Save',
      targetStudentId: candidateId
    });

    selectedMatricule = String(selectedMatricule || '').trim();
    if (!selectedMatricule) return;

    var confirmed = await confirmAction({
      title: 'Confirm keep both',
      message: 'Save matricule ' + selectedMatricule + ' for ' + candidateName + '? This will resolve the conflict and remove it from the page.'
    });
    if (!confirmed) return;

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
    if (!conflictId) return;

    var detail = conflictDetails[conflictId] || null;
    var info = getProfileInfo(detail, null);

    var payload = await openMergeModal({
      conflictId: conflictId,
      conflict: info.conflict,
      candidate: info.candidate,
      owner: info.owner
    });

    if (!payload) return;

    var targetName = payload.targetId === profileId(info.candidate, info.conflict.candidate_student_id)
      ? profileName(info.candidate).trim()
      : profileName(info.owner).trim();

    var confirmMessage = 'Merge profiles into ' + (targetName || 'the selected profile') +
      ' and keep matricule ' + (payload.selectedMatricule || 'unchanged') + '? This will resolve the conflict and remove it from the page.';

    var confirmed = await confirmAction({
      title: 'Confirm merge',
      message: confirmMessage,
      confirmLabel: 'Merge'
    });
    if (!confirmed) return;

    try {
      await api.resolveMatriculeConflictMerge(conflictId, {
        source_student_id: payload.sourceId,
        target_student_id: payload.targetId,
        selected_matricule: payload.selectedMatricule || null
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

    var detail = conflictDetails[conflictId] || null;
    var info = getProfileInfo(detail, null);
    var targetName = targetId === profileId(info.candidate, info.conflict.candidate_student_id)
      ? profileName(info.candidate).trim()
      : profileName(info.owner).trim();

    var selectedMatricule = await openMatriculeEditor({
      title: 'Edit matricule',
      subtitle: 'Update the matricule for ' + (targetName || 'this profile') + '.',
      defaultValue: currentMatricule,
      confirmLabel: 'Save',
      targetStudentId: targetId
    });

    selectedMatricule = String(selectedMatricule || '').trim();
    if (!selectedMatricule) return;

    var confirmed = await confirmAction({
      title: 'Confirm save',
      message: 'Save matricule ' + selectedMatricule + ' for ' + (targetName || 'this profile') + '? This will resolve the conflict and remove it from the page.'
    });
    if (!confirmed) return;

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
  syncSidebarActiveByPath();
  bindEvents();
  switchTab(initialView === 'same-matricule' ? 'same-matricule' : 'same-name');
  loadConflicts();
})();
