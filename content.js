// KL University ERP – Subject Code Replacer v3.2
// Upgraded: Attendance Analysis, What-If Calculator, LTPS Badges, & Live Timetable Status Bar.

// =============================================================================
// KLU TIMETABLE CONFIGURATION
// =============================================================================
function clockToMinutes(clock) {
  const [hours, minutes] = String(clock).split(':').map(Number);
  return hours * 60 + minutes;
}

const KLU_PERIOD_CONFIG = {
  slots: [
    { period: 1, start: '07:10', end: '08:00' },
    { period: 2, start: '08:00', end: '08:50' },
    { period: 3, start: '09:20', end: '10:10' },
    { period: 4, start: '10:10', end: '11:00' },
    { period: 5, start: '11:10', end: '12:00' },
    { period: 6, start: '12:00', end: '12:50' },
    { period: 7, start: '13:00', end: '13:50' },
    { period: 8, start: '13:50', end: '14:40' },
    { period: 9, start: '14:50', end: '15:40' },
    { period: 10, start: '15:50', end: '16:40' },
    { period: 11, start: '16:40', end: '17:30' }
  ],
  breaks: [
    { start: '08:50', end: '09:20' },
    { start: '11:00', end: '11:10' },
    { start: '12:50', end: '13:00' },
    { start: '14:40', end: '14:50' },
    { start: '15:40', end: '15:50' }
  ],
  lunchPhases: [
    { id: 'phase1', label: 'Phase 1', start: '12:00', end: '13:00' },
    { id: 'phase2', label: 'Phase 2', start: '12:50', end: '13:50' },
    { id: 'phase3', label: 'Phase 3', start: '13:50', end: '14:50' }
  ]
};

(async () => {

  // ── 1. Subject codes ───────────────────────────────────────────────────────
  let subjectMap = {};
  try {
    const res = await fetch(chrome.runtime.getURL('subject_codes.json'));
    subjectMap = await res.json();
  } catch (err) {
    console.error('[KL] Could not load subject_codes.json:', err);
  }

  // Load dynamically learned subjects
  let customSubjects = {};
  await new Promise(r => {
    try {
      chrome.storage.local.get(['kl_custom_subjects'], d => {
        if (d.kl_custom_subjects) customSubjects = d.kl_custom_subjects;
        r();
      });
    } catch { r(); }
  });

  Object.assign(subjectMap, customSubjects);

  // ── Faculty mapping learned from the ERP Courses profile table ─────────────
  let facultyMappings = {};
  let facultyMappingsUpdatedAt = 0;
  function getFacultyAccountId(text) {
    return String(text || '').match(/\bWelcome\s+([A-Za-z0-9._-]+)/i)?.[1] || '';
  }

  async function getCurrentFacultyAccountId() {
    const pageAccountId = getFacultyAccountId(document.body?.textContent);
    if (pageAccountId || document.querySelector('input[type="password"]')) return pageAccountId;

    try {
      const url = new URL('/index.php', location.origin);
      url.searchParams.set('r', 'site/indexindi');
      const response = await fetch(url.href, { credentials: 'same-origin', cache: 'no-store' });
      if (!response.ok) throw new Error(`ERP account lookup failed (HTTP ${response.status}).`);
      const html = await response.text();
      const accountId = getFacultyAccountId(new DOMParser().parseFromString(html, 'text/html').body?.textContent);
      if (!accountId) throw new Error('The signed-in ERP account could not be identified.');
      return accountId;
    } catch (error) {
      console.warn('[KL] Could not identify the signed-in ERP account; faculty data will not be cached:', error);
      return '';
    }
  }

  const facultyAccountId = await getCurrentFacultyAccountId();
  const facultyStorageKey = facultyAccountId
    ? `kl_faculty_mappings_${encodeURIComponent(facultyAccountId)}`
    : '';
  const facultyUpdatedAtKey = facultyStorageKey ? `${facultyStorageKey}_updated_at` : '';
  await new Promise(r => {
    if (!facultyStorageKey) {
      r();
      return;
    }
    try {
      chrome.storage.local.get([facultyStorageKey, facultyUpdatedAtKey], d => {
        const error = chrome.runtime.lastError;
        if (error) {
          console.error('[KL] Could not read cached faculty details:', error.message);
          r();
          return;
        }
        if (d[facultyStorageKey]) facultyMappings = d[facultyStorageKey];
        facultyMappingsUpdatedAt = Number(d[facultyUpdatedAtKey]) || 0;
        r();
      });
    } catch (error) {
      console.error('[KL] Could not read cached faculty details:', error);
      r();
    }
  });

  function normalizeFacultyCode(code) {
    return String(code || '')
      .trim()
      .toUpperCase()
      .replace(/\s+/g, '')
      .replace(/[L]$/, '');
  }

  function normalizeFacultySection(section) {
    const value = String(section || '').trim().toUpperCase();
    const match = value.match(/S[-\s]*(\d+)/);
    return match ? `S-${match[1]}` : value.replace(/\s+/g, '');
  }

  function addFacultyRows(sourceDocument, mappings) {
    let rowsFound = 0;

    for (const table of sourceDocument.querySelectorAll('table')) {
      const headerRow = table.querySelector('thead tr') || table.querySelector('tr');
      if (!headerRow) continue;
      const headers = [...headerRow.querySelectorAll('th, td')]
        .map(cell => cell.textContent.trim().toLowerCase().replace(/\s+/g, ' '));
      const courseCodeIndex = headers.findIndex(h => h.includes('coursecode') || h.includes('course code') || h.includes('subject code'));
      const courseDescIndex = headers.findIndex(h => h.includes('coursedesc') || h.includes('course desc') || h.includes('course name') || h === 'subject');
      const ltpsIndex = headers.findIndex(h => h === 'ltps' || h.includes('l/t/p/s') || h.includes('ltps'));
      const sectionIndex = headers.findIndex(h => h === 'section' || h.includes('section'));
      const yearIndex = headers.findIndex(h => h === 'academicyear' || h.includes('academic year'));
      const semesterIndex = headers.findIndex(h => h === 'semester' || h.includes('semester'));
      const facultyIndex = headers.findIndex(h => h.includes('facultyname') || h.includes('faculty name') || h.includes('teacher'));
      if (courseCodeIndex === -1 || facultyIndex === -1) continue;

      const rows = table.querySelectorAll('tbody tr');
      const dataRows = rows.length ? rows : [...table.querySelectorAll('tr')].slice(1);
      for (const row of dataRows) {
        const cells = [...row.querySelectorAll('td')];
        if (cells.length <= Math.max(courseCodeIndex, facultyIndex)) continue;
        const rawCode = cells[courseCodeIndex]?.textContent.trim();
        const faculty = cells[facultyIndex]?.textContent.trim();
        const ltps = ltpsIndex >= 0 ? cells[ltpsIndex]?.textContent.trim().toUpperCase().charAt(0) : '';
        const courseDesc = courseDescIndex >= 0 ? cells[courseDescIndex]?.textContent.trim() : '';
        if (!rawCode || !faculty) continue;

        rowsFound++;
        const normalizedCode = normalizeFacultyCode(rawCode);
        const entry = mappings[normalizedCode] || { sections: {}, facultyRows: [] };
        entry.name = entry.name || courseDesc;
        entry.sections ||= {};
        entry.facultyRows ||= [];
        const section = sectionIndex >= 0 ? cells[sectionIndex]?.textContent.trim() || '' : '';
        const sectionKey = normalizeFacultySection(section);
        const record = {
          name: faculty,
          component: ['L', 'T', 'P', 'S'].includes(ltps) ? ltps : '',
          section: sectionKey,
          academicYear: yearIndex >= 0 ? cells[yearIndex]?.textContent.trim() || '' : '',
          semester: semesterIndex >= 0 ? cells[semesterIndex]?.textContent.trim() || '' : ''
        };
        if (!entry.facultyRows.some(existing =>
          existing.name === record.name &&
          existing.component === record.component &&
          existing.section === record.section &&
          existing.academicYear === record.academicYear &&
          existing.semester === record.semester
        )) {
          entry.facultyRows.push(record);
        }

        if (ltps && ['L', 'T', 'P', 'S'].includes(ltps)) {
          if (sectionKey) {
            entry.sections[sectionKey] ||= {};
            if (!entry.sections[sectionKey][ltps]) entry.sections[sectionKey][ltps] = faculty;
          } else if (!entry[ltps]) {
            entry[ltps] = faculty;
          }
        } else {
          if (!entry.default) entry.default = faculty;
        }
        mappings[normalizedCode] = entry;
      }
    }
    return rowsFound;
  }

  function getFacultyPageCount(sourceDocument) {
    let lastPage = 1;
    for (const anchor of sourceDocument.querySelectorAll('a[href]')) {
      try {
        const url = new URL(anchor.href, location.href);
        const route = (url.searchParams.get('r') || '').toLowerCase();
        if (route.includes('studentcoursemappingmasterinfoview') && route.includes('tab_index_personal')) {
          lastPage = Math.max(lastPage, Number(url.searchParams.get('page')) || 1);
        }
      } catch {}
    }
    const shown = (sourceDocument.body?.textContent || '').match(/showing\s+(\d+)\s*-\s*(\d+)\s+of\s+(\d+)\s+items/i);
    if (shown) {
      const pageSize = Number(shown[2]) - Number(shown[1]) + 1;
      if (pageSize > 0) lastPage = Math.max(lastPage, Math.ceil(Number(shown[3]) / pageSize));
    }
    return lastPage;
  }

  function facultyCoursesUrl(page) {
    const url = new URL('/index.php', location.origin);
    url.searchParams.set('r', 'studentinfo/studentcoursemappingmasterinfoview/tab_index_personal');
    url.searchParams.set('page', String(page));
    return url.href;
  }

  async function fetchFacultyPage(page) {
    const response = await fetch(facultyCoursesUrl(page), {
      method: 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: {
        'X-Requested-With': 'XMLHttpRequest',
        'X-PJAX': 'true',
        'X-PJAX-Container': '#Studentcoursemiv',
        Accept: 'text/html, */*; q=0.01'
      }
    });
    if (response.status === 401 || response.status === 403 || response.status === 302) {
      throw new Error('ERP session expired or access was denied. Sign in, then the faculty list will refresh automatically.');
    }
    if (!response.ok) {
      throw new Error(`ERP Courses request failed (HTTP ${response.status}).`);
    }
    const html = await response.text();
    const sourceDocument = new DOMParser().parseFromString(html, 'text/html');
    if (
      sourceDocument.querySelector('input[type="password"]') ||
      (response.redirected && /login|signin/i.test(response.url))
    ) {
      throw new Error('ERP session expired. Sign in, then the faculty list will refresh automatically.');
    }
    return sourceDocument;
  }

  async function saveFacultyMappings(mappings, updatedAt) {
    if (!facultyStorageKey) return;
    await new Promise((resolve, reject) => {
      chrome.storage.local.set({
        [facultyStorageKey]: mappings,
        [facultyUpdatedAtKey]: updatedAt
      }, () => {
        const error = chrome.runtime.lastError;
        if (error) reject(new Error(error.message));
        else resolve();
      });
    });
  }

  async function refreshFacultyMappings() {
    const hasCachedMappings = Object.keys(facultyMappings).length > 0;
    const cacheIsFresh = hasCachedMappings &&
      facultyMappingsUpdatedAt > 0 &&
      Date.now() - facultyMappingsUpdatedAt < 12 * 60 * 60 * 1000;
    const mergedMappings = cacheIsFresh
      ? JSON.parse(JSON.stringify(facultyMappings))
      : {};
    let rowsFound = addFacultyRows(document, mergedMappings);
    let refreshComplete = cacheIsFresh;

    if (!cacheIsFresh) {
      try {
        const firstPage = await fetchFacultyPage(1);
        rowsFound += addFacultyRows(firstPage, mergedMappings);
        const pageCount = Math.max(2, getFacultyPageCount(firstPage));
        for (let page = 2; page <= pageCount; page++) {
          const nextPage = await fetchFacultyPage(page);
          rowsFound += addFacultyRows(nextPage, mergedMappings);
        }
        refreshComplete = true;
      } catch (error) {
        refreshComplete = false;
        if (!rowsFound) {
          console.warn('[KL] Could not refresh faculty details from ERP Courses:', error);
          return;
        }
        console.warn('[KL] Faculty refresh was incomplete; saving available ERP course rows:', error);
      }
    }

    if (!rowsFound) {
      if (hasCachedMappings) return;
      console.warn('[KL] ERP Courses did not return any course/faculty rows.');
      return;
    }
    try {
      await saveFacultyMappings(mergedMappings, refreshComplete ? Date.now() : 0);
      facultyMappings = mergedMappings;
      facultyMappingsUpdatedAt = refreshComplete ? Date.now() : 0;
    } catch (error) {
      console.error('[KL] Could not save faculty details:', error);
    }
  }

  function getFacultyName(originalCode, typeLetter, subjectName, section) {
    const candidates = [
      normalizeFacultyCode(originalCode),
      normalizeFacultyCode(String(originalCode || '').replace(/-[LTPS]\b/i, '')),
      normalizeFacultyCode(String(originalCode || '').split(/\s+/)[0])
    ].filter(Boolean);

    for (const code of candidates) {
      const entry = facultyMappings[code];
      if (!entry) continue;
      const sectionKey = normalizeFacultySection(section);
      const sectionFaculty = sectionKey && typeLetter
        ? entry.sections?.[sectionKey]?.[typeLetter]
        : '';
      if (sectionFaculty) return sectionFaculty;

      const matchingFaculty = (entry.facultyRows || [])
        .filter(row => row.component === typeLetter && (!sectionKey || row.section === sectionKey))
        .map(row => row.name);
      const uniqueFaculty = [...new Set(matchingFaculty)];
      if (uniqueFaculty.length === 1) return uniqueFaculty[0];
      if (entry.facultyRows?.length) continue;

      if (typeLetter && entry[typeLetter]) return entry[typeLetter];
      if (entry.default) return entry.default;
      const firstFaculty = ['L', 'T', 'P', 'S'].map(letter => entry[letter]).find(Boolean);
      if (firstFaculty) return firstFaculty;
    }
    return '';
  }

  const lookup = {};
  for (const [code, name] of Object.entries(subjectMap || {})) {
    if (code) lookup[code.trim().toUpperCase()] = { name, originalCode: code.trim() };
  }
  let allCodes = [];
  const baseLookup = {};
  function normalizeCourseCode(code) {
    return String(code || '').trim().toUpperCase().replace(/^PCC/, '').replace(/[EL]$/, '');
  }
  function rebuildCodeLookups() {
    allCodes = Object.keys(lookup).sort((a, b) => b.length - a.length);
    for (const base of Object.keys(baseLookup)) delete baseLookup[base];
    for (const code of allCodes) {
      const base = normalizeCourseCode(code);
      if (!base) continue;
      const current = baseLookup[base];
      const priority = code === base ? 0 : code.startsWith('PCC') ? 2 : 1;
      const currentPriority = current
        ? (current === base ? 0 : current.startsWith('PCC') ? 2 : 1)
        : Infinity;
      if (priority < currentPriority) baseLookup[base] = code;
    }
  }
  rebuildCodeLookups();

  // ── 2. State ───────────────────────────────────────────────────────────────
  const state = { enabled: true, mode: 'name-only', threshold: 75 };
  let isProcessing = false;
  const LUNCH_PHASE_KEY = 'kl_lunch_phase_by_day';
  let lunchPhaseSelections = {};
  await new Promise(resolve => {
    try {
      chrome.storage.local.get({
        enabled: true,
        mode: 'name-only',
        threshold: 75,
        [LUNCH_PHASE_KEY]: {}
      }, r => {
        if (r) {
          if (r.enabled   !== undefined) state.enabled   = Boolean(r.enabled);
          if (r.mode      !== undefined) state.mode      = String(r.mode);
          if (r.threshold !== undefined) state.threshold = Number(r.threshold) || 75;
          lunchPhaseSelections = r[LUNCH_PHASE_KEY] || {};
        }
        resolve();
      });
    } catch { resolve(); }
  });

  // ── 3. Attendance storage ──────────────────────────────────────────────────
  const ATT_KEY = 'kl_erp_attendance';
  const ATTENDANCE_TERMS_KEY = 'kl_erp_attendance_by_term';
  const ATTENDANCE_META_KEY = 'kl_erp_attendance_meta';
  const ATTENDANCE_CONFIG_KEY = 'kl_erp_attendance_config';
  const ATTENDANCE_FORM_URL = new URL(
    '/index.php?r=studentattendance%2Fstudentdailyattendance%2Fsearchgetinput',
    location.origin
  ).href;
  const ATTENDANCE_SEMESTERS = ['Odd Sem', 'Even Sem', 'Summer Term', 'Term3'];
  const DEFAULT_ATTENDANCE_CONFIG = {
    academicYear: '2026-2027',
    activeSemester: 'Odd Sem',
    semesters: ATTENDANCE_SEMESTERS,
    followTimetableTerm: true
  };
  const ATTENDANCE_AUTO_REFRESH_INTERVAL = 15 * 60 * 1000;
  let attendanceConfig = { ...DEFAULT_ATTENDANCE_CONFIG };
  let attendanceTerms = {};
  let attendanceMeta = {};

  await new Promise(resolve => {
    try {
      chrome.storage.local.get({
        [ATTENDANCE_CONFIG_KEY]: DEFAULT_ATTENDANCE_CONFIG,
        [ATTENDANCE_TERMS_KEY]: {},
        [ATTENDANCE_META_KEY]: {}
      }, result => {
        attendanceConfig = { ...DEFAULT_ATTENDANCE_CONFIG, ...(result[ATTENDANCE_CONFIG_KEY] || {}) };
        attendanceTerms = result[ATTENDANCE_TERMS_KEY] || {};
        attendanceMeta = result[ATTENDANCE_META_KEY] || {};
        resolve();
      });
    } catch (error) {
      console.error('[KL] Could not load attendance settings:', error);
      resolve();
    }
  });

  async function loadAttendance() {
    return new Promise(resolve => {
      try {
        chrome.storage.local.get({ [ATT_KEY]: [] }, data => {
          const termKey = `${attendanceConfig.academicYear}::${attendanceConfig.activeSemester}`;
          const cachedRows = attendanceTerms[termKey]?.rows;
          const canUseLegacyCache = attendanceConfig.activeSemester === 'Odd Sem' &&
            Object.keys(attendanceTerms).length === 0;
          resolve(cachedRows || (canUseLegacyCache ? data[ATT_KEY] || [] : []));
        });
      } catch (error) {
        console.error('[KL] Could not load cached attendance:', error);
        resolve([]);
      }
    });
  }
  let attendanceData = await loadAttendance();
  // ── 4. Robust ERP Attendance scraper ──────────────────────────────────────
  function isAttendancePage() {
    const url = location.href.toLowerCase();
    if (url.includes('attendance') || url.includes('attendence')) return true;
    const h = document.querySelector('h1,h2,h3,.page-title,.panel-title,.portlet-title');
    return !!(h && /attendance/i.test(h.textContent));
  }

  function isTimetablePage() {
    if (isAttendancePage()) return false;
    const url = new URL(location.href);
    const route = `${url.pathname} ${url.searchParams.get('r') || ''}`;
    if (!/timetable/i.test(route)) return false;
    return [...document.querySelectorAll('table:not(.kl-ltps-table)')].some(table => {
      const headerInfo = findHeaderRow(table);
      if (!headerInfo) return false;
      const headerCells = [...headerInfo.headerRow.querySelectorAll(headerInfo.cellTag)];
      if (headerCells.length < 4) return false;
      return [...table.querySelectorAll('tr')].some(row => {
        if (row === headerInfo.headerRow) return false;
        const dayCell = row.querySelector('td:first-child, th:first-child');
        return dayCell &&
          getDayIndexFromText(dayCell.textContent) !== -1 &&
          row.querySelectorAll('td').length >= 3;
      });
    });
  }

  /**
   * Finds the header row of a table regardless of whether it uses <th> or <td>.
   * Returns { headerRow: TR, cellTag: 'th'|'td' }
   */
  function findAttendanceHeaderRow(table) {
    const theadRow = table.querySelector('thead tr');
    if (theadRow && theadRow.querySelectorAll('th').length > 2) return { headerRow: theadRow, cellTag: 'th' };
    for (const tr of table.querySelectorAll('tr')) {
      const ths = tr.querySelectorAll('th');
      if (ths.length > 2) return { headerRow: tr, cellTag: 'th' };
    }
    const firstTr = table.querySelector('tr');
    if (firstTr && firstTr.querySelectorAll('td').length > 2) return { headerRow: firstTr, cellTag: 'td' };
    return null;
  }

  async function parseAttendanceDocument(sourceDocument) {
    const tables = sourceDocument.querySelectorAll('table');
    let newSubjectsFound = false;

    for (let ti = 0; ti < tables.length; ti++) {
      const table = tables[ti];
      const hInfo = findAttendanceHeaderRow(table);
      if (!hInfo) continue;

      const { headerRow, cellTag } = hInfo;
      const rawHeaders = [...headerRow.querySelectorAll(cellTag)].map(c => c.textContent?.trim() || '');
      const headers    = rawHeaders.map(h => h.toLowerCase().replace(/\s+/g, ' '));

      // Subject Mapping Extraction (Self-Learning)
      const cCodeIdx = headers.findIndex(h => h.includes('coursecode') || h.includes('course code') || h.includes('subject code'));
      const cDescIdx = headers.findIndex(h => h.includes('coursedesc') || h.includes('course desc') || h.includes('course name') || h === 'subject');

      const allTrs = [...table.querySelectorAll('tbody tr')];
      const dataTrs = allTrs.length > 0 ? allTrs : [...table.querySelectorAll('tr')].filter(tr => tr !== headerRow);

      if (cCodeIdx !== -1 && cDescIdx !== -1) {
        for (const tr of dataTrs) {
          const cells = [...tr.querySelectorAll('td')];
          const code = cells[cCodeIdx]?.textContent?.trim();
          const desc = cells[cDescIdx]?.textContent?.trim();
          if (code && desc && code.length > 3 && desc.length > 3) {
            const upperCode = code.toUpperCase();
            if (!subjectMap[upperCode] || subjectMap[upperCode] !== desc) {
              subjectMap[upperCode] = desc;
              customSubjects[upperCode] = desc;
              lookup[upperCode] = { name: desc, originalCode: code };
              newSubjectsFound = true;
            }
          }
        }
      }

      // Must have at least coursedesc/coursecode and one of conducted/attended/percentage
      const hasCourse = cDescIdx !== -1 || cCodeIdx !== -1;
      const hasData   = headers.some(h => h.includes('conducted') || h.includes('attended') || h.includes('percentage') || h.includes('percent') || h === '%');

      if (!hasCourse || !hasData) continue;

      // Map column indices
      const idx = {};
      headers.forEach((h, i) => {
        if      (h.includes('coursedesc') || h.includes('course desc') || h.includes('course name')) idx.coursedesc = i;
        else if (h.includes('coursecode') || h.includes('course code') || h.includes('subject code')) idx.coursecode = i;
        else if (h === 'ltps' || h === 'type' || h === 'l/t/p/s' || h.includes('structure'))          idx.ltps      = i;
        else if (h.includes('total conducted') || (h.includes('conducted') && !h.includes('before'))) idx.conducted = i;
        else if (h.includes('total attended')  || h === 'attended' || h === 'total attended')         idx.attended  = i;
        else if (h.includes('total absent')    || h === 'absent'   || h === 'total absent')           idx.absent    = i;
        else if (h.includes('percentage') || h === 'percent' || h === '%')                            idx.pct       = i;
      });

      const rows = [];
      for (const tr of dataTrs) {
        const cells = [...tr.querySelectorAll('td')];
        if (cells.length < 3) continue;

        const get = k => {
          if (idx[k] === undefined || !cells[idx[k]]) return '';
          return cells[idx[k]].textContent?.trim() || '';
        };

        const coursedesc = get('coursedesc') || get('coursecode');
        const coursecode = get('coursecode');
        if (!coursedesc) continue;

        const rawLtps = get('ltps').toUpperCase();
        let ltps = rawLtps.replace(/[^LTPS]/g, '').charAt(0) || '';
        if (!ltps) {
          for (const cell of cells) {
            const ct = (cell.textContent || '').trim().toUpperCase();
            if (ct === 'L' || ct === 'T' || ct === 'P' || ct === 'S') { ltps = ct; break; }
          }
        }

        // Check if full LTPS structure exists e.g. "3-0-2-1" or "3-1-0-4"
        const structureMatch = (get('ltps') + ' ' + (cells[0]?.textContent || '') + ' ' + coursedesc).match(/\b(\d+-\d+-\d+-\d+)\b/);
        const structure = structureMatch ? structureMatch[1] : '';

        const conducted = parseInt(get('conducted').replace(/[^0-9]/g, '')) || 0;
        const attended  = parseInt(get('attended').replace(/[^0-9]/g, ''))  || 0;
        const absent    = parseInt(get('absent').replace(/[^0-9]/g, ''))    || 0;
        const pctRaw    = get('pct').replace(/[^0-9.]/g, '');
        const pct       = parseFloat(pctRaw) || (conducted > 0 ? (attended / conducted) * 100 : 0);

        const row = {
          coursedesc: coursedesc.trim(),
          coursecode: (coursecode || '').trim(),
          ltps,
          structure,
          conducted,
          attended,
          absent,
          pct
        };
        rows.push(row);
      }

      if (rows.length > 0) {
        if (newSubjectsFound) {
          rebuildCodeLookups();
          try {
            await saveAttendanceStorage({ kl_custom_subjects: customSubjects });
          } catch (error) {
            console.error('[KL] Could not save learned subject mappings:', error);
          }
        }
        return rows;
      }
    }

    if (newSubjectsFound) {
      rebuildCodeLookups();
      try {
        await saveAttendanceStorage({ kl_custom_subjects: customSubjects });
      } catch (error) {
        console.error('[KL] Could not save learned subject mappings:', error);
      }
    }
    return [];
  }

  function attendanceTermKey(year, semester) {
    return `${year}::${semester}`;
  }

  async function getTimetableAttendanceTerm() {
    const url = new URL(location.href);
    const yearId = url.searchParams.get('UniversityMasterAcademicTimetableView[academicyear]');
    const semesterId = url.searchParams.get('UniversityMasterAcademicTimetableView[semesterid]');
    if (!yearId || !semesterId) return null;

    const { form } = await fetchAttendanceForm();
    const yearSelect = form.querySelector('select[name="DynamicModel[academicyear]"]');
    const semesterSelect = form.querySelector('select[name="DynamicModel[semesterid]"]');
    const yearOption = [...yearSelect.options].find(option => option.value === yearId);
    const semesterOption = [...semesterSelect.options].find(option => option.value === semesterId);
    if (!yearOption || !semesterOption) {
      throw new Error('The timetable year or semester could not be matched to the ERP attendance form.');
    }

    return {
      academicYear: yearOption.textContent.trim(),
      activeSemester: semesterOption.textContent.trim()
    };
  }

  async function syncAttendanceTermToTimetable() {
    if (attendanceConfig.followTimetableTerm === false) return;
    const timetableTerm = await getTimetableAttendanceTerm();
    if (!timetableTerm || (
      timetableTerm.academicYear === attendanceConfig.academicYear &&
      timetableTerm.activeSemester === attendanceConfig.activeSemester
    )) return;

    const previousKey = attendanceTermKey(attendanceConfig.academicYear, attendanceConfig.activeSemester);
    if (attendanceData.length && !attendanceTerms[previousKey]) {
      attendanceTerms = {
        ...attendanceTerms,
        [previousKey]: {
          rows: attendanceData,
          updatedAt: null,
          year: attendanceConfig.academicYear,
          semester: attendanceConfig.activeSemester,
          legacy: true
        }
      };
    }
    attendanceConfig = { ...attendanceConfig, ...timetableTerm };
    const activeKey = attendanceTermKey(attendanceConfig.academicYear, attendanceConfig.activeSemester);
    attendanceData = attendanceTerms[activeKey]?.rows || [];
    await saveAttendanceStorage({
      [ATTENDANCE_CONFIG_KEY]: attendanceConfig,
      [ATTENDANCE_TERMS_KEY]: attendanceTerms,
      [ATT_KEY]: attendanceData
    });
    if (processedCells.size > 0) reapplyAll();
    else processTables();
  }

  function findAttendanceForm(sourceDocument) {
    return [...sourceDocument.forms].find(form =>
      /studentdailyattendance/i.test(form.getAttribute('action') || ATTENDANCE_FORM_URL) &&
      form.querySelector('input[name="_csrf"]') &&
      form.querySelector('select[name="DynamicModel[academicyear]"]') &&
      form.querySelector('select[name="DynamicModel[semesterid]"]')
    ) || null;
  }

  function findOptionByLabel(select, label) {
    const target = String(label || '').trim().toLowerCase();
    return [...select.options].find(option =>
      option.textContent.trim().replace(/\s+/g, ' ').toLowerCase() === target
    ) || null;
  }

  function isAttendanceLoginPage(doc, responseUrl) {
    const url = String(responseUrl || '').toLowerCase();
    if (/login|signin|sign-in/.test(url)) return true;
    const text = (doc.body?.textContent || '').toLowerCase();
    return !findAttendanceForm(doc) && (
      Boolean(doc.querySelector('input[type="password"]')) ||
      /session (?:has )?expired|please log in|sign in to continue|\blogin\b/.test(text)
    );
  }

  async function fetchAttendanceForm() {
    const response = await fetch(ATTENDANCE_FORM_URL, {
      method: 'GET',
      credentials: 'same-origin',
      cache: 'no-store'
    });
    if (!response.ok) {
      if (response.status === 401 || response.status === 403) {
        throw new Error('ERP session expired or access was denied. Sign in to the ERP, then refresh attendance again.');
      }
      throw new Error(`ERP form request failed (HTTP ${response.status}).`);
    }

    const html = await response.text();
    const doc = new DOMParser().parseFromString(html, 'text/html');
    if (isAttendanceLoginPage(doc, response.url)) {
      throw new Error('ERP session expired. Sign in to the ERP, then refresh attendance again.');
    }

    const form = findAttendanceForm(doc);
    if (!form) {
      throw new Error('The ERP attendance form was not found in the response.');
    }
    return { doc, form };
  }

  async function requestAttendanceTerm(year, semester) {
    const { form } = await fetchAttendanceForm();
    const yearSelect = form.querySelector('select[name="DynamicModel[academicyear]"]');
    const semesterSelect = form.querySelector('select[name="DynamicModel[semesterid]"]');
    const yearOption = findOptionByLabel(yearSelect, year);
    const semesterOption = findOptionByLabel(semesterSelect, semester);
    if (!yearOption) throw new Error(`Academic year "${year}" is not available in the ERP form.`);
    if (!semesterOption) throw new Error(`Semester "${semester}" is not available in the ERP form.`);

    const body = new URLSearchParams();
    for (const [name, value] of new FormData(form).entries()) {
      if (typeof value === 'string') body.append(name, value);
    }
    body.set(yearSelect.name, yearOption.value);
    body.set(semesterSelect.name, semesterOption.value);

    const action = new URL(form.getAttribute('action') || ATTENDANCE_FORM_URL, ATTENDANCE_FORM_URL);
    if (action.origin !== location.origin) {
      throw new Error('The ERP attendance form points outside the signed-in ERP origin.');
    }
    action.searchParams.set('r', 'studentattendance/studentdailyattendance/courselist');

    const method = String(form.method || form.getAttribute('method') || 'get').trim().toUpperCase();
    if (method !== 'GET' && method !== 'POST') {
      throw new Error(`Unsupported ERP attendance form method: ${method}.`);
    }

    const requestUrl = new URL(action.href);
    const requestOptions = {
      method,
      credentials: 'same-origin',
      cache: 'no-store',
      redirect: 'follow',
      headers: {
        Accept: 'text/html',
        'X-Requested-With': 'XMLHttpRequest'
      }
    };
    if (method === 'POST') {
      requestOptions.headers['Content-Type'] = 'application/x-www-form-urlencoded; charset=UTF-8';
      requestOptions.body = body.toString();
    } else {
      body.forEach((value, name) => requestUrl.searchParams.set(name, value));
    }

    const response = await fetch(requestUrl.href, requestOptions);
    if (!response.ok) {
      if (response.status === 401 || response.status === 403) {
        throw new Error('ERP session expired or access was denied. Sign in to the ERP, then refresh attendance again.');
      }
      throw new Error(`ERP attendance request failed (HTTP ${response.status}).`);
    }

    const html = await response.text();
    const doc = new DOMParser().parseFromString(html, 'text/html');
    if (isAttendanceLoginPage(doc, response.url)) {
      throw new Error('ERP session expired. Sign in to the ERP, then refresh attendance again.');
    }

    const rows = await parseAttendanceDocument(doc);
    if (rows.length === 0) {
      throw new Error(`The ERP returned no attendance rows for ${semester}.`);
    }
    return rows;
  }

  function saveAttendanceStorage(values) {
    return new Promise((resolve, reject) => {
      try {
        chrome.storage.local.set(values, () => {
          const error = chrome.runtime.lastError;
          if (error) reject(new Error(error.message));
          else resolve();
        });
      } catch (error) {
        reject(error);
      }
    });
  }

  let attendanceRefreshPromise = null;
  async function refreshAttendanceFromErp(options = {}) {
    if (attendanceRefreshPromise) return attendanceRefreshPromise;
    attendanceRefreshPromise = (async () => {
      if (!options.termSynced) await syncAttendanceTermToTimetable();
      const year = String(attendanceConfig.academicYear || '').trim();
      const configuredSemesters = Array.isArray(attendanceConfig.semesters)
        ? [...new Set(attendanceConfig.semesters.filter(semester => ATTENDANCE_SEMESTERS.includes(semester)))]
        : [];
      const semesters = configuredSemesters.length ? configuredSemesters : ATTENDANCE_SEMESTERS;
      const attemptedAt = new Date().toISOString();
      const termMeta = { ...(attendanceMeta.terms || {}) };
      const termRows = { ...attendanceTerms };
      let successCount = 0;
      const errors = [];

      for (const semester of semesters) {
        const key = attendanceTermKey(year, semester);
        try {
          if (!year) throw new Error('Choose an academic year in the extension popup.');
          const rows = await requestAttendanceTerm(year, semester);
          const updatedAt = new Date().toISOString();
          termRows[key] = { rows, updatedAt, year, semester };
          termMeta[key] = { status: 'ok', updatedAt, attemptedAt, rowCount: rows.length, message: '' };
          successCount++;
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          const previous = termMeta[key] || {};
          termMeta[key] = {
            ...previous,
            status: 'error',
            attemptedAt,
            message,
            stale: Boolean(termRows[key]?.rows?.length ||
              (key === attendanceTermKey(attendanceConfig.academicYear, attendanceConfig.activeSemester) && attendanceData.length))
          };
          errors.push(`${semester}: ${message}`);
          console.error(`[KL] Attendance refresh failed for ${year} ${semester}:`, error);
        }
      }

      const activeKey = attendanceTermKey(year, attendanceConfig.activeSemester);
      const activeRows = termRows[activeKey]?.rows;
      const overall = {
        status: errors.length === 0 ? 'ok' : (successCount > 0 ? 'partial' : 'error'),
        attemptedAt,
        updatedAt: successCount > 0 ? new Date().toISOString() : (attendanceMeta.overall?.updatedAt || null),
        message: errors.join(' ')
      };
      const nextMeta = { ...attendanceMeta, overall, terms: termMeta };
      const storageValues = {
        [ATTENDANCE_TERMS_KEY]: termRows,
        [ATTENDANCE_META_KEY]: nextMeta
      };
      if (activeRows) storageValues[ATT_KEY] = activeRows;

      await saveAttendanceStorage(storageValues);
      attendanceTerms = termRows;
      attendanceMeta = nextMeta;
      if (activeRows) {
        attendanceData = activeRows;
        if (processedCells.size > 0) reapplyAll();
        else processTables();
      }
      renderSummaryBarContent();
      return {
        ok: successCount > 0,
        successCount,
        errorCount: errors.length,
        message: overall.message || `Attendance refreshed for ${successCount} semester(s).`
      };
    })().finally(() => {
      attendanceRefreshPromise = null;
    });
    return attendanceRefreshPromise;
  }

  // Small on-page toast for feedback
  function showToast(msg) {
    try {
      const t = document.createElement('div');
      t.textContent = msg;
      Object.assign(t.style, {
        position:'fixed', bottom:'20px', right:'20px', zIndex:'999999',
        background:'#1e293b', color:'#f8fafc', padding:'10px 16px',
        borderRadius:'8px', fontSize:'13px', fontFamily:'system-ui,sans-serif',
        boxShadow:'0 4px 16px rgba(0,0,0,0.3)', transition:'opacity 0.4s',
        opacity:'1'
      });
      document.body.appendChild(t);
      setTimeout(() => { t.style.opacity = '0'; setTimeout(() => t.remove(), 500); }, 3500);
    } catch {}
  }

  // ── 5. Lookup & calculation ────────────────────────────────────────────────
  const TYPE_TO_LTPS = { Lecture: 'L', Tutorial: 'T', Practical: 'P', Skilling: 'S' };

  function wordSet(str) {
    return new Set(str.toLowerCase().replace(/[^a-z0-9\s]/g,' ').split(/\s+/).filter(w => w.length > 2));
  }

  /**
   * Find single attendance row matching course name / code and LTPS component.
   */
  function findAttRow(courseName, typeName, originalCode = '') {
    if (!attendanceData || !attendanceData.length) return null;
    const cn = (courseName || '').trim().toLowerCase();
    const code = normalizeCourseCode(originalCode);
    const lt = TYPE_TO_LTPS[typeName] || null;

    // Strategy 1 — exact or code match with component
    for (const row of attendanceData) {
      if (lt && row.ltps !== lt) continue;
      if (code && row.coursecode && normalizeCourseCode(row.coursecode) === code) return row;
      if ((row.coursedesc || '').trim().toLowerCase() === cn) return row;
    }

    // Strategy 2 — substring match
    for (const row of attendanceData) {
      if (lt && row.ltps !== lt) continue;
      const sDesc = (row.coursedesc || '').toLowerCase();
      const sCode = (row.coursecode || '').toLowerCase();
      if (code && normalizeCourseCode(sCode) === code) return row;
      if (code && sCode.includes(code.toLowerCase())) return row;
      if (cn && (sDesc.includes(cn) || cn.includes(sDesc))) return row;
    }

    // Strategy 3 — word overlap >= 50%
    const cnWords = wordSet(cn);
    let bestOverlap = 0, bestRow = null;
    for (const row of attendanceData) {
      if (lt && row.ltps !== lt) continue;
      const descWords = wordSet(row.coursedesc || '');
      const codeWords = wordSet(row.coursecode || '');
      const combinedWords = new Set([...descWords, ...codeWords]);
      let common = 0;
      for (const w of cnWords) { if (combinedWords.has(w)) common++; }
      const overlap = common / Math.max(cnWords.size, combinedWords.size, 1);
      if (overlap > bestOverlap) { bestOverlap = overlap; bestRow = row; }
    }
    if (bestOverlap >= 0.5) return bestRow;

    // Fallback: If no match with component, try any component for this course
    if (lt) {
      return findAttRow(courseName, null, originalCode);
    }
    return null;
  }

  /**
   * Find ALL attendance rows for a subject to determine component breakdown and structure.
   */
  function findAllAttRowsForSubject(courseName, originalCode = '') {
    if (!attendanceData || !attendanceData.length) return [];
    const cn = (courseName || '').trim().toLowerCase();
    const code = normalizeCourseCode(originalCode);
    const cnWords = wordSet(cn);

    const matched = [];
    for (const row of attendanceData) {
      const sDesc = (row.coursedesc || '').trim().toLowerCase();
      const sCode = (row.coursecode || '').trim().toLowerCase();

      let isMatch = false;
      if (code && normalizeCourseCode(sCode) === code) isMatch = true;
      else if (sDesc === cn) isMatch = true;
      else if (code && sCode.includes(code.toLowerCase())) isMatch = true;
      else if (cn && (sDesc.includes(cn) || cn.includes(sDesc))) isMatch = true;
      else {
        const descWords = wordSet(sDesc);
        let common = 0;
        for (const w of cnWords) { if (descWords.has(w)) common++; }
        const overlap = common / Math.max(cnWords.size, descWords.size, 1);
        if (overlap >= 0.5) isMatch = true;
      }

      if (isMatch) matched.push(row);
    }
    return matched;
  }

  /**
   * Pure bunk calculations + What-if analysis.
   * Uses state.threshold dynamically.
   *
   * Math verification:
   * - safeBunks: floor(attended / (T / 100) - conducted)
   * - classesToRecover: ceil((T/100 * conducted - attended) / (1 - T/100))
   * - whatIfBunk1: attended / (conducted + 1) * 100
   * - whatIfAttend1: (attended + 1) / (conducted + 1) * 100
   * - status color:
   *   green = safe (pct >= T + 5),
   *   yellow = within 5% above threshold (T <= pct < T + 5),
   *   red = below threshold (pct < T).
   */
  function calcAttStats(attended, conducted, thresholdPct) {
    if (!conducted) {
      return {
        pct: 0,
        safeBunks: 0,
        classesToRecover: 0,
        colorClass: 'kl-att-no-data',
        whatIfBunk1: 0,
        whatIfAttend1: 0
      };
    }
    const T = Number(thresholdPct) || 75;
    const tRatio = T / 100;
    const pct = (attended / conducted) * 100;

    let safeBunks = 0;
    let classesToRecover = 0;

    if (pct >= T) {
      safeBunks = Math.max(0, Math.floor(attended / tRatio - conducted));
    } else if (T >= 100) {
      classesToRecover = null;
    } else {
      classesToRecover = Math.max(1, Math.ceil((tRatio * conducted - attended) / (1 - tRatio)));
    }

    const whatIfBunk1   = (attended / (conducted + 1)) * 100;
    const whatIfAttend1 = ((attended + 1) / (conducted + 1)) * 100;

    // Strict color rules:
    // green = safe (>= threshold + 5),
    // yellow = within 5% above threshold (threshold <= pct < threshold + 5),
    // red = below threshold (< threshold)
    let colorClass;
    if (pct < T) {
      colorClass = 'kl-att-red';
    } else if (pct < T + 5) {
      colorClass = 'kl-att-yellow';
    } else {
      colorClass = 'kl-att-green';
    }

    return {
      pct,
      safeBunks,
      classesToRecover,
      colorClass,
      whatIfBunk1,
      whatIfAttend1
    };
  }
  window.calcAttStats = calcAttStats;

  // ── 6. Styles ──────────────────────────────────────────────────────────────
  function injectStyles() {
    if (document.getElementById('kl-replacer-style')) return;
    const style = document.createElement('style');
    style.id = 'kl-replacer-style';
    style.textContent = `
      @keyframes kl-fade-in { from { opacity: 0; transform: translateY(-5px); } to { opacity: 1; transform: translateY(0); } }
      @keyframes kl-pulse-glow {
        0% { transform: scale(0.95); opacity: 0.8; box-shadow: 0 0 0 0 rgba(74, 222, 128, 0.7); }
        70% { transform: scale(1.15); opacity: 1; box-shadow: 0 0 0 6px rgba(74, 222, 128, 0); }
        100% { transform: scale(0.95); opacity: 0.8; box-shadow: 0 0 0 0 rgba(74, 222, 128, 0); }
      }
      
      .kl-cell-card {
        display:flex!important; flex-direction:column!important;
        gap:5px!important; padding:11px 9px!important;
        font-family:system-ui,-apple-system,sans-serif!important;
        font-size:11.5px!important; line-height:1.35!important;
        text-align:center!important; box-sizing:border-box!important;
        width:100%!important; min-width:0!important; max-width:100%!important;
        position:relative!important; overflow-wrap:anywhere!important;
        background:#ffffff!important; border-radius:10px!important;
        box-shadow:0 2px 8px rgba(0,0,0,0.04)!important;
        border:1px solid #e2e8f0!important;
        transition:all 0.25s cubic-bezier(0.4, 0, 0.2, 1)!important;
      }
      .kl-cell-card:hover {
        transform:translateY(-2px)!important;
        box-shadow:0 8px 20px rgba(0,0,0,0.08)!important;
        border-color:#cbd5e1!important;
        z-index:10!important;
      }
      .kl-subject-name { font-weight:800!important; color:#0f172a!important; font-size:12px!important; word-break:normal!important; overflow-wrap:break-word!important; line-height:1.3!important; }
      .kl-subject-code { font-size:10px!important; color:#64748b!important; font-weight:700!important; letter-spacing:0.04em!important; margin-top:-3px!important; }
      .kl-badges-container { display:flex!important; flex-wrap:wrap!important; gap:4px!important; justify-content:center!important; align-items:center!important; margin-top:2px!important; }
      .kl-badge { display:inline-flex!important; align-items:center!important; padding:2px 7px!important; border-radius:5px!important; font-size:9.5px!important; font-weight:800!important; line-height:1.2!important; white-space:nowrap!important; letter-spacing:0.03em!important; text-transform:uppercase!important; }
      .kl-badge-lecture   { background:#eef2ff!important; color:#4338ca!important; border:1px solid #c7d2fe!important; }
      .kl-badge-tutorial  { background:#fffbeb!important; color:#b45309!important; border:1px solid #fde68a!important; }
      .kl-badge-practical { background:#f0fdf4!important; color:#15803d!important; border:1px solid #bbf7d0!important; }
      .kl-badge-skilling  { background:#faf5ff!important; color:#7e22ce!important; border:1px solid #e9d5ff!important; }
      .kl-badge-room      { background:#fef2f2!important; color:#b91c1c!important; border:1px solid #fecaca!important; }
      .kl-badge-section   { background:#f8fafc!important; color:#475569!important; border:1px solid #e2e8f0!important; }
      .kl-badge-faculty   { background:#eff6ff!important; color:#1d4ed8!important; border:1px solid #bfdbfe!important; white-space:normal!important; max-width:100%!important; }
      
      /* LTPS badges & structure container */
      .kl-ltps-container { display:flex!important; align-items:center!important; justify-content:center!important; gap:5px!important; margin-top:2px!important; flex-wrap:wrap!important; }
      .kl-ltps-pills { display:inline-flex!important; gap:3px!important; align-items:center!important; }
      .kl-ltps-pill {
        display:inline-flex!important; align-items:center!important; justify-content:center!important;
        width:17px!important; height:17px!important; border-radius:4px!important;
        font-size:9px!important; font-weight:800!important; line-height:1!important;
        border:1px solid #e2e8f0!important; color:#94a3b8!important; background:#f8fafc!important;
        transition:all 0.15s ease!important;
      }
      .kl-ltps-pill.has-comp { color:#475569!important; border-color:#cbd5e1!important; background:#f1f5f9!important; }
      .kl-ltps-pill.active-L { background:#eef2ff!important; color:#4338ca!important; border-color:#818cf8!important; box-shadow:0 0 0 1px #818cf8!important; }
      .kl-ltps-pill.active-T { background:#fffbeb!important; color:#b45309!important; border-color:#fbbf24!important; box-shadow:0 0 0 1px #fbbf24!important; }
      .kl-ltps-pill.active-P { background:#f0fdf4!important; color:#15803d!important; border-color:#4ade80!important; box-shadow:0 0 0 1px #4ade80!important; }
      .kl-ltps-pill.active-S { background:#faf5ff!important; color:#7e22ce!important; border-color:#c084fc!important; box-shadow:0 0 0 1px #c084fc!important; }
      .kl-ltps-struct { font-size:9.5px!important; font-weight:700!important; color:#64748b!important; background:#f1f5f9!important; padding:1px 5px!important; border-radius:4px!important; border:1px solid #e2e8f0!important; letter-spacing:0.04em!important; }

      /* Attendance block */
      .kl-att-block { margin-top:6px!important; border-top:1px dashed #cbd5e1!important; padding-top:6px!important; display:flex!important; flex-direction:column!important; gap:4px!important; }
      .kl-att-count { font-size:10.5px!important; color:#475569!important; font-weight:700!important; }
      .kl-att-bar-wrap { background:#e2e8f0!important; border-radius:99px!important; height:6.5px!important; overflow:hidden!important; position:relative!important; box-shadow:inset 0 1px 2px rgba(0,0,0,0.1)!important; }
      .kl-att-bar-fill { height:100%!important; border-radius:99px!important; transition:width 0.6s ease!important; }
      .kl-att-bar-fill.kl-att-green  { background:linear-gradient(90deg, #22c55e, #16a34a)!important; }
      .kl-att-bar-fill.kl-att-yellow { background:linear-gradient(90deg, #eab308, #ca8a04)!important; }
      .kl-att-bar-fill.kl-att-red    { background:linear-gradient(90deg, #ef4444, #dc2626)!important; }
      .kl-att-bar-tick { position:absolute!important; top:0!important; bottom:0!important; width:2px!important; background:rgba(15,23,42,0.85)!important; border-radius:1px!important; z-index:2!important; box-shadow:0 0 2px rgba(255,255,255,0.8)!important; }

      /* Bunk & recovery alert badges */
      .kl-bunk-badge { display:inline-block!important; padding:3px 7px!important; border-radius:6px!important; font-size:10px!important; font-weight:800!important; margin-top:1px!important; letter-spacing:0.02em!important; }
      .kl-bunk-badge.kl-att-green  { background:#dcfce7!important; color:#15803d!important; border:1px solid #bbf7d0!important; box-shadow:0 1px 4px rgba(22,163,74,0.1)!important; }
      .kl-bunk-badge.kl-att-yellow { background:#fef9c3!important; color:#a16207!important; border:1px solid #fde68a!important; box-shadow:0 1px 4px rgba(202,138,4,0.1)!important; }
      .kl-bunk-badge.kl-att-red    { background:#fee2e2!important; color:#b91c1c!important; border:1px solid #fca5a5!important; box-shadow:0 1px 4px rgba(220,38,38,0.1)!important; }
      .kl-bunk-badge.kl-att-no-data{ background:#f1f5f9!important; color:#64748b!important; border:1px solid #e2e8f0!important; font-style:italic!important; }

      /* What-if section */
      .kl-whatif-row {
        display:flex!important; justify-content:center!important; align-items:center!important;
        gap:6px!important; flex-wrap:wrap!important; font-size:9.5px!important; color:#64748b!important;
        font-weight:600!important; margin-top:2px!important;
      }
      .kl-whatif-item { white-space:normal!important; }
      .kl-whatif-val { font-weight:800!important; color:#334155!important; }
      .kl-whatif-sep { color:#cbd5e1!important; font-size:9px!important; }

      /* Tooltip — positioned cleanly above, scoped to header info icon so it never obscures card content */
      .kl-tooltip {
        opacity:0!important; pointer-events:none!important;
        position:absolute!important; bottom:calc(100% + 10px)!important;
        left:50%!important; transform:translateX(-50%) translateY(5px)!important;
        background:rgba(15, 23, 42, 0.98)!important; color:#f8fafc!important;
        backdrop-filter:blur(6px)!important;
        font-size:10.5px!important; padding:8px 12px!important;
        border-radius:8px!important; white-space:nowrap!important;
        z-index:999999!important; box-shadow:0 10px 25px rgba(0,0,0,0.3)!important;
        transition:all 0.2s cubic-bezier(0.4, 0, 0.2, 1)!important;
        text-align:left!important; line-height:1.6!important; font-weight:500!important;
        border:1px solid rgba(255,255,255,0.12)!important;
      }
      .kl-tooltip::after {
        content:''!important; position:absolute!important; top:100%!important; left:50%!important;
        transform:translateX(-50%)!important; border:5px solid transparent!important;
        border-top-color:rgba(15, 23, 42, 0.98)!important;
      }
      .kl-subject-header-wrap {
        position: relative !important;
        display: inline-flex !important;
        align-items: center !important;
        justify-content: center !important;
        gap: 5px !important;
      }
      .kl-card-info-icon {
        font-size: 10px !important;
        cursor: help !important;
        opacity: 0.6 !important;
        transition: opacity 0.15s !important;
        display: inline-block !important;
        line-height: 1 !important;
      }
      .kl-card-info-icon:hover { opacity: 1 !important; }
      .kl-card-info-icon:hover .kl-tooltip,
      .kl-subject-header-wrap:hover .kl-tooltip {
        opacity:1!important; transform:translateX(-50%) translateY(0)!important;
      }

      /* ── LTPS BREAKDOWN SECTION INSIDE CLASS CARD ──────────────────────────── */
      .kl-ltps-section {
        margin-top: 7px !important;
        padding-top: 6px !important;
        border-top: 1px dashed #cbd5e1 !important;
        text-align: left !important;
        box-sizing: border-box !important;
        width: 100% !important;
      }
      .kl-ltps-section-header {
        display: flex !important;
        justify-content: space-between !important;
        align-items: center !important;
        margin-bottom: 4px !important;
        cursor: pointer !important;
        list-style: none !important;
        padding: 4px 6px !important;
        border: 1px solid #e2e8f0 !important;
        border-radius: 5px !important;
        background: #f8fafc !important;
      }
      .kl-ltps-section-header::-webkit-details-marker { display:none !important; }
      .kl-ltps-toggle-icon::before { content: "+"; font-size: 13px !important; font-weight: 800 !important; color: #64748b !important; }
      .kl-ltps-section[open] .kl-ltps-toggle-icon::before { content: "−"; }
      .kl-ltps-section:not([open]) .kl-ltps-section-header { margin-bottom: 0 !important; }
      .kl-ltps-section-title {
        font-size: 9px !important;
        font-weight: 800 !important;
        letter-spacing: 0.05em !important;
        color: #475569 !important;
        text-transform: uppercase !important;
      }
      .kl-ltps-struct-tag {
        font-size: 8.5px !important;
        font-weight: 700 !important;
        color: #2563eb !important;
        background: #eff6ff !important;
        padding: 1px 4px !important;
        border-radius: 3px !important;
        border: 1px solid #bfdbfe !important;
      }
      .kl-ltps-table {
        width: 100% !important;
        border-collapse: collapse !important;
        font-size: 9px !important;
        table-layout: fixed !important;
      }
      .kl-ltps-table th {
        font-weight: 700 !important;
        color: #64748b !important;
        text-transform: uppercase !important;
        font-size: 8px !important;
        letter-spacing: 0.03em !important;
        padding: 2px 2px 3px 2px !important;
        border-bottom: 1px solid #cbd5e1 !important;
        text-align: center !important;
      }
      .kl-ltps-table th.th-comp { width: 17% !important; text-align: left !important; }
      .kl-ltps-table th.th-att  { width: 28% !important; }
      .kl-ltps-table th.th-pct  { width: 26% !important; }
      .kl-ltps-table th.th-bunk { width: 29% !important; text-align: right !important; }

      .kl-ltps-row {
        transition: background 0.15s ease !important;
        border-bottom: 1px solid #f1f5f9 !important;
      }
      .kl-ltps-row:hover { background: #f8fafc !important; }
      .kl-ltps-row.kl-row-focused {
        background: #f0fdf4 !important;
        outline: 1.5px solid #22c55e !important;
      }
      .kl-ltps-row.kl-row-active-session {
        background: #f0fdf4 !important;
        font-weight: 700 !important;
      }
      .kl-ltps-row td {
        padding: 2.5px 2px !important;
        text-align: center !important;
        vertical-align: middle !important;
        font-size: 9px !important;
        line-height: 1.2 !important;
      }
      .kl-ltps-row td.td-comp { text-align: left !important; }
      .kl-ltps-row td.td-bunk { text-align: right !important; font-weight: 700 !important; }

      .kl-comp-tag {
        display: inline-flex !important;
        align-items: center !important;
        justify-content: center !important;
        width: 14px !important;
        height: 14px !important;
        border-radius: 3px !important;
        font-size: 8.5px !important;
        font-weight: 800 !important;
        border: 1px solid #cbd5e1 !important;
        background: #f8fafc !important;
        color: #475569 !important;
      }
      .kl-comp-tag.active {
        box-shadow: 0 0 0 1px #22c55e !important;
        border-color: #22c55e !important;
      }
      .kl-comp-tag.comp-L { background:#eef2ff!important; color:#4338ca!important; border-color:#c7d2fe!important; }
      .kl-comp-tag.comp-T { background:#fffbeb!important; color:#b45309!important; border-color:#fde68a!important; }
      .kl-comp-tag.comp-P { background:#f0fdf4!important; color:#15803d!important; border-color:#bbf7d0!important; }
      .kl-comp-tag.comp-S { background:#faf5ff!important; color:#7e22ce!important; border-color:#e9d5ff!important; }
      .kl-comp-tag.empty  { background:#f1f5f9!important; color:#94a3b8!important; border-color:#e2e8f0!important; }

      .kl-ltps-row-empty {
        color: #94a3b8 !important;
        opacity: 0.55 !important;
      }

      /* Mini progress bar inside LTPS row */
      .kl-ltps-mini-bar-wrap {
        height: 2.5px !important;
        background: #e2e8f0 !important;
        border-radius: 2px !important;
        margin-top: 1.5px !important;
        overflow: hidden !important;
      }
      .kl-ltps-mini-bar-fill {
        height: 100% !important;
        border-radius: 2px !important;
      }

      .kl-ltps-bunk-txt {
        font-size: 8.5px !important;
        letter-spacing: 0.02em !important;
      }
      .kl-ltps-bunk-txt.kl-att-green  { color: #15803d !important; }
      .kl-ltps-bunk-txt.kl-att-yellow { color: #a16207 !important; }
      .kl-ltps-bunk-txt.kl-att-red    { color: #b91c1c !important; }

      /* Combined row */
      .kl-ltps-combined-row {
        background: #f8fafc !important;
        border-top: 1.5px solid #cbd5e1 !important;
        font-weight: 700 !important;
      }
      .kl-ltps-combined-row td {
        padding: 3.5px 2px !important;
        color: #0f172a !important;
      }
      .kl-comb-flag {
        font-size: 8px !important;
        color: #b91c1c !important;
        background: #fee2e2 !important;
        padding: 1px 3px !important;
        border-radius: 3px !important;
        border: 1px solid #fca5a5 !important;
        display: inline-block !important;
        cursor: help !important;
      }
      .kl-comb-match {
        font-size: 8px !important;
        color: #15803d !important;
      }

      /* Clickable cursor for pills */
      .kl-ltps-pill { cursor: pointer !important; }
      .kl-ltps-pill:hover { transform: scale(1.15) !important; }

      /* ── CLEAN FREE PERIOD & DONE PILL ────────────────────────────────────── */
      .kl-free-cell-card {
        display: flex !important;
        align-items: center !important;
        justify-content: center !important;
        padding: 8px 6px !important;
        font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif !important;
        text-align: center !important;
        box-sizing: border-box !important;
        width: 100% !important;
        min-width: 0 !important;
        max-width: 100% !important;
        height: 100% !important;
        min-height: 80px !important;
        background: #f8fafc !important;
        border-radius: 8px !important;
        border: 1px dashed #cbd5e1 !important;
        user-select: none !important;
        transition: all 0.2s ease !important;
      }
      .kl-free-cell-card:hover {
        background: #f1f5f9 !important;
        border-color: #94a3b8 !important;
      }
      .kl-free-badge {
        font-size: 11px !important;
        font-weight: 700 !important;
        letter-spacing: 0.02em !important;
        color: #475569 !important;
        background: #e2e8f0 !important;
        padding: 4px 10px !important;
        border-radius: 6px !important;
        border: 1px solid #cbd5e1 !important;
        display: inline-flex !important;
        align-items: center !important;
        white-space: nowrap !important;
      }
      /* Today highlight */
      tr.kl-today-row { background:rgba(59, 130, 246, 0.04)!important; }
      tr.kl-today-row > td:first-child, tr.kl-today-row > th:first-child { font-weight:800!important; color:#2563eb!important; background:rgba(59, 130, 246, 0.1)!important; border-left:4px solid #2563eb!important; }
      td.kl-today-col { background:rgba(59, 130, 246, 0.03)!important; }

      /* ── REDESIGNED DARK SUMMARY DASHBOARD ─────────────────────────────────── */
      #kl-summary-bar {
        background: linear-gradient(135deg, #0b1120 0%, #0f172a 45%, #1e293b 100%) !important;
        color: #f8fafc !important;
        padding: 16px 20px !important;
        font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif !important;
        font-size: 12px !important;
        margin-bottom: 16px !important;
        border-radius: 14px !important;
        box-shadow: 0 10px 30px -5px rgba(0, 0, 0, 0.45), 0 0 0 1px rgba(255, 255, 255, 0.08) !important;
        border: 1px solid rgba(255, 255, 255, 0.1) !important;
        position: relative !important;
        overflow: hidden !important;
        box-sizing: border-box !important;
        width: 100% !important;
        display: block !important;
      }

      .kl-sb-dashboard {
        display: grid !important;
        grid-template-columns: minmax(0, 200px) minmax(0, 1fr) minmax(0, 380px) !important;
        gap: 18px !important;
        align-items: stretch !important;
        width: 100% !important;
        box-sizing: border-box !important;
      }
      .kl-sb-dashboard > *,
      .kl-sb-zone-schedule > *,
      .kl-sb-zone-stats > * {
        min-width: 0 !important;
      }

      /* Zone 1: NOW */
      .kl-sb-zone-now {
        background: rgba(15, 23, 42, 0.65) !important;
        border: 1px solid rgba(255, 255, 255, 0.08) !important;
        border-radius: 12px !important;
        padding: 14px 16px !important;
        display: flex !important;
        flex-direction: column !important;
        justify-content: center !important;
        box-shadow: inset 0 1px 1px rgba(255, 255, 255, 0.05) !important;
      }
      .kl-sb-zone-header {
        display: flex !important;
        align-items: center !important;
        gap: 6px !important;
        margin-bottom: 6px !important;
      }
      .kl-sb-zone-title {
        font-size: 10px !important;
        font-weight: 700 !important;
        letter-spacing: 0.06em !important;
        color: #94a3b8 !important;
        text-transform: uppercase !important;
      }
      .kl-sb-clock {
        font-size: 21px !important;
        font-weight: 800 !important;
        color: #ffffff !important;
        letter-spacing: -0.02em !important;
        line-height: 1.15 !important;
        font-variant-numeric: tabular-nums !important;
      }
      .kl-sb-date {
        font-size: 11px !important;
        color: #cbd5e1 !important;
        font-weight: 600 !important;
        margin-top: 5px !important;
      }

      /* Zone 2: SCHEDULE (Mini Cards) */
      .kl-sb-zone-schedule {
        display: grid !important;
        grid-template-columns: repeat(2, minmax(0, 1fr)) !important;
        gap: 16px !important;
        align-items: stretch !important;
      }

      .kl-sb-mini-card {
        background: rgba(15, 23, 42, 0.6) !important;
        border-radius: 12px !important;
        padding: 12px 15px !important;
        display: flex !important;
        flex-direction: column !important;
        justify-content: space-between !important;
        position: relative !important;
        overflow: hidden !important;
        transition: transform 0.2s ease, border-color 0.2s ease !important;
        border: 1px solid rgba(255, 255, 255, 0.08) !important;
        box-shadow: 0 4px 12px rgba(0, 0, 0, 0.2) !important;
      }
      .kl-sb-mini-card:hover {
        transform: translateY(-1px) !important;
      }

      /* Ongoing card (Green accent + soft glow) */
      .kl-sb-card-ongoing {
        border-color: rgba(74, 222, 128, 0.35) !important;
        box-shadow: 0 4px 16px rgba(74, 222, 128, 0.08), inset 0 0 12px rgba(74, 222, 128, 0.04) !important;
      }

      /* Next card (Blue accent) */
      .kl-sb-card-next {
        border-color: rgba(56, 189, 248, 0.35) !important;
        box-shadow: 0 4px 16px rgba(56, 189, 248, 0.08), inset 0 0 12px rgba(56, 189, 248, 0.04) !important;
      }

      /* Free card (Amber accent) */
      .kl-sb-card-free {
        border-color: rgba(245, 158, 11, 0.4) !important;
        box-shadow: 0 4px 16px rgba(245, 158, 11, 0.08), inset 0 0 12px rgba(245, 158, 11, 0.04) !important;
      }

      .kl-sb-card-top {
        display: flex !important;
        align-items: center !important;
        justify-content: space-between !important;
        gap: 6px !important;
        margin-bottom: 5px !important;
        flex-wrap: wrap !important;
      }
      .kl-sb-card-badges {
        display: inline-flex !important;
        align-items: center !important;
        gap: 5px !important;
      }

      .kl-sb-card-tag {
        font-size: 9.5px !important;
        font-weight: 800 !important;
        letter-spacing: 0.05em !important;
        text-transform: uppercase !important;
        padding: 2px 6px !important;
        border-radius: 5px !important;
        display: inline-flex !important;
        align-items: center !important;
        gap: 4px !important;
        line-height: 1.2 !important;
      }
      .kl-tag-ongoing { background: rgba(74, 222, 128, 0.15) !important; color: #4ade80 !important; border: 1px solid rgba(74, 222, 128, 0.3) !important; }
      .kl-tag-next    { background: rgba(56, 189, 248, 0.15) !important; color: #38bdf8 !important; border: 1px solid rgba(56, 189, 248, 0.3) !important; }
      .kl-tag-free    { background: rgba(245, 158, 11, 0.15) !important; color: #fbbf24 !important; border: 1px solid rgba(245, 158, 11, 0.3) !important; }
      .kl-tag-break   { background: rgba(245, 158, 11, 0.18) !important; color: #fbbf24 !important; border: 1px solid rgba(245, 158, 11, 0.35) !important; }
      .kl-tag-starts  { background: rgba(129, 140, 248, 0.15) !important; color: #818cf8 !important; border: 1px solid rgba(129, 140, 248, 0.3) !important; }
      .kl-tag-done    { background: rgba(34, 197, 94, 0.15) !important; color: #4ade80 !important; border: 1px solid rgba(34, 197, 94, 0.3) !important; }
      .kl-tag-off     { background: rgba(148, 163, 184, 0.15) !important; color: #94a3b8 !important; border: 1px solid rgba(148, 163, 184, 0.3) !important; }
      .kl-tag-empty   { background: rgba(148, 163, 184, 0.1) !important; color: #64748b !important; border: 1px solid rgba(148, 163, 184, 0.2) !important; }

      .kl-sb-badge-code {
        font-size: 9.5px !important;
        font-weight: 700 !important;
        color: #94a3b8 !important;
        background: rgba(255, 255, 255, 0.08) !important;
        padding: 2px 5px !important;
        border-radius: 4px !important;
        border: 1px solid rgba(255, 255, 255, 0.08) !important;
        letter-spacing: 0.03em !important;
      }
      .kl-sb-badge-room {
        font-size: 9.5px !important;
        font-weight: 700 !important;
        color: #fca5a5 !important;
        background: rgba(239, 68, 68, 0.12) !important;
        padding: 2px 5px !important;
        border-radius: 4px !important;
        border: 1px solid rgba(239, 68, 68, 0.25) !important;
      }

      /* Subject name in card: FULL name up to 2 lines, never truncated with ... */
      .kl-sb-card-subject {
        font-size: 12px !important;
        font-weight: 700 !important;
        color: #f8fafc !important;
        line-height: 1.35 !important;
        margin: 2px 0 5px 0 !important;
        display: block !important;
        overflow: visible !important;
        text-overflow: clip !important;
        word-break: normal !important;
        overflow-wrap: break-word !important;
        min-width: 0 !important;
        min-height: 0 !important;
        overflow-wrap: anywhere !important;
      }

      .kl-sb-card-meta {
        display: flex !important;
        align-items: center !important;
        justify-content: space-between !important;
        flex-wrap: wrap !important;
        gap: 4px 8px !important;
        font-size: 10.5px !important;
        color: #94a3b8 !important;
        margin-top: auto !important;
      }
      .kl-sb-timerange {
        font-weight: 600 !important;
        color: #cbd5e1 !important;
      }
      .kl-sb-countdown {
        font-weight: 800 !important;
      }
      .kl-cd-green { color: #4ade80 !important; }
      .kl-cd-blue  { color: #38bdf8 !important; }
      .kl-cd-amber { color: #fbbf24 !important; }
      .kl-cd-cyan  { color: #22d3ee !important; }
      .kl-cd-yellow{ color: #facc15 !important; }

      .kl-sb-card-prog-wrap {
        height: 3px !important;
        background: rgba(255, 255, 255, 0.1) !important;
        border-radius: 2px !important;
        margin-top: 5px !important;
        overflow: hidden !important;
      }
      .kl-sb-card-prog-fill {
        height: 100% !important;
        border-radius: 2px !important;
        background: linear-gradient(90deg, #22c55e, #4ade80) !important;
        transition: width 1s linear !important;
      }

      /* Glowing dot */
      .kl-sb-live-dot {
        display:inline-block; width:7px; height:7px; border-radius:50%;
        background:#4ade80; box-shadow:0 0 8px #4ade80;
        animation:kl-pulse-glow 1.8s infinite;
        vertical-align:middle; flex-shrink:0;
      }

      /* Zone 3: STATS (Tidy stat tiles) */
      .kl-sb-zone-stats {
        background: rgba(15, 23, 42, 0.65) !important;
        border: 1px solid rgba(255, 255, 255, 0.08) !important;
        border-radius: 12px !important;
        padding: 10px 12px !important;
        display: grid !important;
        grid-template-columns: 1fr 1fr !important;
        grid-template-rows: auto auto !important;
        gap: 8px !important;
        box-shadow: inset 0 1px 1px rgba(255, 255, 255, 0.05) !important;
      }

      .kl-sb-stat-tile {
        background: rgba(30, 41, 59, 0.5) !important;
        border: 1px solid rgba(255, 255, 255, 0.06) !important;
        border-radius: 8px !important;
        padding: 6px 9px !important;
        display: flex !important;
        flex-direction: column !important;
        justify-content: space-between !important;
      }
      .kl-tile-span2 {
        grid-column: 1 / -1 !important;
      }
      .kl-sb-tile-label {
        font-size: 9px !important;
        font-weight: 700 !important;
        letter-spacing: 0.05em !important;
        color: #94a3b8 !important;
        text-transform: uppercase !important;
        margin-bottom: 2px !important;
      }
      .kl-sb-tile-val {
        font-size: 13px !important;
        font-weight: 800 !important;
        line-height: 1.2 !important;
      }
      .kl-tile-bunk-val {
        font-size: 11px !important;
        font-weight: 700 !important;
        color: #4ade80 !important;
        word-break: normal !important;
        overflow-wrap: break-word !important;
        line-height: 1.25 !important;
      }
      .kl-val-green { color: #4ade80 !important; text-shadow: 0 0 8px rgba(74, 222, 128, 0.25) !important; }
      .kl-val-red   { color: #f87171 !important; text-shadow: 0 0 8px rgba(248, 113, 113, 0.25) !important; }
      .kl-val-yellow{ color: #facc15 !important; }

      .kl-sb-threshold-wrap {
        display: flex !important;
        align-items: center !important;
        gap: 5px !important;
      }
      .kl-threshold-symbol {
        color: #94a3b8 !important;
        font-size: 10px !important;
        font-weight: 700 !important;
      }

      /* Summary bar controls & buttons */
      #kl-threshold-input {
        width:42px!important; padding:2px 5px!important; border-radius:5px!important;
        border:1px solid #475569!important; background:rgba(15,23,42,0.6)!important;
        color:#f8fafc!important; font-size:11.5px!important; font-weight:800!important;
        text-align:center!important; outline:none!important; transition:border-color 0.2s!important;
      }
      #kl-threshold-input:focus { border-color:#3b82f6!important; box-shadow:0 0 0 2px rgba(59,130,246,0.3)!important; }
      #kl-refresh-btn {
        background:rgba(255,255,255,0.08)!important; border:1px solid rgba(255,255,255,0.15)!important;
        color:#94a3b8!important; border-radius:5px!important; padding:2px 6px!important;
        cursor:pointer!important; font-size:12px!important; line-height:1!important;
        transition:all 0.2s!important; display:inline-flex!important; align-items:center!important; justify-content:center!important;
      }
      #kl-refresh-btn:hover { background:rgba(255,255,255,0.16)!important; color:#ffffff!important; transform:rotate(90deg); }

      /* ── RESPONSIVE DASHBOARD LAYOUT ───────────────────────────────────────── */
      @media (max-width: 1150px) and (min-width: 768px) {
        .kl-sb-dashboard {
          grid-template-columns: 1fr 1.6fr !important;
          grid-template-rows: auto auto !important;
          gap: 14px !important;
        }
        .kl-sb-zone-now {
          grid-column: 1 !important;
          grid-row: 1 !important;
        }
        .kl-sb-zone-stats {
          grid-column: 2 !important;
          grid-row: 1 !important;
        }
        .kl-sb-zone-schedule {
          grid-column: 1 / -1 !important;
          grid-row: 2 !important;
        }
      }

      @media (max-width: 767px) {
        .kl-sb-dashboard {
          grid-template-columns: 1fr !important;
          gap: 12px !important;
        }
        .kl-sb-zone-schedule {
          grid-template-columns: 1fr !important;
          gap: 12px !important;
        }
        .kl-sb-zone-stats {
          grid-template-columns: 1fr 1fr !important;
        }
      }

      @media (min-width: 768px) and (max-height: 850px) {
        #kl-summary-bar { padding:6px 8px!important; margin-bottom:6px!important; }
        .kl-sb-dashboard { grid-template-columns:minmax(0, 125px) minmax(0, 1fr) minmax(0, 260px)!important; gap:8px!important; }
        .kl-sb-zone-now { padding:6px 8px!important; }
        .kl-sb-zone-schedule { gap:6px!important; }
        .kl-sb-mini-card { padding:6px 7px!important; }
        .kl-sb-zone-stats { padding:5px 6px!important; gap:4px!important; }
        .kl-sb-stat-tile { padding:3px 5px!important; }
        .kl-sb-clock { font-size:17px!important; }

        .kl-cell-card { gap:2px!important; padding:5px 4px!important; font-size:10px!important; }
        .kl-subject-name { font-size:10.5px!important; line-height:1.15!important; }
        .kl-subject-code { font-size:9px!important; margin-top:-2px!important; }
        .kl-badges-container { gap:2px!important; margin-top:0!important; }
        .kl-badge { padding:1px 3px!important; font-size:8.5px!important; }
        .kl-ltps-container { gap:2px!important; margin-top:0!important; }
        .kl-ltps-pill { width:14px!important; height:14px!important; font-size:8px!important; }
        .kl-ltps-struct { font-size:8.5px!important; }
        .kl-att-block { margin-top:2px!important; padding-top:2px!important; gap:2px!important; }
        .kl-att-count { font-size:9px!important; }
        .kl-att-bar-wrap { height:4px!important; }
        .kl-bunk-badge { padding:1px 4px!important; font-size:8.5px!important; }
        .kl-whatif-row { display:none!important; }
        .kl-ltps-section { margin-top:2px!important; padding-top:2px!important; }
        .kl-ltps-section-header { padding:2px 3px!important; }
        .kl-free-cell-card { min-height:45px!important; padding:4px 3px!important; }
        .kl-free-badge { padding:3px 7px!important; font-size:9.5px!important; }
      }
    `;
    (document.head || document.documentElement).appendChild(style);
  }

  // ── 7. Match & Parse ──────────────────────────────────────────────────────
  function matchCodeDetails(cellText) {
    if (!cellText) return null;
    const upper = cellText.trim().toUpperCase();
    for (const code of allCodes) {
      if (upper.startsWith(code)) {
        const next = upper[code.length];
        if (next === undefined || /[\s-]/.test(next)) {
          return { codeKey: code, matchedLength: code.length };
        }
      }
    }

    for (const base of Object.keys(baseLookup).sort((a, b) => b.length - a.length)) {
      const prefix = upper.startsWith('PCC') ? `PCC${base}` : base;
      if (!upper.startsWith(prefix)) continue;
      const next = upper[prefix.length];
      if (next === undefined || /[\s-]/.test(next)) {
        return { codeKey: baseLookup[base], matchedLength: prefix.length };
      }
    }
    return null;
  }

  function matchCode(cellText) {
    return matchCodeDetails(cellText)?.codeKey || null;
  }

  const LTPS = { L: 'Lecture', T: 'Tutorial', P: 'Practical', S: 'Skilling' };

  function parseCellData(originalCode, name, suffix) {
    const typeMatch  = String(suffix || '').match(/-\s*([LTPS])(?=[\s-]|$)/i);
    const typeLetter = typeMatch ? typeMatch[1].toUpperCase() : null;
    const typeName   = typeLetter ? (LTPS[typeLetter] || null) : null;
    const secMatch   = String(suffix || '').match(/(?:Section|Sec|S)[-\s]*(\d+)/i);
    const section    = secMatch ? `S-${secMatch[1]}` : null;
    const roomMatch  = String(suffix || '').match(/Room(?:\s*No)?[\s:\-]*([A-Za-z0-9_-]+)/i);
    const room       = roomMatch ? roomMatch[1] : null;
    return { originalCode, name, typeName, typeLetter, section, room };
  }

  function getCourseCellData(rawText) {
    const match = matchCodeDetails(rawText);
    if (match) {
      const entry = lookup[match.codeKey];
      const originalCode = rawText.trim().slice(0, match.matchedLength);
      return {
        codeKey: match.codeKey,
        originalCode,
        name: entry.name,
        suffix: rawText.trim().slice(match.matchedLength)
      };
    }

    const unknownCode = rawText.match(/^\s*(.+?)(?=\s*-\s*[LTPS](?=[\s-]|$)|\s+-\s+(?:S(?:ection)?\s*[-:]?\s*\d+|Room(?:\s*No)?\b))/i);
    if (!unknownCode) return null;

    const originalCode = unknownCode[1].trim().replace(/-\s*$/, '');
    if (!originalCode) return null;
    return {
      codeKey: null,
      originalCode,
      name: 'Unknown subject',
      suffix: rawText.trim().slice(rawText.trim().indexOf(originalCode) + originalCode.length)
    };
  }

  // Helper to escape HTML attributes
  function escapeHtml(str) {
    return String(str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  // Truncate long subject names for summary bar with ellipsis
  function formatShortName(str, maxLen = 22) {
    if (!str) return '';
    return str.length > maxLen ? str.slice(0, maxLen).trim() + '…' : str;
  }

  // ── 8. Render HTML for Class Card ─────────────────────────────────────────
  function renderHTML(data, displayMode) {
    const { originalCode, name, typeName, typeLetter, section, room } = data;
    const T = state.threshold;
    const facultyName = getFacultyName(originalCode, typeLetter, name, section);

    // Find primary matching attendance row for this specific cell type
    const attRow = findAttRow(name, typeName, originalCode);

    // Find ALL attendance rows for this subject (for LTPS structure & multi-component breakdown)
    const allSubjectRows = findAllAttRowsForSubject(name, originalCode);

    // Identify which LTPS components the subject actually has
    const componentsSet = new Set();
    if (typeLetter) componentsSet.add(typeLetter);
    for (const r of allSubjectRows) {
      if (r.ltps) componentsSet.add(r.ltps);
    }

    // Check for structure string e.g. "3-0-2-1" or "3-1-0-4"
    let structureStr = '';
    for (const r of allSubjectRows) {
      if (r.structure) { structureStr = r.structure; break; }
    }
    if (!structureStr && originalCode) {
      const match = originalCode.match(/\b(\d+-\d+-\d+-\d+)\b/);
      if (match) structureStr = match[1];
    }

    // Current session component letter
    const currentCardLtps = typeLetter || (typeName ? TYPE_TO_LTPS[typeName] : null);
    const allLtpsLetters = ['L', 'T', 'P', 'S'];

    // Top badges pills [L] [T] [P] [S]
    let ltpsPillsHtml = '<div class="kl-ltps-pills">';
    for (const l of allLtpsLetters) {
      const hasComp = componentsSet.has(l);
      const isActive = (currentCardLtps === l);
      let cls = 'kl-ltps-pill';
      if (isActive) cls += ` active-${l}`;
      else if (hasComp) cls += ' has-comp';
      ltpsPillsHtml += `<span class="${cls}" data-comp="${l}" title="${LTPS[l] || l}${isActive ? ' (Current session - Click to view breakdown)' : ' (Click to view breakdown)'}">${l}</span>`;
    }
    ltpsPillsHtml += '</div>';

    let ltpsContainerHtml = `<div class="kl-ltps-container">${ltpsPillsHtml}${structureStr ? `<span class="kl-ltps-struct">${escapeHtml(structureStr)}</span>` : ''}</div>`;

    // ── Build LTPS BREAKDOWN Section ─────────────────────────────────────────
    const compLetters = ['L', 'T', 'P', 'S'];
    let compRowsHtml = '';
    let totalConducted = 0;
    let totalAttended = 0;
    let totalAbsent = 0;
    let hasAnyCompData = false;

    for (const comp of compLetters) {
      const compRow = allSubjectRows.find(r => r.ltps === comp);
      if (compRow && compRow.conducted > 0) {
        hasAnyCompData = true;
        totalConducted += compRow.conducted;
        totalAttended  += compRow.attended;
        const absVal = compRow.absent !== undefined ? compRow.absent : Math.max(0, compRow.conducted - compRow.attended);
        totalAbsent    += absVal;

        const compStats = calcAttStats(compRow.attended, compRow.conducted, T);
        const compPctStr = compStats.pct.toFixed(1);
        const compBarWidth = Math.min(100, Math.max(0, compStats.pct)).toFixed(1);

        let compBunkTxt = '';
        if (compStats.pct >= T) {
          compBunkTxt = compStats.safeBunks > 0 ? `Skip ${compStats.safeBunks}` : `0 skips`;
        } else if (compStats.classesToRecover === null) {
          compBunkTxt = '100% unreachable';
        } else {
          compBunkTxt = `+${compStats.classesToRecover} need`;
        }

        const isActiveComp = (currentCardLtps === comp);
        const rowClass = `kl-ltps-row${isActiveComp ? ' kl-row-active-session' : ''}`;

        compRowsHtml += `
          <tr class="${rowClass}" data-comp="${comp}" title="${LTPS[comp] || comp}: Attended ${compRow.attended}/${compRow.conducted}, Absent ${absVal}">
            <td class="td-comp">
              <span class="kl-comp-tag comp-${comp}${isActiveComp ? ' active' : ''}">${comp}</span>
            </td>
            <td>${compRow.attended} / ${compRow.conducted}</td>
            <td>
              <div>${compPctStr}%</div>
              <div class="kl-ltps-mini-bar-wrap">
                <div class="kl-ltps-mini-bar-fill ${compStats.colorClass}" style="width:${compBarWidth}%"></div>
              </div>
            </td>
            <td class="td-bunk">
              <span class="kl-ltps-bunk-txt ${compStats.colorClass}">${compBunkTxt}</span>
            </td>
          </tr>
        `;
      } else {
        // Component not present
        compRowsHtml += `
          <tr class="kl-ltps-row kl-ltps-row-empty" data-comp="${comp}" title="${LTPS[comp] || comp}: Not in curriculum">
            <td class="td-comp"><span class="kl-comp-tag empty">${comp}</span></td>
            <td>-</td>
            <td>-</td>
            <td class="td-bunk">-</td>
          </tr>
        `;
      }
    }

    // Combined row
    let combinedRowHtml = '';
    if (hasAnyCompData && totalConducted > 0) {
      const combStats = calcAttStats(totalAttended, totalConducted, T);
      const combPctStr = combStats.pct.toFixed(1);
      const combBarWidth = Math.min(100, Math.max(0, combStats.pct)).toFixed(1);

      let combBunkTxt = '';
      if (combStats.pct >= T) {
        combBunkTxt = combStats.safeBunks > 0 ? `Skip ${combStats.safeBunks}` : `0 skips`;
      } else if (combStats.classesToRecover === null) {
        combBunkTxt = '100% unreachable';
      } else {
        combBunkTxt = `+${combStats.classesToRecover} need`;
      }

      // Check if combined matches main card attendance row
      const mainAtt = attRow ? attRow.attended : 0;
      const mainCon = attRow ? attRow.conducted : 0;
      const isMatch = (allSubjectRows.length <= 1) || (totalAttended === mainAtt && totalConducted === mainCon);

      const statusBadge = isMatch
        ? `<span class="kl-comb-match" title="Matches main card attendance (${mainAtt}/${mainCon})">✓ Total</span>`
        : `<span class="kl-comb-flag" title="Combined (${totalAttended}/${totalConducted}) differs from session (${mainAtt}/${mainCon})">⚠️ Total</span>`;

      combinedRowHtml = `
        <tr class="kl-ltps-row kl-ltps-combined-row">
          <td class="td-comp">${statusBadge}</td>
          <td>${totalAttended} / ${totalConducted}</td>
          <td>
            <div>${combPctStr}%</div>
            <div class="kl-ltps-mini-bar-wrap">
              <div class="kl-ltps-mini-bar-fill ${combStats.colorClass}" style="width:${combBarWidth}%"></div>
            </div>
          </td>
          <td class="td-bunk">
            <span class="kl-ltps-bunk-txt ${combStats.colorClass}">${combBunkTxt}</span>
          </td>
        </tr>
      `;
    }

    const ltpsBreakdownSectionHtml = `
      <details class="kl-ltps-section">
        <summary class="kl-ltps-section-header" title="Show or hide LTPS attendance details">
          <span class="kl-ltps-section-title">LTPS BREAKDOWN</span>
          ${structureStr ? `<span class="kl-ltps-struct-tag">L-T-P-S: ${escapeHtml(structureStr)}</span>` : ''}
          <span class="kl-ltps-toggle-icon" aria-hidden="true"></span>
        </summary>
        <table class="kl-ltps-table">
          <thead>
            <tr>
              <th class="th-comp">Type</th>
              <th class="th-att">Att / Con</th>
              <th class="th-pct">Att %</th>
              <th class="th-bunk">Skips</th>
            </tr>
          </thead>
          <tbody>
            ${compRowsHtml}
          </tbody>
          ${combinedRowHtml ? `<tfoot>${combinedRowHtml}</tfoot>` : ''}
        </table>
      </details>
    `;

    let attBlock = '', tooltip = '';

    if (attRow && attRow.conducted > 0) {
      const {
        pct,
        safeBunks,
        classesToRecover,
        colorClass,
        whatIfBunk1,
        whatIfAttend1
      } = calcAttStats(attRow.attended, attRow.conducted, T);

      const pctStr   = pct.toFixed(1);
      const barWidth = Math.min(Math.max(pct, 0), 100).toFixed(1);
      const tickPos  = Math.min(Math.max(T, 0), 100).toFixed(1);

      // Alert / bunk badge text
      let bunkText = '';
      if (pct >= T) {
        if (safeBunks > 0) {
          bunkText = `✅ You can skip ${safeBunks} class${safeBunks !== 1 ? 'es' : ''}`;
        } else {
          bunkText = `⚠️ On the edge (0 skips left)`;
        }
      } else if (classesToRecover === null) {
        bunkText = '🔴 100% cannot be reached with a finite number of classes';
      } else {
        bunkText = `🔴 Attend next ${classesToRecover} class${classesToRecover !== 1 ? 'es' : ''} to reach ${T}%`;
      }

      // What-if lines
      const whatIfHtml = `
        <div class="kl-whatif-row">
          <span class="kl-whatif-item">If you bunk 1: <span class="kl-whatif-val">${whatIfBunk1.toFixed(1)}%</span></span>
          <span class="kl-whatif-sep">·</span>
          <span class="kl-whatif-item">If you attend 1: <span class="kl-whatif-val">${whatIfAttend1.toFixed(1)}%</span></span>
        </div>
      `;

      attBlock = `
        <div class="kl-att-block">
          <div class="kl-att-count">Attended ${attRow.attended} / ${attRow.conducted} (${pctStr}%)</div>
          <div class="kl-att-bar-wrap">
            <div class="kl-att-bar-fill ${colorClass}" style="width:${barWidth}%"></div>
            <div class="kl-att-bar-tick" style="left:${tickPos}%" title="Target: ${T}%"></div>
          </div>
          <div class="kl-bunk-badge ${colorClass}">${bunkText}</div>
          ${whatIfHtml}
          ${ltpsBreakdownSectionHtml}
        </div>
      `;

      tooltip = `
        <div class="kl-tooltip">
          <strong>${escapeHtml(name)}</strong><br>
          Faculty: ${facultyName ? escapeHtml(facultyName) : 'Not available'}<br>
          Session: ${typeName || 'Standard'}${attRow.ltps ? ` [${attRow.ltps}]` : ''}<br>
          Conducted: ${attRow.conducted} · Attended: ${attRow.attended} · Absent: ${attRow.absent}<br>
          Formula: ${attRow.attended}/${attRow.conducted} × 100 = ${pctStr}%<br>
          Target: ${T}% (${pct >= T ? `Safe by +${(pct - T).toFixed(1)}%` : `Behind by -${(T - pct).toFixed(1)}%`})
        </div>
      `;
    } else {
      const hint = attendanceData.length === 0
        ? 'Use Refresh attendance to sync from the ERP'
        : `No attendance record for "${escapeHtml(name)}"`;
      attBlock = `
        <div class="kl-att-block">
          <div class="kl-bunk-badge kl-att-no-data">No attendance data</div>
          ${ltpsBreakdownSectionHtml}
        </div>
      `;
      tooltip = `<div class="kl-tooltip"><strong>${escapeHtml(name)}</strong><br>Faculty: ${facultyName ? escapeHtml(facultyName) : 'Not available'}<br>${hint}</div>`;
    }

    const displayName = name || 'Unknown subject';
    const displayCode = originalCode || 'Unknown code';
    const displayType = typeName || 'Unknown type';
    const displayRoom = room ? `📍 Room ${room}` : 'Room not listed';
    const displaySection = section || 'Section not listed';
    const typeClass = typeName ? `kl-badge-${typeName.toLowerCase()}` : '';
    const badgesHtml = `
      <span class="kl-badge ${typeClass}">${escapeHtml(displayType)}</span>
      <span class="kl-badge kl-badge-room">${escapeHtml(displayRoom)}</span>
      <span class="kl-badge kl-badge-section">${escapeHtml(displaySection)}</span>
      ${facultyName ? `<span class="kl-badge kl-badge-faculty" title="${escapeHtml(facultyName)}">👨‍🏫 ${escapeHtml(facultyName)}</span>` : ''}
    `;
    const codeHtml = `<div class="kl-subject-code">${escapeHtml(displayCode)}</div>`;
    const cardAttributes = [
      `data-course-subject="${escapeHtml(displayName)}"`,
      `data-course-type="${escapeHtml(typeLetter || '')}"`,
      `data-course-room="${escapeHtml(room || '')}"`,
      `data-course-section="${escapeHtml(section || '')}"`,
      `data-course-faculty="${escapeHtml(facultyName || '')}"`
    ].join(' ');
    const headerHtml = `
      <div class="kl-subject-header-wrap">
        <div class="kl-subject-name">${escapeHtml(displayName)}</div>
        <span class="kl-card-info-icon" title="View details">ⓘ${tooltip}</span>
      </div>
    `;
    const identityHtml = displayMode === 'code+name'
      ? `${codeHtml}${headerHtml}`
      : `${headerHtml}${codeHtml}`;

    return `
      <div class="kl-cell-card" ${cardAttributes}>
        ${identityHtml}
        <div class="kl-badges-container">${badgesHtml}</div>
        ${ltpsContainerHtml}
        ${attBlock}
      </div>
    `;
  }

  // ── 9. Free & Lunch Card Renderers ────────────────────────────────────────
  function renderFreeCardHtml() {
    return `
      <div class="kl-free-cell-card">
        <span class="kl-free-badge">Free</span>
      </div>
    `;
  }

  // ── 10. Cell tracking ─────────────────────────────────────────────────────
  const processedCells = new Map();
  function processCell(td, periodNumber) {
    if (!td) return null;
    // Don't process cells inside our own cards, tables, or summary bar
    if (td.closest('.kl-cell-card, .kl-ltps-table, #kl-summary-bar')) return false;
    // Don't process row header cell (Day column)
    if (td.parentElement && td === td.parentElement.querySelector('td:first-child, th:first-child')) return false;

    const existing = processedCells.get(td);
    if (existing && td.querySelector('.kl-cell-card, .kl-free-cell-card')) {
      return { record: existing, changed: false };
    }
    if (existing) {
      td.colSpan = existing.originalColSpan;
      td.style.display = existing.originalDisplay;
      delete td.dataset.klMergedInto;
      delete td.dataset.klMergedSpan;
      processedCells.delete(td);
    }

    const slotIndex = KLU_PERIOD_CONFIG.slots.findIndex(item => item.period === periodNumber);
    const slot = KLU_PERIOD_CONFIG.slots[slotIndex];
    if (slot) {
      const span = Number(td.colSpan) || 1;
      const slotEnd = KLU_PERIOD_CONFIG.slots[slotIndex + span - 1] || slot;
      td.dataset.klSlotStartMin = String(clockToMinutes(slot.start));
      td.dataset.klSlotEndMin = String(clockToMinutes(slotEnd.end));
    }

    const rawText = (td.textContent || '').replace(/\u00a0/g, ' ').trim();
    const lower = rawText.toLowerCase();
    const courseData = getCourseCellData(rawText);
    const isBreak = /^(?:lunch|recess|break|break\s*\/\s*free\s*period)$/i.test(rawText);
    const isFree = rawText === '' || rawText === '-' || lower === 'free' || isBreak;
    const record = {
      originalHTML: td.innerHTML,
      originalText: rawText,
      originalColSpan: Number(td.colSpan) || 1,
      originalDisplay: td.style.display,
      isFree,
      isBreak
    };

    if (isFree) {
      processedCells.set(td, record);
      td.innerHTML = renderFreeCardHtml();
      return { record, changed: true };
    }
    if (!courseData) return null;

    const parsedData = parseCellData(courseData.originalCode, courseData.name, courseData.suffix);
    Object.assign(record, { parsedData });
    processedCells.set(td, record);
    td.innerHTML = renderHTML(parsedData, state.mode);
    return { record, changed: true };
  }

  // ── 11. Today highlight ───────────────────────────────────────────────────
  const DAY_NAMES = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
  function highlightToday() {
    if (!isTimetablePage()) return;
    try {
      const now = getCurrentTime();
      const todayDayIdx = now.getDay();
      document.querySelectorAll('table:not(.kl-ltps-table) tr').forEach(tr => {
        if (tr.closest('.kl-ltps-table, #kl-summary-bar')) return;
        const fc = tr.querySelector('td:first-child, th:first-child');
        if (!fc) return;
        const dayIdx = getDayIndexFromText(fc.textContent);
        if (dayIdx === todayDayIdx) tr.classList.add('kl-today-row');
        else tr.classList.remove('kl-today-row');
      });
    } catch {}
  }

  // ── 12. Back-to-back merge ────────────────────────────────────────────────
  function mergeBackToBack() {
    if (!isTimetablePage()) return;
    try {
      document.querySelectorAll('table:not(.kl-ltps-table) tbody > tr, table:not(.kl-ltps-table) tr:not(:first-child)').forEach(tr => {
        if (tr.closest('.kl-ltps-table, #kl-summary-bar')) return;
        const cells = [...tr.children].filter(el => el.tagName === 'TD' && !el.dataset.klMergedInto);
        let i = 0;
        while (i < cells.length - 1) {
          const cur = cells[i], nxt = cells[i + 1];
          const cc = cur?.querySelector('.kl-cell-card');
          const nc = nxt?.querySelector('.kl-cell-card');
          if (!cc || !nc) { i++; continue; }

          const same = ['subject', 'type', 'room', 'section'].every(key =>
            (cc.dataset[`course${key[0].toUpperCase()}${key.slice(1)}`] || '').trim().toLowerCase() ===
            (nc.dataset[`course${key[0].toUpperCase()}${key.slice(1)}`] || '').trim().toLowerCase()
          );
          const adjacentInTime = Number(cur.dataset.klSlotEndMin) === Number(nxt.dataset.klSlotStartMin);
          if (same && adjacentInTime) {
            cur.colSpan = (Number(cur.colSpan) || 1) + (Number(nxt.colSpan) || 1);
            cur.dataset.klSlotEndMin = nxt.dataset.klSlotEndMin;
            cur.dataset.klMergedSpan = 'true';
            nxt.style.display = 'none';
            nxt.dataset.klMergedInto = 'true';
            cells.splice(i + 1, 1);
          } else { i++; }
        }
      });
    } catch {}
  }

  function equalizeCardHeights() {
    if (!isTimetablePage()) return;
    document.querySelectorAll('table:not(.kl-ltps-table) tr').forEach(row => {
      const cards = [...row.querySelectorAll('td:not([data-kl-merged-into]) .kl-cell-card')];
      if (cards.length < 2) return;

      cards.forEach(card => { card.style.height = ''; });
      const height = Math.ceil(Math.max(...cards.map(card => card.getBoundingClientRect().height)));
      cards.forEach(card => { card.style.height = `${height}px`; });
    });
  }

  let cardHeightSyncFrame = null;
  function scheduleCardHeightSync() {
    if (cardHeightSyncFrame !== null) cancelAnimationFrame(cardHeightSyncFrame);
    cardHeightSyncFrame = requestAnimationFrame(() => {
      cardHeightSyncFrame = null;
      equalizeCardHeights();
    });
  }

  document.addEventListener('toggle', event => {
    if (event.target.matches?.('.kl-ltps-section')) scheduleCardHeightSync();
  }, true);
  window.addEventListener('resize', scheduleCardHeightSync);

  // ── 12. Timetable Schedule Extraction & Live Status ───────────────────────

  // Authoritative KLU class slots used to interpret timetable columns.
  const DEFAULT_SLOTS = KLU_PERIOD_CONFIG.slots.map(slot => ({
    ...slot,
    startStr: slot.start,
    endStr: slot.end,
    startMin: clockToMinutes(slot.start),
    endMin: clockToMinutes(slot.end)
  }));
  const DEFAULT_SLOTS_BY_PERIOD = new Map(DEFAULT_SLOTS.map(slot => [slot.period, slot]));

  function findHeaderRow(table) {
    if (!table) return null;
    const thead = table.querySelector('thead');
    if (thead) {
      const tr = thead.querySelector('tr');
      if (tr) return { headerRow: tr, cellTag: 'th, td' };
    }
    const tr = table.querySelector('tr');
    if (tr) return { headerRow: tr, cellTag: 'th, td' };
    return null;
  }

  /**
   * Maps ERP period labels to configured slots, falling back to column order.
   */
  function extractTableSlots(table) {
    const headerInfo = findHeaderRow(table);
    if (!headerInfo) return DEFAULT_SLOTS;

    const { headerRow, cellTag } = headerInfo;
    const cells = [...headerRow.querySelectorAll(cellTag)];
    if (cells.length <= 1) return DEFAULT_SLOTS;

    const labels = cells.slice(1).map(cell => {
      const match = (cell.textContent || '').trim().match(/^(?:period\s*)?(\d{1,2})(?:\s+|$)/i);
      return match ? Number(match[1]) : null;
    });
    const usePeriodLabels = labels.every((period, index) =>
      period && period <= KLU_PERIOD_CONFIG.slots.length && labels.indexOf(period) === index
    );

    // ERP group-specific headers may not use the 1-11 slot numbering.
    return labels.map((period, index) => {
      const fallback = usePeriodLabels
        ? DEFAULT_SLOTS_BY_PERIOD.get(period)
        : DEFAULT_SLOTS[index];
      return fallback || DEFAULT_SLOTS[index];
    }).filter(Boolean);
  }

  /**
   * Hides period columns that have no class on any day.
   */
  function hideEmptyPeriodColumns(table) {
    if (!table) return;
    const headerInfo = findHeaderRow(table);
    if (!headerInfo) return;
    const { headerRow, cellTag } = headerInfo;
    const headerCells = [...headerRow.querySelectorAll(cellTag)];
    if (headerCells.length <= 1) return;
    const slots = extractTableSlots(table);

    for (const cell of [ ...headerCells, ...table.querySelectorAll('tr:not(:first-child) > td, tr:not(:first-child) > th') ]) {
      if (cell.dataset.klHiddenPeriod === 'true') {
        cell.style.display = cell.dataset.klOriginalDisplay || '';
        delete cell.dataset.klHiddenPeriod;
        delete cell.dataset.klOriginalDisplay;
      }
    }

    // Normalize header day cell if it was corrupted (e.g. Oday -> Day / Hour)
    if (headerCells[0]) {
      const t = headerCells[0].textContent.trim();
      if (/^o+day/i.test(t)) {
        headerCells[0].textContent = t.replace(/^o+day/i, 'Day');
      }
    }

    const rows = [...table.querySelectorAll('tr')].filter(r => r !== headerRow && !r.closest('.kl-ltps-table, #kl-summary-bar'));
    const numCols = headerCells.length - 1;
    const colHasClass = new Array(numCols).fill(false);

    for (const row of rows) {
      const fc = row.querySelector('td:first-child, th:first-child');
      if (!fc) continue;
      const cells = [...row.children].filter(el => (el.tagName === 'TD' || el.tagName === 'TH') && !el.dataset.klMergedInto);
      const dataCells = (cells[0] === fc) ? cells.slice(1) : cells;

      let cIdx = 0;
      for (const cell of dataCells) {
        const span = Number(cell.colSpan) || 1;
        const raw = (cell.textContent || '').replace(/\u00a0/g, ' ').trim();
        const isBreakText = /^(?:lunch|recess|break|break\s*\/\s*free\s*period)$/i.test(raw);
        const isBreak = !!processedCells.get(cell)?.isBreak || isBreakText;
        const isFree = raw === '-' || raw === '' || raw.toLowerCase() === 'free' || !!cell.querySelector('.kl-free-cell-card');
        const isScheduled = isBreak || (!isFree && (getCourseCellData(raw) || cell.querySelector('.kl-cell-card')));

        if (isScheduled) {
          for (let s = 0; s < span; s++) {
            if (cIdx + s < numCols) colHasClass[cIdx + s] = true;
          }
        }
        cIdx += span;
      }
    }

    // Hide any period column that has no class on ANY day.
    for (let c = 0; c < numCols; c++) {
      if (!colHasClass[c]) {
        if (headerCells[c + 1]) {
          headerCells[c + 1].dataset.klOriginalDisplay = headerCells[c + 1].style.display;
          headerCells[c + 1].style.display = 'none';
          headerCells[c + 1].dataset.klHiddenPeriod = 'true';
        }
        for (const row of rows) {
          const fc = row.querySelector('td:first-child, th:first-child');
          const cells = [...row.children].filter(el => (el.tagName === 'TD' || el.tagName === 'TH') && !el.dataset.klMergedInto);
          const dataCells = (cells[0] === fc) ? cells.slice(1) : cells;
          let currentSlot = 0;
          for (const cell of dataCells) {
            const span = Number(cell.colSpan) || 1;
            if (currentSlot === c && span === 1) {
              cell.dataset.klOriginalDisplay = cell.style.display;
              cell.style.display = 'none';
              cell.dataset.klHiddenPeriod = 'true';
            }
            currentSlot += span;
          }
        }
      }
    }
  }

  function getDayIndexFromText(text) {
    if (!text) return -1;
    const clean = text.trim().toLowerCase();
    for (let i = 0; i < DAY_NAMES.length; i++) {
      const full = DAY_NAMES[i].toLowerCase();
      const short = full.slice(0, 3);
      if (clean === full || clean === short || clean.startsWith(short)) {
        return i;
      }
    }
    if (clean === 'oday' || clean === 'onday') return 1; // Monday alias
    return -1;
  }

  function resolveLunchPhase(dayIndex, classes) {
    const available = KLU_PERIOD_CONFIG.lunchPhases.filter(phase => {
      const startMin = clockToMinutes(phase.start);
      const endMin = clockToMinutes(phase.end);
      return classes.every(item => item.endMin <= startMin || item.startMin >= endMin);
    });
    const selection = lunchPhaseSelections[dayIndex] || 'auto';
    const selected = selection === 'auto'
      ? (available.length === 1 ? available[0] : null)
      : available.find(phase => phase.id === selection);
    if (!selected) return null;

    return {
      type: 'lunch',
      dayIndex,
      name: `${selected.label} lunch`,
      startMin: clockToMinutes(selected.start),
      endMin: clockToMinutes(selected.end),
      startStr: selected.start,
      endStr: selected.end,
      isBreak: false,
      isClass: false
    };
  }

  /**
   * Extracts classes by timetable column order and overlays configured breaks and lunch.
   */
  function extractWeeklySchedule() {
    const scheduleByDay = { 0:[], 1:[], 2:[], 3:[], 4:[], 5:[], 6:[] };
    const tables = document.querySelectorAll('table:not(.kl-ltps-table)');

    for (const table of tables) {
      if (table.closest('.kl-cell-card, #kl-summary-bar')) continue;
      if (!table.querySelector('.kl-cell-card') && processedCells.size === 0) continue;
      const slots = extractTableSlots(table);
      const rows = [...table.querySelectorAll('tr')].filter(r => !r.closest('.kl-ltps-table, #kl-summary-bar'));

      for (const row of rows) {
        const fc = row.querySelector('td:first-child, th:first-child');
        if (!fc) continue;
        const dayIndex = getDayIndexFromText(fc.textContent);
        if (dayIndex === -1) continue;

        const cells = [...row.children].filter(el => el.tagName === 'TD' && !el.dataset.klMergedInto);
        const dataCells = (cells[0] === fc) ? cells.slice(1) : cells;

        let currentSlotIdx = 0;
        for (const cell of dataCells) {
          const colSpan = Number(cell.colSpan) || 1;
          const endSlotIdx = currentSlotIdx + colSpan - 1;

          const slotStart = slots[currentSlotIdx] || DEFAULT_SLOTS[Math.min(currentSlotIdx, DEFAULT_SLOTS.length - 1)];
          const slotEnd   = slots[endSlotIdx]     || DEFAULT_SLOTS[Math.min(endSlotIdx, DEFAULT_SLOTS.length - 1)];

          const card = cell.querySelector('.kl-cell-card');
          const cellRecord = processedCells.get(cell);
          if (card || cellRecord?.parsedData) {
            const parsed = cellRecord?.parsedData || {};
            const name = parsed.name || card?.querySelector('.kl-subject-name')?.textContent?.trim() || '';
            const origCode = parsed.originalCode || card?.querySelector('.kl-subject-code')?.textContent?.trim() || '';
            const roomMatch = (card?.querySelector('.kl-badge-room')?.textContent || '').match(/Room\s*([A-Za-z0-9_-]+)/i);
            const room = parsed.room || (roomMatch ? roomMatch[1] : null);

            if (name) {
              const code = getCourseCode(name, origCode);
              scheduleByDay[dayIndex].push({
                type: 'class',
                period: slotStart.period,
                endPeriod: slotEnd.period,
                dayIndex,
                name,
                code,
                room,
                section: parsed.section || null,
                typeLetter: parsed.typeLetter || null,
                typeName: parsed.typeName || null,
                startMin: slotStart.startMin,
                endMin:   slotEnd.endMin,
                startStr: slotStart.startStr,
                endStr:   slotEnd.endStr,
                isBreak: false,
                isClass: true
              });
            }
          }
          currentSlotIdx += colSpan;
        }
      }
    }

    // Merge adjacent periods only when all visible class identity fields match.
    for (let d = 0; d < 7; d++) {
      scheduleByDay[d].sort((a, b) => a.startMin - b.startMin);
      const merged = [];
      for (const c of scheduleByDay[d]) {
        if (merged.length > 0) {
          const prev = merged[merged.length - 1];
          if (prev.type === 'class' && c.type === 'class' &&
              prev.name === c.name &&
              prev.typeLetter === c.typeLetter &&
              prev.room === c.room &&
              prev.section === c.section &&
              prev.endMin === c.startMin) {
            prev.endMin = c.endMin;
            prev.endStr = c.endStr;
            prev.endPeriod = c.endPeriod;
            continue;
          }
        }
        merged.push({ ...c });
      }
      const lunch = resolveLunchPhase(d, merged.filter(item => item.type === 'class'));
      const breaks = KLU_PERIOD_CONFIG.breaks
        .map(item => ({
          type: 'break',
          dayIndex: d,
          name: 'Break',
          startMin: clockToMinutes(item.start),
          endMin: clockToMinutes(item.end),
          startStr: item.start,
          endStr: item.end,
          isBreak: true,
          isClass: false
        }))
        .filter(item => !lunch || item.endMin <= lunch.startMin || item.startMin >= lunch.endMin);
      scheduleByDay[d] = [...merged, ...breaks, ...(lunch ? [lunch] : [])]
        .sort((a, b) => a.startMin - b.startMin);
    }
    return scheduleByDay;
  }

  function formatMinutesAmPm(min) {
    let h = Math.floor(min / 60);
    const m = min % 60;
    const ampm = h >= 12 ? 'PM' : 'AM';
    let h12 = h % 12 || 12;
    return `${h12}:${String(m).padStart(2, '0')} ${ampm}`;
  }

  function getScheduleStatus(todayEntries, todayClasses, nowTotalSec) {
    const currentEntry = todayEntries.find(item =>
      item.startMin * 60 <= nowTotalSec && nowTotalSec < item.endMin * 60
    );
    if (currentEntry) return { kind: currentEntry.type, entry: currentEntry };

    const firstClass = todayClasses[0];
    if (!firstClass || nowTotalSec < firstClass.startMin * 60) {
      return { kind: 'free-before', next: firstClass || null };
    }

    const endOfDay = clockToMinutes(KLU_PERIOD_CONFIG.slots[KLU_PERIOD_CONFIG.slots.length - 1].end) * 60;
    if (nowTotalSec >= endOfDay) {
      return { kind: 'done', previous: todayClasses[todayClasses.length - 1] };
    }

    let previous = null;
    let next = null;
    for (const item of todayClasses) {
      if (item.endMin * 60 <= nowTotalSec) previous = item;
      if (item.startMin * 60 > nowTotalSec && !next) next = item;
    }
    return { kind: 'free', previous, next };
  }

  function findNextClassAcrossWeek(weeklySchedule, todayIndex, nowTotalSec) {
    // 1. Check later today (only real classes, skip break and free entries)
    const todayClasses = (weeklySchedule[todayIndex] || []).filter(c => c.isClass && c.type !== 'break');
    const laterToday = todayClasses.find(c => c.startMin * 60 > nowTotalSec);
    if (laterToday) {
      const diffSec = (laterToday.startMin * 60) - nowTotalSec;
      return { classInfo: laterToday, dayLabel: `Today at ${formatMinutesAmPm(laterToday.startMin)}`, diffSec };
    }

    // 2. Check subsequent days (1 through 6)
    for (let offset = 1; offset <= 6; offset++) {
      const d = (todayIndex + offset) % 7;
      const dayClasses = (weeklySchedule[d] || []).filter(c => c.isClass && c.type !== 'break');
      if (dayClasses.length > 0) {
        const first = dayClasses[0];
        const diffSec = (offset * 24 * 3600) + (first.startMin * 60) - nowTotalSec;
        const dayLabel = (offset === 1) ? `Tomorrow ${formatMinutesAmPm(first.startMin)}` : `${DAY_NAMES[d]} ${formatMinutesAmPm(first.startMin)}`;
        return { classInfo: first, dayLabel, diffSec };
      }
    }
    return null;
  }

  function getCourseCode(name, code = '') {
    if (code && String(code).trim()) return String(code).trim();
    if (!name) return '';
    const upper = name.trim().toUpperCase();
    for (const [c, info] of Object.entries(lookup)) {
      if (info.name && info.name.trim().toUpperCase() === upper) {
        return info.originalCode || c;
      }
    }
    return '';
  }

  function getCurrentTime() {
    return new Date();
  }

  function formatDuration(sec) {
    if (sec <= 0) return '0s';
    const totalSec = Math.ceil(sec);
    const h = Math.floor(totalSec / 3600);
    const rem = totalSec % 3600;
    const m = Math.floor(rem / 60);
    const s = rem % 60;
    if (h > 0) return `${h}h ${m}m ${s}s`;
    if (m > 0) return `${m}m ${s}s`;
    return `${s}s`;
  }

  function formatDurationMin(min) {
    if (min <= 0) return '0m';
    const h = Math.floor(min / 60);
    const m = min % 60;
    if (h > 0 && m > 0) return `${h}h ${m}m`;
    if (h > 0) return `${h}h`;
    return `${m}m`;
  }

  // ── 13. Summary Bar Builder & Live Updates ─────────────────────────────────
  let liveTimerInterval = null;
  let lastEvaluatedDay = -1;

  function buildSummaryBar() {
    if (!isTimetablePage()) {
      deactivateTimetableEnhancements();
      return;
    }
    const bars = [...document.querySelectorAll('#kl-summary-bar')];
    let bar = bars.shift() || null;
    for (const duplicate of bars) duplicate.remove();
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'kl-summary-bar';
    }
    const firstTable = document.querySelector('table:not(.kl-ltps-table)');
    const parent = firstTable?.parentElement || document.body;
    if (parent && bar.parentElement !== parent) parent.insertBefore(bar, firstTable || parent.firstChild);

    renderSummaryBarContent();
    startLiveTimer();
  }

  function renderSummaryBarContent() {
    if (!isTimetablePage()) {
      deactivateTimetableEnhancements();
      return;
    }
    const bar = document.getElementById('kl-summary-bar');
    if (!bar) return;

    const T = state.threshold;
    const now = getCurrentTime();
    const todayIndex = now.getDay();

    if (todayIndex !== lastEvaluatedDay) {
      lastEvaluatedDay = todayIndex;
      highlightToday();
      processTables();
    }

    // 1. Overall stats
    let totalAtt = 0, totalCon = 0, danger = 0, bestSafe = -1, bestRow = null;
    if (attendanceData && attendanceData.length > 0) {
      for (const row of attendanceData) {
        totalAtt += row.attended; totalCon += row.conducted;
        const { pct, safeBunks } = calcAttStats(row.attended, row.conducted, T);
        if (pct < T) danger++;
        if (safeBunks > bestSafe) { bestSafe = safeBunks; bestRow = row; }
      }
    }
    const ovPct  = totalCon > 0 ? (totalAtt / totalCon * 100).toFixed(1) : '--';
    const ovFloat = parseFloat(ovPct);
    let pctCls = 'kl-val-red';
    if (!isNaN(ovFloat)) {
      if (ovFloat >= T + 5) pctCls = 'kl-val-green';
      else if (ovFloat >= T) pctCls = 'kl-val-yellow';
    }

    const bestLbl = bestRow
      ? `${bestRow.coursedesc} (${bestSafe} bunks)`
      : 'None';
    const bestTitle = bestRow ? bestRow.coursedesc : '';

    // 2. Schedule & Live Status
    const weeklySchedule = extractWeeklySchedule();
    const todayEntries = weeklySchedule[todayIndex] || [];
    const todayClasses = todayEntries.filter(c => c.isClass && c.type !== 'break');
    const nowTotalSec = now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds();

    // Local date and clock display.
    const daysShort = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const monthsShort = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const dateFormatted = `${daysShort[now.getDay()]}, ${now.getDate()} ${monthsShort[now.getMonth()]}`;
    let h12 = now.getHours() % 12 || 12;
    const mStr = String(now.getMinutes()).padStart(2, '0');
    const ampmStr = now.getHours() >= 12 ? 'PM' : 'AM';
    const timeFormatted = `${h12}:${mStr} ${ampmStr}`;

    let ongoingCardHtml = '';
    let nextCardHtml = '';

    const nextUpcoming = findNextClassAcrossWeek(weeklySchedule, todayIndex, nowTotalSec);
    const scheduleStatus = getScheduleStatus(todayEntries, todayClasses, nowTotalSec);

    function buildNextCard(info) {
      if (!info) {
        return `
          <div class="kl-sb-mini-card">
            <div class="kl-sb-card-top">
              <span class="kl-sb-card-tag kl-tag-empty">NEXT</span>
            </div>
            <div class="kl-sb-card-subject" style="color:#64748b">No more classes today</div>
            <div class="kl-sb-card-meta">
              <span class="kl-sb-timerange" style="color:#475569">-</span>
            </div>
          </div>
        `;
      }
      const code = getCourseCode(info.classInfo.name, info.classInfo.code);
      return `
        <div class="kl-sb-mini-card kl-sb-card-next">
          <div class="kl-sb-card-top">
            <div class="kl-sb-card-badges">
              <span class="kl-sb-card-tag kl-tag-next">NEXT</span>
              ${code ? `<span class="kl-sb-badge-code">${escapeHtml(code)}</span>` : ''}
              ${info.classInfo.room ? `<span class="kl-sb-badge-room">📍 ${escapeHtml(info.classInfo.room)}</span>` : ''}
            </div>
          </div>
          <div class="kl-sb-card-subject" title="${escapeHtml(info.classInfo.name)}">${escapeHtml(info.classInfo.name)}</div>
          <div class="kl-sb-card-meta">
            <span class="kl-sb-timerange">Starts at ${info.dayLabel}</span>
            <span class="kl-sb-countdown kl-cd-blue">in ${formatDuration(info.diffSec)}</span>
          </div>
        </div>
      `;
    }

    if (todayIndex === 0 || todayClasses.length === 0) {
      // Weekend or holiday
      ongoingCardHtml = `
        <div class="kl-sb-mini-card kl-sb-card-free">
          <div class="kl-sb-card-top">
            <span class="kl-sb-card-tag kl-tag-off">DAY OFF</span>
          </div>
          <div class="kl-sb-card-subject">No classes today</div>
          <div class="kl-sb-card-meta">
            <span class="kl-sb-timerange">Weekend / Holiday</span>
            <span class="kl-sb-countdown kl-cd-yellow">No sessions</span>
          </div>
        </div>
      `;
      nextCardHtml = buildNextCard(nextUpcoming);
    } else if (scheduleStatus.kind === 'free-before') {
      // Before first class
      const first = todayClasses[0];
      const diffSec = (first.startMin * 60) - nowTotalSec;
      const firstCode = getCourseCode(first.name, first.code);

      ongoingCardHtml = `
        <div class="kl-sb-mini-card kl-sb-card-free">
          <div class="kl-sb-card-top">
            <span class="kl-sb-card-tag kl-tag-free">FREE NOW</span>
          </div>
          <div class="kl-sb-card-subject">Free until ${first.startStr}</div>
          <div class="kl-sb-card-meta">
            <span class="kl-sb-timerange">Now - ${first.startStr}</span>
            <span class="kl-sb-countdown kl-cd-cyan">Starts in ${formatDuration(diffSec)}</span>
          </div>
        </div>
      `;

      nextCardHtml = `
        <div class="kl-sb-mini-card kl-sb-card-next">
          <div class="kl-sb-card-top">
            <div class="kl-sb-card-badges">
              <span class="kl-sb-card-tag kl-tag-starts">FIRST CLASS</span>
              ${firstCode ? `<span class="kl-sb-badge-code">${escapeHtml(firstCode)}</span>` : ''}
              ${first.room ? `<span class="kl-sb-badge-room">📍 ${escapeHtml(first.room)}</span>` : ''}
            </div>
          </div>
          <div class="kl-sb-card-subject" title="${escapeHtml(first.name)}">${escapeHtml(first.name)}</div>
          <div class="kl-sb-card-meta">
            <span class="kl-sb-timerange">Starts at ${first.startStr}</span>
            <span class="kl-sb-countdown kl-cd-blue">in ${formatDuration(diffSec)}</span>
          </div>
        </div>
      `;
    } else if (scheduleStatus.kind === 'done') {
      // After the configured final slot
      const last = todayClasses[todayClasses.length - 1];
      ongoingCardHtml = `
        <div class="kl-sb-mini-card kl-sb-card-ongoing">
          <div class="kl-sb-card-top">
            <span class="kl-sb-card-tag kl-tag-done">COMPLETED</span>
          </div>
          <div class="kl-sb-card-subject">Done for today</div>
          <div class="kl-sb-card-meta">
            <span class="kl-sb-timerange">Last class ended ${last.endStr}</span>
            <span class="kl-sb-countdown kl-cd-green">All sessions done</span>
          </div>
        </div>
      `;
      nextCardHtml = buildNextCard(nextUpcoming);
    } else {
      const ongoing = scheduleStatus.entry;

      if (ongoing && (ongoing.type === 'break' || ongoing.type === 'lunch')) {
        const isLunch = ongoing.type === 'lunch';
        const startSec = ongoing.startMin * 60;
        const endSec = ongoing.endMin * 60;
        const secLeft = Math.ceil(endSec - nowTotalSec);
        const durationSec = Math.max(1, endSec - startSec);
        const elapsedSec = Math.floor(nowTotalSec - startSec);
        const progressPct = Math.min(100, Math.max(0, (elapsedSec / durationSec) * 100));

        ongoingCardHtml = `
          <div class="kl-sb-mini-card kl-sb-card-free">
            <div class="kl-sb-card-top">
              <span class="kl-sb-card-tag kl-tag-break"><span class="kl-sb-live-dot"></span>${isLunch ? 'LUNCH NOW' : 'BREAK NOW'}</span>
            </div>
            <div class="kl-sb-card-subject">${isLunch ? escapeHtml(ongoing.name) : 'Break now'}</div>
            <div class="kl-sb-card-meta">
              <span class="kl-sb-timerange">${ongoing.startStr} - ${ongoing.endStr}</span>
              <span class="kl-sb-countdown kl-cd-amber">${formatDuration(secLeft)} left in ${isLunch ? 'lunch' : 'break'}</span>
            </div>
            <div class="kl-sb-card-prog-wrap">
              <div class="kl-sb-card-prog-fill" style="width:${progressPct.toFixed(1)}%;background:linear-gradient(90deg, #f59e0b, #fbbf24)!important"></div>
            </div>
          </div>
        `;

        // "Next class" must skip empty "-" cells and break entries, and return the next real class:
        const next = todayClasses.find(c => c.startMin * 60 >= ongoing.endMin * 60);
        if (next) {
          const diffSec = (next.startMin * 60) - nowTotalSec;
          const nextCode = getCourseCode(next.name, next.code);
          nextCardHtml = `
            <div class="kl-sb-mini-card kl-sb-card-next">
              <div class="kl-sb-card-top">
                <div class="kl-sb-card-badges">
                  <span class="kl-sb-card-tag kl-tag-next">NEXT</span>
                  ${nextCode ? `<span class="kl-sb-badge-code">${escapeHtml(nextCode)}</span>` : ''}
                  ${next.room ? `<span class="kl-sb-badge-room">📍 ${escapeHtml(next.room)}</span>` : ''}
                </div>
              </div>
              <div class="kl-sb-card-subject" title="${escapeHtml(next.name)}">${escapeHtml(next.name)}</div>
              <div class="kl-sb-card-meta">
                <span class="kl-sb-timerange">Starts at ${next.startStr}</span>
                <span class="kl-sb-countdown kl-cd-blue">in ${formatDuration(diffSec)}</span>
              </div>
            </div>
          `;
        } else {
          nextCardHtml = buildNextCard(nextUpcoming);
        }
      } else if (ongoing && ongoing.type === 'class') {
        const startSec = ongoing.startMin * 60;
        const endSec = ongoing.endMin * 60;
        const secLeft = Math.ceil(endSec - nowTotalSec);
        const durationSec = endSec - startSec;
        const elapsedSec = Math.floor(nowTotalSec - startSec);
        const progressPct = Math.min(100, Math.max(0, (elapsedSec / durationSec) * 100));
        const ongoingCode = getCourseCode(ongoing.name, ongoing.code);

        ongoingCardHtml = `
          <div class="kl-sb-mini-card kl-sb-card-ongoing">
            <div class="kl-sb-card-top">
              <div class="kl-sb-card-badges">
                <span class="kl-sb-card-tag kl-tag-ongoing"><span class="kl-sb-live-dot"></span>ONGOING</span>
                ${ongoingCode ? `<span class="kl-sb-badge-code">${escapeHtml(ongoingCode)}</span>` : ''}
                ${ongoing.room ? `<span class="kl-sb-badge-room">📍 ${escapeHtml(ongoing.room)}</span>` : ''}
              </div>
            </div>
            <div class="kl-sb-card-subject" title="${escapeHtml(ongoing.name)}">${escapeHtml(ongoing.name)}</div>
            <div class="kl-sb-card-meta">
              <span class="kl-sb-timerange">${ongoing.startStr} - ${ongoing.endStr}</span>
              <span class="kl-sb-countdown kl-cd-green">${formatDuration(secLeft)} left</span>
            </div>
            <div class="kl-sb-card-prog-wrap">
              <div class="kl-sb-card-prog-fill" style="width:${progressPct.toFixed(1)}%"></div>
            </div>
          </div>
        `;

        const next = todayClasses.find(c => c.startMin * 60 >= ongoing.endMin * 60);
        if (next) {
          const diffSec = (next.startMin * 60) - nowTotalSec;
          const nextCode = getCourseCode(next.name, next.code);
          const gapMin = next.startMin - ongoing.endMin;
          const gapText = gapMin > 0 ? ` (Free · ${formatDurationMin(gapMin)} break)` : '';

          nextCardHtml = `
            <div class="kl-sb-mini-card kl-sb-card-next">
              <div class="kl-sb-card-top">
                <div class="kl-sb-card-badges">
                  <span class="kl-sb-card-tag kl-tag-next">NEXT</span>
                  ${nextCode ? `<span class="kl-sb-badge-code">${escapeHtml(nextCode)}</span>` : ''}
                  ${next.room ? `<span class="kl-sb-badge-room">📍 ${escapeHtml(next.room)}</span>` : ''}
                </div>
              </div>
              <div class="kl-sb-card-subject" title="${escapeHtml(next.name)}">${escapeHtml(next.name)}</div>
              <div class="kl-sb-card-meta">
                <span class="kl-sb-timerange">Starts at ${next.startStr}${gapText}</span>
                <span class="kl-sb-countdown kl-cd-blue">in ${formatDuration(diffSec)}</span>
              </div>
            </div>
          `;
        } else {
          nextCardHtml = buildNextCard(nextUpcoming);
        }
      } else {
        const prev = scheduleStatus.previous;
        const next = scheduleStatus.next;
        const dayStart = KLU_PERIOD_CONFIG.slots[0].start;
        const dayEnd = KLU_PERIOD_CONFIG.slots[KLU_PERIOD_CONFIG.slots.length - 1].end;
        const freeStart = prev ? prev.endStr : dayStart;
        const freeEnd = next ? next.startStr : dayEnd;

        const gapStartSec = (prev ? prev.endMin : clockToMinutes(dayStart)) * 60;
        const gapEndSec = (next ? next.startMin : clockToMinutes(dayEnd)) * 60;
        const gapTotalSec = Math.max(1, gapEndSec - gapStartSec);
        const gapElapsedSec = Math.floor(nowTotalSec - gapStartSec);
        const secLeft = Math.ceil(gapEndSec - nowTotalSec);
        const gapDurationMin = Math.round(gapTotalSec / 60);
        const gapProgPct = Math.min(100, Math.max(0, (gapElapsedSec / gapTotalSec) * 100));

        ongoingCardHtml = `
          <div class="kl-sb-mini-card kl-sb-card-free">
            <div class="kl-sb-card-top">
              <span class="kl-sb-card-tag kl-tag-free">FREE NOW</span>
            </div>
            <div class="kl-sb-card-subject">Free · ${formatDurationMin(gapDurationMin)}</div>
            <div class="kl-sb-card-meta">
              <span class="kl-sb-timerange">${freeStart} - ${freeEnd}</span>
              <span class="kl-sb-countdown kl-cd-amber">${formatDuration(secLeft)} left in free time</span>
            </div>
            <div class="kl-sb-card-prog-wrap">
              <div class="kl-sb-card-prog-fill" style="width:${gapProgPct.toFixed(1)}%;background:linear-gradient(90deg, #f59e0b, #fbbf24)!important"></div>
            </div>
          </div>
        `;

        if (next) {
          const diffSec = (next.startMin * 60) - nowTotalSec;
          const nextCode = getCourseCode(next.name, next.code);
          nextCardHtml = `
            <div class="kl-sb-mini-card kl-sb-card-next">
              <div class="kl-sb-card-top">
                <div class="kl-sb-card-badges">
                  <span class="kl-sb-card-tag kl-tag-next">NEXT</span>
                  ${nextCode ? `<span class="kl-sb-badge-code">${escapeHtml(nextCode)}</span>` : ''}
                  ${next.room ? `<span class="kl-sb-badge-room">📍 ${escapeHtml(next.room)}</span>` : ''}
                </div>
              </div>
              <div class="kl-sb-card-subject" title="${escapeHtml(next.name)}">${escapeHtml(next.name)}</div>
              <div class="kl-sb-card-meta">
                <span class="kl-sb-timerange">Starts at ${next.startStr}</span>
                <span class="kl-sb-countdown kl-cd-blue">in ${formatDuration(diffSec)}</span>
              </div>
            </div>
          `;
        } else {
          nextCardHtml = buildNextCard(nextUpcoming);
        }
      }
    }

    // Assemble unified dashboard HTML
    bar.innerHTML = `
      <div class="kl-sb-dashboard">
        <!-- Zone 1: NOW -->
        <div class="kl-sb-zone-now">
          <div class="kl-sb-zone-header">
            <span class="kl-sb-live-dot"></span>
            <span class="kl-sb-zone-title">NOW</span>
          </div>
          <div class="kl-sb-clock">${timeFormatted}</div>
          <div class="kl-sb-date">${dateFormatted}</div>
        </div>

        <!-- Zone 2: SCHEDULE (Mini Cards) -->
        <div class="kl-sb-zone-schedule">
          ${ongoingCardHtml}
          ${nextCardHtml}
        </div>

        <!-- Zone 3: STATS (Tidy Tiles) -->
        <div class="kl-sb-zone-stats">
          <div class="kl-sb-stat-tile">
            <div class="kl-sb-tile-label">OVERALL</div>
            <div class="kl-sb-tile-val ${pctCls}">${ovPct}%</div>
          </div>

          <div class="kl-sb-stat-tile">
            <div class="kl-sb-tile-label">IN DANGER</div>
            <div class="kl-sb-tile-val ${danger > 0 ? 'kl-val-red' : 'kl-val-green'}">${danger}</div>
          </div>

          <div class="kl-sb-stat-tile kl-tile-span2">
            <div class="kl-sb-tile-label">BEST TO BUNK</div>
            <div class="kl-sb-tile-val kl-tile-bunk-val" title="${escapeHtml(bestTitle)}">${escapeHtml(bestLbl)}</div>
          </div>

          <div class="kl-sb-stat-tile kl-tile-span2">
            <div class="kl-sb-tile-label">THRESHOLD TARGET</div>
            <div class="kl-sb-threshold-wrap">
              <input id="kl-threshold-input" type="number" min="1" max="100" value="${T}">
              <span class="kl-threshold-symbol">%</span>
              <button id="kl-refresh-btn" title="Refresh timetable & attendance">↻</button>
            </div>
          </div>
        </div>
      </div>
    `;

    // Attach threshold listener
    const thresholdInput = document.getElementById('kl-threshold-input');
    if (thresholdInput) {
      thresholdInput.addEventListener('change', async e => {
        const v = parseInt(e.target.value, 10);
        if (isNaN(v) || v < 1 || v > 100) return;
        state.threshold = v;
        try { await new Promise(r => chrome.storage.local.set({ threshold: v }, r)); } catch {}
        for (const [td, d] of processedCells) {
          if (td && d?.parsedData) td.innerHTML = renderHTML(d.parsedData, state.mode);
        }
        renderSummaryBarContent();
      });
    }

    // Attach refresh button listener
    const refreshBtn = document.getElementById('kl-refresh-btn');
    if (refreshBtn) {
      refreshBtn.addEventListener('click', async () => {
        processTables();
        renderSummaryBarContent();
        showToast('↻ Refreshing attendance from ERP…');
        try {
          const result = await refreshAttendanceFromErp();
          showToast(result.ok ? `✅ ${result.message}` : `⚠️ ${result.message}`);
        } catch (error) {
          console.error('[KL] Attendance refresh failed:', error);
          showToast(`⚠️ Attendance refresh failed: ${error.message}`);
        }
      });
    }
  }

  // Delegated click listener for LTPS badge pills
  document.addEventListener('click', e => {
    const pill = e.target.closest('.kl-ltps-pill');
    if (!pill) return;
    const card = pill.closest('.kl-cell-card');
    if (!card) return;
    const breakdown = card.querySelector('.kl-ltps-section');
    if (breakdown) breakdown.open = true;
    const comp = pill.getAttribute('data-comp');
    if (!comp) return;

    const rows = card.querySelectorAll('.kl-ltps-row');
    const targetRow = card.querySelector(`.kl-ltps-row[data-comp="${comp}"]`);
    if (targetRow) {
      const isAlreadyFocused = targetRow.classList.contains('kl-row-focused');
      rows.forEach(r => r.classList.remove('kl-row-focused'));
      if (!isAlreadyFocused) {
        targetRow.classList.add('kl-row-focused');
      }
    }
  });

  function startLiveTimer() {
    if (liveTimerInterval) { clearInterval(liveTimerInterval); liveTimerInterval = null; }
    liveTimerInterval = setInterval(() => {
      renderSummaryBarContent();
    }, 1000);
  }

  function stopLiveTimer() {
    if (liveTimerInterval) { clearInterval(liveTimerInterval); liveTimerInterval = null; }
  }

  // Pause interval when tab is hidden, resume and recompute immediately when visible
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      stopLiveTimer();
    } else {
      stopLiveTimer();
      renderSummaryBarContent();
      startLiveTimer();
    }
  });

  // ── 14. Process tables ────────────────────────────────────────────────────
  function deactivateTimetableEnhancements() {
    if (!processedCells.size && !document.querySelector('#kl-summary-bar, #kl-replacer-style')) return;
    restoreAll();
    document.querySelectorAll('#kl-summary-bar').forEach(bar => bar.remove());
    document.getElementById('kl-replacer-style')?.remove();
  }

  function restoreMergedCells() {
    for (const [td, record] of processedCells) {
      if (!td?.dataset?.klMergedInto && !td?.dataset?.klMergedSpan) continue;
      td.colSpan = record.originalColSpan;
      td.style.display = record.originalDisplay;
      delete td.dataset.klMergedInto;
      delete td.dataset.klMergedSpan;
    }

    document.querySelectorAll('[data-kl-hidden-period="true"]').forEach(cell => {
      cell.style.display = cell.dataset.klOriginalDisplay || '';
      delete cell.dataset.klHiddenPeriod;
      delete cell.dataset.klOriginalDisplay;
    });
  }

  function processTables() {
    if (isProcessing) return 0;
    if (!isTimetablePage()) {
      deactivateTimetableEnhancements();
      return 0;
    }
    if (!state.enabled) return 0;
    for (const [td] of processedCells) {
      if (!td.isConnected) processedCells.delete(td);
    }
    const tables = document.querySelectorAll('table:not(.kl-ltps-table)');
    if (tables.length === 0) return 0;
    injectStyles();
    isProcessing = true;
    let n = 0;

    try {
      for (const table of tables) {
        if (table.closest('.kl-cell-card, #kl-summary-bar')) continue;
        hideEmptyPeriodColumns(table);
        const slots = extractTableSlots(table);
        const rows = [...table.querySelectorAll('tr')].filter(r => !r.closest('.kl-ltps-table, #kl-summary-bar'));

        for (const row of rows) {
          const fc = row.querySelector('td:first-child, th:first-child');
          if (!fc) continue;
          const dayIndex = getDayIndexFromText(fc.textContent);
          if (dayIndex === -1) continue;

          // Normalize row label if needed
          if (/^(oday|onday)/i.test(fc.textContent.trim())) {
            fc.textContent = DAY_NAMES[dayIndex];
          }

          const cells = [...row.children].filter(el => el.tagName === 'TD' && !el.dataset.klMergedInto);
          const dataCells = (cells[0] === fc) ? cells.slice(1) : cells;

          let currentSlot = 0;
          for (const td of dataCells) {
            const result = processCell(td, slots[currentSlot]?.period);
            if (result?.changed) n++;
            currentSlot += (Number(td.colSpan) || 1);
          }
        }
      }
    } finally {
      isProcessing = false;
    }

    if (n > 0) {
      setTimeout(() => {
        mergeBackToBack();
        equalizeCardHeights();
        highlightToday();
        buildSummaryBar();
      }, 150);
    } else {
      equalizeCardHeights();
      buildSummaryBar();
    }
    return n;
  }

  function restoreAll() {
    isProcessing = true;
    try {
      for (const [td, d] of processedCells) {
        if (td?.isConnected && d) {
          td.innerHTML = d.originalHTML;
          td.colSpan = d.originalColSpan;
          td.style.display = d.originalDisplay;
          delete td.dataset.klSlotStartMin;
          delete td.dataset.klSlotEndMin;
        }
      }
      restoreMergedCells();
      processedCells.clear();
      document.getElementById('kl-summary-bar')?.remove();
      if (liveTimerInterval) { clearInterval(liveTimerInterval); liveTimerInterval = null; }
    } finally {
      isProcessing = false;
    }
  }

  function reapplyAll() {
    if (!isTimetablePage()) {
      deactivateTimetableEnhancements();
      return;
    }
    isProcessing = true;
    try {
      injectStyles();
      for (const [td, d] of processedCells) {
        if (td?.isConnected && d?.parsedData) td.innerHTML = renderHTML(d.parsedData, state.mode);
      }
    } finally {
      isProcessing = false;
    }
    setTimeout(() => {
      mergeBackToBack();
      equalizeCardHeights();
      highlightToday();
    }, 150);
    buildSummaryBar();
  }

  // ── 15. Observer ──────────────────────────────────────────────────────────
  let debounceTimer = null;
  const observer = new MutationObserver(records => {
    if (!state.enabled || isProcessing) return;
    const targetElement = record => record.target.nodeType === 1 ? record.target : record.target.parentElement;
    const relevantRecords = records.filter(record => !targetElement(record)?.closest('#kl-summary-bar'));
    if (relevantRecords.length === 0) return;
    if (relevantRecords.some(record => targetElement(record)?.closest('[data-kl-merged-into]'))) {
      restoreMergedCells();
    }
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(processTables, 200);
  });

  function startObserver() {
    stopObserver();
    const t = document.body || document.documentElement;
    if (t) {
      try { observer.observe(t, { childList: true, subtree: true }); } catch {}
    }
  }

  function stopObserver() {
    if (debounceTimer) { clearTimeout(debounceTimer); debounceTimer = null; }
    try { observer.disconnect(); } catch {}
  }

  if (chrome.runtime?.onMessage && window.top === window) {
    chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
      if (message?.type === 'KL_GET_FACULTY_MAPPINGS') {
        refreshFacultyMappings()
          .then(() => sendResponse({ mappings: facultyMappings }))
          .catch(error => {
            console.error('[KL] Could not provide faculty details:', error);
            sendResponse({ error: error.message || 'Could not load faculty details.' });
          });
        return true;
      }
      if (message?.type !== 'KL_REFRESH_ATTENDANCE') return false;
      refreshAttendanceFromErp()
        .then(sendResponse)
        .catch(error => {
          console.error('[KL] Attendance refresh failed:', error);
          sendResponse({ ok: false, message: error.message || 'Attendance refresh failed.' });
        });
      return true;
    });
  }

  // ── 16. Storage listener ──────────────────────────────────────────────────
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area && area !== 'local') return;
    if (changes.enabled?.newValue   !== undefined) state.enabled   = Boolean(changes.enabled.newValue);
    if (changes.mode?.newValue      !== undefined) state.mode      = String(changes.mode.newValue);
    if (changes.threshold?.newValue !== undefined) state.threshold = Number(changes.threshold.newValue);
    if (changes[ATTENDANCE_CONFIG_KEY]) {
      const previousKey = attendanceTermKey(attendanceConfig.academicYear, attendanceConfig.activeSemester);
      if (attendanceData.length && !attendanceTerms[previousKey]) {
        attendanceTerms = {
          ...attendanceTerms,
          [previousKey]: {
            rows: attendanceData,
            updatedAt: null,
            year: attendanceConfig.academicYear,
            semester: attendanceConfig.activeSemester,
            legacy: true
          }
        };
      }
      attendanceConfig = { ...DEFAULT_ATTENDANCE_CONFIG, ...(changes[ATTENDANCE_CONFIG_KEY].newValue || {}) };
      const activeKey = attendanceTermKey(attendanceConfig.academicYear, attendanceConfig.activeSemester);
      attendanceData = attendanceTerms[activeKey]?.rows || [];
      saveAttendanceStorage({
        [ATTENDANCE_TERMS_KEY]: attendanceTerms,
        [ATT_KEY]: attendanceData
      }).catch(error => {
        console.error('[KL] Could not update active attendance cache:', error);
      });
    }
    if (changes[ATTENDANCE_TERMS_KEY]) attendanceTerms = changes[ATTENDANCE_TERMS_KEY].newValue || {};
    if (changes[ATTENDANCE_META_KEY]) attendanceMeta = changes[ATTENDANCE_META_KEY].newValue || {};
    if (changes[LUNCH_PHASE_KEY]) {
      lunchPhaseSelections = changes[LUNCH_PHASE_KEY].newValue || {};
      renderSummaryBarContent();
    }
    if (facultyStorageKey && changes[facultyStorageKey]) {
      facultyMappings = changes[facultyStorageKey].newValue || {};
      reapplyAll();
      processTables();
    }

    if (changes[ATT_KEY]) {
      attendanceData = changes[ATT_KEY].newValue || [];
      if (attendanceData.length > 0 && processedCells.size > 0) {
        reapplyAll();
      } else if (attendanceData.length > 0) {
        processTables();
      }
    }

    if (!state.enabled) {
      restoreAll();
      stopObserver();
    } else {
      reapplyAll();
      processTables();
      startObserver();
    }
  });

  // ── 17. Bootstrap ─────────────────────────────────────────────────────────
  let attendanceAutoRefreshStarted = false;
  async function maybeAutoRefreshAttendance() {
    if (attendanceAutoRefreshStarted) return;
    attendanceAutoRefreshStarted = true;

    try {
      await syncAttendanceTermToTimetable();

      const activeKey = attendanceTermKey(attendanceConfig.academicYear, attendanceConfig.activeSemester);
      const activeMeta = attendanceMeta.terms?.[activeKey];
      const lastAttempt = Date.parse(activeMeta?.attemptedAt || '');
      if (activeMeta?.status === 'ok' && attendanceTerms[activeKey]?.rows?.length &&
          Number.isFinite(lastAttempt) && Date.now() - lastAttempt < ATTENDANCE_AUTO_REFRESH_INTERVAL) return;

      const result = await refreshAttendanceFromErp({ termSynced: true });
      if (!result.ok) console.warn(`[KL] Automatic attendance refresh did not complete: ${result.message}`);
    } catch (error) {
      console.error('[KL] Automatic attendance refresh failed:', error);
    }
  }

  if (!document.querySelector('input[type="password"]')) void refreshFacultyMappings();

  let attempts = 0;
  function tryReplace() {
    void maybeAutoRefreshAttendance();
    if (!state.enabled) return;
    processTables();
    if (++attempts < 20) setTimeout(tryReplace, 500);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => { tryReplace(); startObserver(); }, { once: true });
  } else {
    tryReplace();
    startObserver();
  }

})();
