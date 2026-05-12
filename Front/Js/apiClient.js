(function (global) {
  function parseJsonSafe(text) {
    if (!text) {
      return null;
    }

    try {
      return JSON.parse(text);
    } catch (_err) {
      return null;
    }
  }

  function buildError(status, payload, fallbackMessage) {
    var detail = payload && (payload.detail || payload.message || payload.error);
    return new Error(detail || fallbackMessage || ('Request failed (' + status + ')'));
  }

  function ApiClient(options) {
    var opts = options || {};
    var storedBase = '';
    try {
      storedBase = (global.localStorage && global.localStorage.getItem('apiBaseUrl')) || '';
    } catch (_err) {
      storedBase = '';
    }

    var configuredBase = opts.baseUrl || global.__API_BASE_URL || storedBase || 'http://127.0.0.1:8000';
    this.baseUrl = configuredBase.replace(/\/$/, '');
  }

  ApiClient.prototype._buildUrl = function (path) {
    if (/^https?:\/\//i.test(path)) {
      return path;
    }

    if (!this.baseUrl) {
      return path;
    }

    return this.baseUrl + path;
  };

  ApiClient.prototype._request = async function (path, config) {
    var response = await fetch(this._buildUrl(path), config || {});
    var text = await response.text();
    var payload = parseJsonSafe(text);

    if (!response.ok) {
      throw buildError(response.status, payload, 'Backend request failed');
    }

    return payload || {};
  };

  ApiClient.prototype.health = async function () {
    return this._request('/health');
  };

  ApiClient.prototype.extractPdf = async function (file, operationId, fileLayoutType) {
    var formData = new FormData();
    formData.append('file', file);
    if (operationId) {
      formData.append('operation_id', operationId);
    }
    if (fileLayoutType) {
      formData.append('file_layout_type', fileLayoutType);
    }

    return this._request('/extract/pdf', {
      method: 'POST',
      body: formData,
    });
  };

  ApiClient.prototype.extractPdfs = async function (files, operationId, fileLayoutType) {
    var formData = new FormData();

    files.forEach(function (file) {
      formData.append('files', file);
    });
    if (operationId) {
      formData.append('operation_id', operationId);
    }
    if (fileLayoutType) {
      formData.append('file_layout_type', fileLayoutType);
    }

    return this._request('/extract/pdfs', {
      method: 'POST',
      body: formData,
    });
  };

  ApiClient.prototype.getCompletedExtractions = async function (limit) {
    var query = typeof limit === 'number' ? ('?limit=' + encodeURIComponent(limit)) : '';
    return this._request('/extract/completed' + query);
  };

  ApiClient.prototype.deleteCompletedExtraction = async function (recordId) {
    return this._request('/extract/completed/' + encodeURIComponent(recordId), {
      method: 'DELETE',
    });
  };

  ApiClient.prototype.getExtractionProgress = async function (operationId) {
    return this._request('/extract/progress/' + encodeURIComponent(operationId));
  };

  ApiClient.prototype.cancelExtraction = async function (operationId) {
    return this._request('/extract/cancel/' + encodeURIComponent(operationId), {
      method: 'POST',
    });
  };

  ApiClient.prototype.reprocessExtraction = async function (payload) {
    return this._request('/extract/reprocess', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload || {}),
    });
  };

  ApiClient.prototype.saveVerifiedStudents = async function (payload) {
    return this._request('/verify/students/save', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload || {}),
    });
  };

  ApiClient.prototype.saveValidationRecord = async function (payload) {
    return this._request('/verify/validation-record/save', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload || {}),
    });
  };

  ApiClient.prototype.suggestStudents = async function (payload) {
    return this._request('/students/suggestions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload || {}),
    });
  };

  ApiClient.prototype.confirmStudentSuggestion = async function (payload) {
    return this._request('/students/suggestions/confirm', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload || {}),
    });
  };

  ApiClient.prototype.getMatriculeConflicts = async function (status) {
    var query = new URLSearchParams();
    if (status) {
      query.set('status', status);
    }
    var suffix = query.toString() ? ('?' + query.toString()) : '';
    return this._request('/matricules/conflicts' + suffix);
  };

  ApiClient.prototype.applyPendingMatricules = async function (preview) {
    var flag = typeof preview === 'boolean' ? preview : true;
    return this._request('/matricules/pending/apply?preview=' + encodeURIComponent(String(flag)), {
      method: 'POST',
    });
  };

  ApiClient.prototype.getMatriculeConflictDetail = async function (conflictId) {
    return this._request('/matricules/conflicts/' + encodeURIComponent(conflictId));
  };

  ApiClient.prototype.resolveMatriculeConflictChoose = async function (conflictId, payload) {
    return this._request('/matricules/conflicts/' + encodeURIComponent(conflictId) + '/choose-matricule', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload || {}),
    });
  };

  ApiClient.prototype.resolveMatriculeConflictMerge = async function (conflictId, payload) {
    return this._request('/matricules/conflicts/' + encodeURIComponent(conflictId) + '/merge', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload || {}),
    });
  };

  ApiClient.prototype.generateMatriculeCandidate = async function (payload) {
    return this._request('/matricules/generate', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload || {}),
    });
  };

  ApiClient.prototype.getStudents = async function (params) {
    var p = params || {};
    var query = new URLSearchParams();

    if (p.q) query.set('q', p.q);
    if (p.specialization) query.set('specialization', p.specialization);
    if (p.diploma) query.set('diploma', p.diploma);
    if (typeof p.page === 'number') query.set('page', String(p.page));
    if (typeof p.pageSize === 'number') query.set('page_size', String(p.pageSize));

    var suffix = query.toString() ? ('?' + query.toString()) : '';
    return this._request('/students' + suffix);
  };

  ApiClient.prototype.getStudentById = async function (studentId) {
    return this._request('/students/' + encodeURIComponent(studentId));
  };

  ApiClient.prototype.getStudentProfile = async function (studentId, params) {
    var p = params || {};
    var query = new URLSearchParams();

    if (p.academicYear) query.set('academic_year', p.academicYear);

    var suffix = query.toString() ? ('?' + query.toString()) : '';
    return this._request('/students/' + encodeURIComponent(studentId) + '/profile' + suffix);
  };

  global.DigitizationApiClient = ApiClient;
})(window);
