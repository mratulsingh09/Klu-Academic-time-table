// popup.js  v2.0

const storage = (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local)
  ? chrome.storage.local
  : {
      get: (defaults, cb) => cb(defaults),
      set: (obj, cb) => cb && cb()
    };

const toggle       = document.getElementById('toggle');
const statusPill   = document.getElementById('status');
const statusText   = document.getElementById('status-text');
const modeSection  = document.getElementById('mode-section');
const modeButtons  = document.querySelectorAll('.mode-btn');
const previewAfter = document.getElementById('preview-after');

const PREVIEWS = {
  'name-only': `
    <div class="pv-card">
      <div class="pv-title">Front End Development Frameworks for Web Applications</div>
      <div class="pv-code">25CS2101L</div>
      <div class="pv-badges">
        <span class="pv-badge pv-badge-practical">Practical</span>
        <span class="pv-badge pv-badge-room">📍 Room C307</span>
        <span class="pv-badge pv-badge-sec">S-1</span>
      </div>
      <div class="pv-ltps">
        <span class="pv-pill">L</span><span class="pv-pill active">P</span> <span class="pv-struct">3-0-2-1</span>
      </div>
      <div class="pv-att">
        <div style="font-size:9.5px;color:#475569;font-weight:700">Attended 24 / 30 (80.0%)</div>
        <div class="pv-bar"><div class="pv-fill" style="width:80%"></div><div class="pv-tick" style="left:75%"></div></div>
        <div class="pv-bunk">✅ You can skip 2 classes</div>
      </div>
    </div>
  `,
  'code+name': `
    <div class="pv-card">
      <div class="pv-code">25CS2101L</div>
      <div class="pv-title">Front End Development Frameworks for Web Applications</div>
      <div class="pv-badges">
        <span class="pv-badge pv-badge-practical">Practical</span>
        <span class="pv-badge pv-badge-room">📍 Room C307</span>
        <span class="pv-badge pv-badge-sec">S-1</span>
      </div>
      <div class="pv-ltps">
        <span class="pv-pill">L</span><span class="pv-pill active">P</span> <span class="pv-struct">3-0-2-1</span>
      </div>
      <div class="pv-att">
        <div style="font-size:9.5px;color:#475569;font-weight:700">Attended 24 / 30 (80.0%)</div>
        <div class="pv-bar"><div class="pv-fill" style="width:80%"></div><div class="pv-tick" style="left:75%"></div></div>
        <div class="pv-bunk">✅ You can skip 2 classes</div>
      </div>
    </div>
  `
};

function applyUI(enabled, mode) {
  // Toggle switch
  toggle.checked = enabled;

  // Status pill
  if (enabled) {
    statusPill.className = 'status-pill on';
    statusText.textContent = 'Active — timetable formatted';
  } else {
    statusPill.className = 'status-pill off';
    statusText.textContent = 'OFF — original codes shown';
  }

  // Mode section dimmed when disabled
  modeSection.style.opacity        = enabled ? '1' : '0.4';
  modeSection.style.pointerEvents  = enabled ? 'auto' : 'none';

  // Highlight correct mode button
  modeButtons.forEach(btn =>
    btn.classList.toggle('active', btn.dataset.mode === mode)
  );

  // Update preview
  previewAfter.innerHTML = PREVIEWS[mode] || PREVIEWS['name-only'];
}

const thresholdInput = document.getElementById('threshold-input');
const attCacheInfo   = document.getElementById('att-cache-info');
const attFetchStatus = document.getElementById('att-fetch-status');
const attendanceYearInput = document.getElementById('attendance-year');
const attendanceSemesterSelect = document.getElementById('attendance-semester');
const followTimetableTermCheckbox = document.getElementById('attendance-follow-timetable-term');
const refreshAttendanceButton = document.getElementById('refresh-attendance-btn');
const lunchPhaseSelects = document.querySelectorAll('.lunch-phase-select');
const popupContent = document.getElementById('popup-content');
const pageNotice = document.getElementById('page-notice');
const facultySection = document.getElementById('faculty-section');
const facultySummary = document.getElementById('faculty-summary');
const facultyList = document.getElementById('faculty-list');
const LUNCH_PHASE_KEY = 'kl_lunch_phase_by_day';
const ATTENDANCE_KEY = 'kl_erp_attendance';
const ATTENDANCE_TERMS_KEY = 'kl_erp_attendance_by_term';
const ATTENDANCE_META_KEY = 'kl_erp_attendance_meta';
const ATTENDANCE_CONFIG_KEY = 'kl_erp_attendance_config';
const ATTENDANCE_SEMESTERS = ['Odd Sem', 'Even Sem', 'Summer Term', 'Term3'];
const DEFAULT_ATTENDANCE_CONFIG = {
  academicYear: '2026-2027',
  activeSemester: 'Odd Sem',
  semesters: ATTENDANCE_SEMESTERS
};

function termKey(config) {
  return `${config.academicYear}::${config.activeSemester}`;
}

function formatUpdatedAt(value) {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString();
}

function renderAttendanceInfo(data) {
  const config = { ...DEFAULT_ATTENDANCE_CONFIG, ...(data[ATTENDANCE_CONFIG_KEY] || {}) };
  if (attendanceYearInput) attendanceYearInput.value = config.academicYear;
  if (attendanceSemesterSelect) {
    attendanceSemesterSelect.value = ATTENDANCE_SEMESTERS.includes(config.activeSemester)
      ? config.activeSemester
      : DEFAULT_ATTENDANCE_CONFIG.activeSemester;
  }
  if (followTimetableTermCheckbox) {
    followTimetableTermCheckbox.checked = config.followTimetableTerm !== false;
    if (attendanceYearInput) attendanceYearInput.disabled = followTimetableTermCheckbox.checked;
    if (attendanceSemesterSelect) attendanceSemesterSelect.disabled = followTimetableTermCheckbox.checked;
  }

  const key = termKey(config);
  const termData = data[ATTENDANCE_TERMS_KEY] || {};
  const entry = termData[key];
  const canUseLegacyCache = !entry &&
    Object.keys(termData).length === 0 &&
    config.activeSemester === DEFAULT_ATTENDANCE_CONFIG.activeSemester;
  const rows = entry?.rows || (canUseLegacyCache ? data[ATTENDANCE_KEY] || [] : []);
  const termMeta = data[ATTENDANCE_META_KEY]?.terms?.[key] || {};
  const overall = data[ATTENDANCE_META_KEY]?.overall || {};
  const updatedAt = formatUpdatedAt(entry?.updatedAt || termMeta.updatedAt);

  if (attCacheInfo) {
    if (rows.length) {
      const freshness = updatedAt
        ? ` · Updated ${updatedAt}`
        : (entry?.legacy ? ' · Legacy cache; update time unavailable' : '');
      attCacheInfo.textContent = `${rows.length} subjects cached for ${config.activeSemester}${freshness}`;
    } else {
      attCacheInfo.textContent = 'No cached attendance for this semester yet.';
    }
  }
  if (attFetchStatus) {
    if (termMeta.status === 'error') {
      attFetchStatus.textContent = termMeta.stale
        ? `Refresh failed; showing old data. ${termMeta.message || ''}`.trim()
        : (termMeta.message || 'Attendance refresh failed.');
    } else if (overall.status === 'partial') {
      attFetchStatus.textContent = overall.message || 'Some semester requests failed; cached data was kept.';
    } else if (overall.status === 'ok' && overall.updatedAt) {
      attFetchStatus.textContent = `Last refresh ${formatUpdatedAt(overall.updatedAt)}.`;
    } else {
      attFetchStatus.textContent = '';
    }
  }
}

function getFacultyRows(entry) {
  if (Array.isArray(entry.facultyRows) && entry.facultyRows.length) {
    return entry.facultyRows;
  }

  const rows = [];
  for (const [section, components] of Object.entries(entry.sections || {})) {
    for (const [component, name] of Object.entries(components || {})) {
      if (name) rows.push({ name, component, section });
    }
  }
  if (rows.length) return rows;

  for (const component of ['L', 'T', 'P', 'S']) {
    if (entry[component]) rows.push({ name: entry[component], component });
  }
  if (!rows.length && entry.default) rows.push({ name: entry.default });
  return rows;
}

function renderFacultyInfo(mappings = {}) {
  if (!facultySummary || !facultyList) return;
  facultyList.replaceChildren();

  const courses = Object.entries(mappings)
    .map(([code, entry]) => ({
      code,
      name: entry?.name || '',
      rows: getFacultyRows(entry || {})
    }))
    .filter(course => course.rows.length)
    .sort((a, b) => a.code.localeCompare(b.code));

  if (!courses.length) {
    facultySummary.textContent = 'No faculty details cached yet. They will sync when you visit the ERP while signed in.';
    return;
  }

  let totalRows = 0;
  for (const course of courses) {
    const courseCard = document.createElement('div');
    courseCard.className = 'faculty-course';

    const heading = document.createElement('div');
    heading.className = 'faculty-course-heading';
    const code = document.createElement('span');
    code.className = 'faculty-course-code';
    code.textContent = course.code;
    const name = document.createElement('span');
    name.className = 'faculty-course-name';
    name.textContent = course.name || 'Course name unavailable';
    heading.append(code, name);
    courseCard.appendChild(heading);

    const uniqueRows = [];
    const seen = new Set();
    for (const row of course.rows) {
      if (!row?.name) continue;
      const key = [row.name, row.component, row.section, row.academicYear, row.semester].join('|');
      if (seen.has(key)) continue;
      seen.add(key);
      uniqueRows.push(row);
    }

    for (const row of uniqueRows) {
      const item = document.createElement('div');
      item.className = 'faculty-entry';
      const meta = document.createElement('span');
      meta.className = 'faculty-entry-meta';
      meta.textContent = [row.component, row.section, row.semester, row.academicYear].filter(Boolean).join(' · ') || 'Faculty';
      const teacher = document.createElement('span');
      teacher.className = 'faculty-entry-name';
      teacher.textContent = row.name;
      item.append(meta, teacher);
      courseCard.appendChild(item);
      totalRows++;
    }
    facultyList.appendChild(courseCard);
  }

  facultySummary.textContent = `${courses.length} courses · ${totalRows} faculty assignments`;
}

function isTimetableTab(urlText) {
  try {
    const url = new URL(urlText);
    if (!['erp.kluniversity.in', 'newerp.kluniversity.in'].includes(url.hostname.toLowerCase())) return false;
    const route = (url.searchParams.get('r') || '').toLowerCase();
    return route.includes('individualstudenttimetableget') ||
      (url.pathname.toLowerCase().includes('timetable') && url.pathname.toLowerCase().includes('student'));
  } catch {
    return false;
  }
}

function isErpTab(urlText) {
  try {
    const url = new URL(urlText);
    return ['erp.kluniversity.in', 'newerp.kluniversity.in'].includes(url.hostname.toLowerCase());
  } catch {
    return false;
  }
}

function updateFacultyVisibility() {
  if (!facultySection || !popupContent || !pageNotice || typeof chrome === 'undefined' || !chrome.tabs) return;
  chrome.tabs.query({ active: true, currentWindow: true }, tabs => {
    const error = chrome.runtime.lastError;
    if (error) console.error('[KL] Could not check the active tab for timetable access:', error.message);
    const tabUrl = !error ? tabs?.[0]?.url || '' : '';
    const isErp = isErpTab(tabUrl);
    const isTimetable = isErp && isTimetableTab(tabUrl);
    popupContent.hidden = !isErp;
    pageNotice.hidden = isErp;
    facultySection.hidden = !isTimetable;
    if (!isTimetable || !tabs?.[0]?.id) return;

    facultySummary.textContent = 'Loading faculty details...';
    chrome.tabs.sendMessage(tabs[0].id, { type: 'KL_GET_FACULTY_MAPPINGS' }, response => {
      const sendError = chrome.runtime.lastError;
      if (sendError || response?.error) {
        const message = sendError?.message || response?.error || 'Faculty details are unavailable.';
        console.error('[KL] Could not load timetable faculty details:', message);
        facultySummary.textContent = `Faculty details unavailable: ${message}`;
        facultyList.replaceChildren();
        return;
      }
      renderFacultyInfo(response?.mappings || {});
    });
  });
}

function saveAttendanceConfig(callback) {
  const academicYear = attendanceYearInput?.value.trim() || '';
  if (!academicYear) {
    if (attFetchStatus) attFetchStatus.textContent = 'Enter an academic year before refreshing.';
    return;
  }
  const config = {
    academicYear,
    activeSemester: attendanceSemesterSelect?.value || DEFAULT_ATTENDANCE_CONFIG.activeSemester,
    semesters: ATTENDANCE_SEMESTERS,
    followTimetableTerm: followTimetableTermCheckbox?.checked !== false
  };
  storage.set({ [ATTENDANCE_CONFIG_KEY]: config }, () => {
    const error = typeof chrome !== 'undefined' ? chrome.runtime?.lastError : null;
    if (error) {
      if (attFetchStatus) attFetchStatus.textContent = `Could not save attendance settings: ${error.message}`;
      return;
    }
    if (callback) callback(config);
  });
}

function applyLunchPhaseSelections(selections = {}) {
  lunchPhaseSelects.forEach(select => {
    const savedValue = selections[select.dataset.day] || 'auto';
    select.value = [...select.options].some(option => option.value === savedValue)
      ? savedValue
      : 'auto';
  });
}

// ── Load saved state on popup open ────────────────────────────────────────
storage.get({
  enabled: true,
  mode: 'name-only',
  threshold: 75,
  [ATTENDANCE_KEY]: [],
  [ATTENDANCE_TERMS_KEY]: {},
  [ATTENDANCE_META_KEY]: {},
  [ATTENDANCE_CONFIG_KEY]: DEFAULT_ATTENDANCE_CONFIG,
  [LUNCH_PHASE_KEY]: {}
}, res => {
  applyUI(res.enabled, res.mode);
  if (thresholdInput) {
    thresholdInput.value = res.threshold || 75;
  }
  applyLunchPhaseSelections(res[LUNCH_PHASE_KEY]);
  renderAttendanceInfo(res);
  updateFacultyVisibility();
});

if (attendanceYearInput) {
  attendanceYearInput.addEventListener('change', () => saveAttendanceConfig());
}
if (attendanceSemesterSelect) {
  attendanceSemesterSelect.addEventListener('change', () => saveAttendanceConfig());
}
if (followTimetableTermCheckbox) {
  followTimetableTermCheckbox.addEventListener('change', () => saveAttendanceConfig());
}
if (refreshAttendanceButton) {
  refreshAttendanceButton.addEventListener('click', () => {
    if (!attendanceYearInput?.value.trim()) {
      if (attFetchStatus) attFetchStatus.textContent = 'Enter an academic year before refreshing.';
      return;
    }
    refreshAttendanceButton.disabled = true;
    if (attFetchStatus) attFetchStatus.textContent = 'Saving settings and contacting the ERP…';
    saveAttendanceConfig(() => {
      chrome.tabs.query({ active: true, currentWindow: true }, tabs => {
        const queryError = typeof chrome !== 'undefined' ? chrome.runtime?.lastError : null;
        if (queryError || !tabs?.[0]?.id) {
          refreshAttendanceButton.disabled = false;
          if (attFetchStatus) attFetchStatus.textContent = queryError?.message || 'Open a KL ERP page before refreshing.';
          return;
        }
        chrome.tabs.sendMessage(tabs[0].id, { type: 'KL_REFRESH_ATTENDANCE' }, response => {
          const sendError = typeof chrome !== 'undefined' ? chrome.runtime?.lastError : null;
          refreshAttendanceButton.disabled = false;
          if (sendError) {
            if (attFetchStatus) attFetchStatus.textContent = 'Open or reload a KL ERP page before refreshing attendance.';
            return;
          }
          if (attFetchStatus) {
            attFetchStatus.textContent = response?.message ||
              (response?.ok ? 'Attendance refreshed.' : 'Attendance refresh failed. Cached data was kept.');
          }
        });
      });
    });
  });
}

if (typeof chrome !== 'undefined' && chrome.storage?.onChanged) {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !(
      changes[ATTENDANCE_KEY] ||
      changes[ATTENDANCE_TERMS_KEY] ||
      changes[ATTENDANCE_META_KEY] ||
      changes[ATTENDANCE_CONFIG_KEY]
    )) return;
    storage.get({
      [ATTENDANCE_KEY]: [],
      [ATTENDANCE_TERMS_KEY]: {},
      [ATTENDANCE_META_KEY]: {},
      [ATTENDANCE_CONFIG_KEY]: DEFAULT_ATTENDANCE_CONFIG
    }, renderAttendanceInfo);
  });

}

lunchPhaseSelects.forEach(select => {
  select.addEventListener('change', () => {
    storage.get({ [LUNCH_PHASE_KEY]: {} }, res => {
      const selections = { ...(res[LUNCH_PHASE_KEY] || {}) };
      selections[select.dataset.day] = select.value;
      storage.set({ [LUNCH_PHASE_KEY]: selections });
    });
  });
});

// ── ON/OFF toggle ──────────────────────────────────────────────────────────
toggle.addEventListener('change', () => {
  const enabled = toggle.checked;
  storage.get({ mode: 'name-only' }, ({ mode }) => {
    storage.set({ enabled }, () => applyUI(enabled, mode));
  });
});

// ── Mode buttons ───────────────────────────────────────────────────────────
modeButtons.forEach(btn => {
  btn.addEventListener('click', () => {
    const newMode = btn.dataset.mode;
    storage.get({ enabled: true }, ({ enabled }) => {
      storage.set({ mode: newMode }, () => applyUI(enabled, newMode));
    });
  });
});

// ── Threshold change ───────────────────────────────────────────────────────
if (thresholdInput) {
  thresholdInput.addEventListener('change', () => {
    const val = parseInt(thresholdInput.value, 10);
    if (!isNaN(val) && val >= 50 && val <= 100) {
      storage.set({ threshold: val });
    }
  });
}

