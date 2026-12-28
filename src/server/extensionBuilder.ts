import zlib from 'node:zlib';

const EXTENSION_VERSION = '1.5.0';

const MANIFEST_JSON = JSON.stringify(
  {
    manifest_version: 3,
    name: 'UniApply — CRM Portal Auto-Fill & Scanner',
    version: EXTENSION_VERSION,
    description:
      'UniApply syncs your CRM student portfolios to analyze portal fields, dropdowns, and dynamic rows for 1-click auto-fill.',
    permissions: ['storage', 'activeTab', 'scripting', 'tabs'],
    host_permissions: ['http://*/*', 'https://*/*'],
    action: {
      default_title: 'UniApply',
      default_popup: 'popup.html',
    },
    background: {
      service_worker: 'background.js',
    },
    content_scripts: [
      {
        matches: ['http://*/*', 'https://*/*'],
        js: ['content.js'],
        run_at: 'document_idle',
        all_frames: true,
      },
    ],
  },
  null,
  2
);

const POPUP_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>UniApply</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; }
    body { width: 310px; background: #F5C400; color: #0B1F3A; padding: 14px 14px 16px; }
    .header { display: flex; align-items: center; justify-content: space-between; margin-bottom: 12px; }
    .brand { font-size: 20px; font-weight: 800; letter-spacing: -0.02em; line-height: 1; }
    .brand-uni { color: #0B1F3A; }
    .brand-apply { color: #B43C00; }
    .sync-pill { display: inline-flex; align-items: center; gap: 6px; background: #FFFFFF; border-radius: 999px; padding: 5px 11px; font-size: 11.5px; font-weight: 700; color: #0B1F3A; box-shadow: 0 1px 3px rgba(11,31,58,0.08); }
    .sync-dot { width: 8px; height: 8px; border-radius: 50%; background: #94A3B8; flex-shrink: 0; }
    .sync-dot.synced { background: #22C55E; }
    .sync-dot.busy { background: #B43C00; }
    .select-wrap { position: relative; margin-bottom: 12px; }
    .student-select {
      width: 100%; height: 42px; appearance: none; -webkit-appearance: none;
      background: #FFFFFF; color: #0B1F3A; border: 1.5px solid #0B1F3A;
      border-radius: 13px; padding: 0 36px 0 13px; font-size: 13.5px; font-weight: 700;
      cursor: pointer; outline: none; text-overflow: ellipsis;
    }
    .student-select:disabled { opacity: 0.7; cursor: not-allowed; }
    .select-chevron {
      position: absolute; right: 12px; top: 50%; transform: translateY(-50%);
      pointer-events: none; color: #0B1F3A; display: flex; align-items: center;
    }
    .ticket {
      position: relative; background: #FFFFFF; border-radius: 16px;
      box-shadow: 0 3px 10px rgba(11,31,58,0.08); margin-bottom: 13px;
    }
    .ticket-top { padding: 14px 16px 12px; }
    .route-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 8px; }
    .iata { font-size: 22px; font-weight: 800; color: #0B1F3A; letter-spacing: 0.01em; line-height: 1; }
    .route-track { flex: 1; display: flex; align-items: center; padding: 0 4px; }
    .route-line { flex: 1; height: 0; border-top: 1.5px dashed #B9C4D0; }
    .route-arrow { color: #B43C00; font-size: 11px; line-height: 1; margin-left: 3px; }
    .ticket-name { font-size: 14px; font-weight: 700; color: #0B1F3A; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .ticket-sub { font-size: 11.5px; color: #5C6B7F; margin-top: 3px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .ticket-divider { position: relative; height: 14px; display: flex; align-items: center; }
    .ticket-dashed { width: 100%; border-top: 1.5px dashed #E7B900; }
    .notch { position: absolute; width: 14px; height: 14px; border-radius: 50%; background: #F5C400; top: 0; }
    .notch-left { left: -7px; }
    .notch-right { right: -7px; }
    .ticket-bottom { padding: 9px 16px 14px; }
    .progress-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px; font-size: 12px; font-weight: 700; }
    .stage-label { color: #0B1F3A; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 190px; }
    .stage-count { color: #B43C00; flex-shrink: 0; }
    .segments { display: grid; grid-template-columns: repeat(6, 1fr); gap: 5px; }
    .seg { height: 5px; border-radius: 999px; background: #E7ECF2; transition: background 0.18s ease; }
    .seg.done { background: #0B1F3A; }
    .seg.active { background: #B43C00; }
    .btn-row-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 11px; margin-bottom: 11px; }
    .card-btn {
      width: 100%; height: 48px; border: none; border-radius: 14px; background: #FFFFFF; color: #0B1F3A;
      display: flex; align-items: center; justify-content: center; cursor: pointer;
      box-shadow: 0 4px 0 #9D7C00, 0 5px 10px rgba(11,31,58,0.08);
      transition: transform 0.08s ease, box-shadow 0.08s ease, opacity 0.15s ease;
    }
    .card-btn:hover:not(:disabled) { background: #FFFDF7; }
    .card-btn:active:not(:disabled) { transform: translateY(2px); box-shadow: 0 2px 0 #9D7C00; }
    .card-btn:disabled { opacity: 0.55; cursor: not-allowed; }
    .card-btn.wide { height: 48px; }
    .msg {
      display: none; margin-top: 10px; border-radius: 10px; padding: 7px 10px;
      font-size: 11px; line-height: 1.35; text-align: center; font-weight: 700;
    }
    .msg.ok { display: block; background: #FFFFFF; color: #065F46; border: 1px solid #A7F3D0; }
    .msg.err { display: block; background: #FEF2F2; color: #991B1B; border: 1px solid #FECACA; }
  </style>
</head>
<body>
  <div class="header">
    <div class="brand"><span class="brand-uni">Uni</span><span class="brand-apply">Apply</span></div>
    <div class="sync-pill" id="syncPill">
      <span class="sync-dot busy" id="syncDot"></span>
      <span id="syncText">Syncing CRM</span>
    </div>
  </div>

  <div class="select-wrap">
    <select id="studentSelect" class="student-select" aria-label="Select CRM Student">
      <option value="">Loading CRM students...</option>
    </select>
    <span class="select-chevron">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>
    </span>
  </div>

  <div class="ticket">
    <div class="ticket-top">
      <div class="route-row">
        <span class="iata" id="originCode">INT</span>
        <div class="route-track">
          <span class="route-line"></span>
          <span class="route-arrow">&#9658;</span>
        </div>
        <span class="iata" id="destCode">UNI</span>
      </div>
      <div class="ticket-name" id="ticketName">No student selected</div>
      <div class="ticket-sub" id="ticketSub">Sign in to CRM to sync portfolios</div>
    </div>
    <div class="ticket-divider">
      <span class="notch notch-left"></span>
      <span class="ticket-dashed"></span>
      <span class="notch notch-right"></span>
    </div>
    <div class="ticket-bottom">
      <div class="progress-head">
        <span class="stage-label" id="stageLabel">Ready to apply</span>
        <span class="stage-count" id="progressCount">0 / 6</span>
      </div>
      <div class="segments" id="progressSegments">
        <span class="seg"></span>
        <span class="seg"></span>
        <span class="seg"></span>
        <span class="seg"></span>
        <span class="seg"></span>
        <span class="seg"></span>
      </div>
    </div>
  </div>

  <div class="btn-row-2">
    <button type="button" id="playBtn" class="card-btn" title="Scan Now & Auto-Fill Portal" aria-label="Scan Now">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg>
    </button>
    <button type="button" id="stopBtn" class="card-btn" title="Clear / Stop Auto-Fill" aria-label="Clear">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><rect x="5" y="5" width="14" height="14" rx="2"/></svg>
    </button>
  </div>

  <button type="button" id="uploadBtn" class="card-btn wide" title="Save &amp; Send Portal Page to CRM" aria-label="Save &amp; Send">
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
      <polyline points="17 8 12 3 7 8"/>
      <line x1="12" y1="3" x2="12" y2="15"/>
    </svg>
  </button>

  <div id="statusMsg" class="msg"></div>

  <script src="popup.js"></script>
</body>
</html>
`.trim();

function buildPopupJs(defaultOrigin: string, defaultToken: string): string {
  return `
(function () {
  const BAKED_ORIGIN = ${JSON.stringify(defaultOrigin)};
  const BAKED_TOKEN = ${JSON.stringify(defaultToken)};

  const syncDot = document.getElementById('syncDot');
  const syncText = document.getElementById('syncText');
  const studentSelect = document.getElementById('studentSelect');
  const originCode = document.getElementById('originCode');
  const destCode = document.getElementById('destCode');
  const ticketName = document.getElementById('ticketName');
  const ticketSub = document.getElementById('ticketSub');
  const stageLabel = document.getElementById('stageLabel');
  const progressCount = document.getElementById('progressCount');
  const progressSegments = Array.from(document.querySelectorAll('#progressSegments .seg'));
  const playBtn = document.getElementById('playBtn');
  const stopBtn = document.getElementById('stopBtn');
  const uploadBtn = document.getElementById('uploadBtn');
  const statusMsg = document.getElementById('statusMsg');

  let activeConn = null;
  let syncedStudents = [];
  let isApplying = false;

  function showMsg(text, isErr) {
    if (!text) {
      statusMsg.className = 'msg';
      statusMsg.textContent = '';
      return;
    }
    statusMsg.textContent = text;
    statusMsg.className = 'msg ' + (isErr ? 'err' : 'ok');
  }

  function setSyncState(state, text) {
    syncDot.className = 'sync-dot ' + state;
    syncText.textContent = text;
  }

  function renderProgress(doneSteps, activeStep, label, countText) {
    stageLabel.textContent = label || 'Ready to apply';
    progressCount.textContent = countText || (doneSteps + ' / 6');
    progressSegments.forEach((seg, idx) => {
      if (idx < doneSteps) {
        seg.className = 'seg done';
      } else if (activeStep > 0 && idx === activeStep - 1) {
        seg.className = 'seg active';
      } else {
        seg.className = 'seg';
      }
    });
  }

  function deriveInitialProgress(student) {
    if (!student) {
      renderProgress(0, 0, 'Ready to apply', '0 / 6');
      return;
    }
    const status = String(student.status || 'Draft').toLowerCase();
    if (status.includes('submit') || status.includes('offer') || status.includes('admit')) {
      renderProgress(6, 0, student.status || 'Submitted', '6 / 6');
    } else if (status.includes('ready') || status.includes('review')) {
      renderProgress(4, 5, student.status || 'In Progress', '4 / 6');
    } else if (student.applicationId) {
      renderProgress(2, 3, 'Portal Application', '2 / 6');
    } else {
      renderProgress(1, 2, 'Portfolio Ready', '1 / 6');
    }
  }

  function renderStudentTicket(student) {
    if (!student) {
      originCode.textContent = 'INT';
      destCode.textContent = 'UNI';
      ticketName.textContent = 'No student selected';
      ticketSub.textContent = 'Open CRM once to sync student portfolios';
      deriveInitialProgress(null);
      return;
    }
    originCode.textContent = student.countryCode || 'INT';
    destCode.textContent = student.universityCode || 'UNI';
    ticketName.textContent = student.fullName || 'Student';
    const metaParts = [
      student.majorName || student.universityName || 'General Admission',
      student.passportNumber || '',
      student.englishSummary || '',
    ].filter(Boolean);
    ticketSub.textContent = metaParts.join(' · ') || 'CRM Portfolio Ready';
    deriveInitialProgress(student);
  }

  function getSelectedStudent() {
    const id = Number(studentSelect.value);
    return syncedStudents.find((s) => Number(s.id) === id) || null;
  }

  function requestSyncFromOpenCrmTab() {
    return new Promise((resolve) => {
      chrome.tabs.query({}, (tabs) => {
        const candidates = (tabs || []).filter((t) =>
          t.id &&
          ((t.title && t.title.includes('Student Application')) ||
            (t.url && BAKED_ORIGIN && t.url.startsWith(BAKED_ORIGIN)) ||
            (t.url && (t.url.includes('aistudio.google.com') || t.url.includes('.run.app'))))
        );
        if (candidates.length === 0) {
          resolve(null);
          return;
        }
        for (const crmTab of candidates) {
          try {
            chrome.scripting.executeScript(
              { target: { tabId: crmTab.id, allFrames: true }, files: ['content.js'] },
              () => {
                void chrome.runtime.lastError;
                chrome.tabs.sendMessage(crmTab.id, { type: 'CRM_REQUEST_SYNC' }, () => {
                  void chrome.runtime.lastError;
                });
              }
            );
          } catch {
            chrome.tabs.sendMessage(crmTab.id, { type: 'CRM_REQUEST_SYNC' }, () => {
              void chrome.runtime.lastError;
            });
          }
        }
        setTimeout(() => {
          chrome.storage.local.get(['crmPortalConfig'], (r2) => {
            const c2 = r2 && r2.crmPortalConfig;
            if (c2 && c2.apiOrigin && c2.token) {
              resolve({ apiOrigin: c2.apiOrigin, token: c2.token });
            } else {
              resolve(null);
            }
          });
        }, 650);
      });
    });
  }

  function resolveCrmConnection() {
    return new Promise((resolve) => {
      chrome.storage.local.get(['crmPortalConfig'], async (res) => {
        const cfg = res && res.crmPortalConfig;
        const freshCfg =
          cfg &&
          cfg.apiOrigin &&
          cfg.token &&
          (!BAKED_ORIGIN || cfg.apiOrigin === BAKED_ORIGIN);
        if (freshCfg) {
          resolve({ apiOrigin: cfg.apiOrigin, token: cfg.token });
          return;
        }
        if (BAKED_ORIGIN && BAKED_TOKEN) {
          resolve({ apiOrigin: BAKED_ORIGIN, token: BAKED_TOKEN });
          return;
        }
        if (cfg && cfg.apiOrigin && cfg.token) {
          resolve({ apiOrigin: cfg.apiOrigin, token: cfg.token });
          return;
        }
        resolve(await requestSyncFromOpenCrmTab());
      });
    });
  }

  function fetchStudentsList(conn) {
    return new Promise((resolve) => {
      chrome.runtime.sendMessage(
        { type: 'CRM_FETCH_STUDENTS', apiOrigin: conn.apiOrigin, token: conn.token },
        (resp) => {
          if (chrome.runtime.lastError || !resp || !resp.ok) {
            resolve({ ok: false, error: (resp && resp.error) || 'Failed to sync CRM students.' });
            return;
          }
          resolve({ ok: true, students: Array.isArray(resp.students) ? resp.students : [] });
        }
      );
    });
  }

  function fetchStudentProfile(conn, studentId) {
    return new Promise((resolve) => {
      chrome.runtime.sendMessage(
        { type: 'CRM_FETCH_STUDENT_PROFILE', apiOrigin: conn.apiOrigin, token: conn.token, studentId },
        (resp) => {
          if (chrome.runtime.lastError || !resp || !resp.ok || !resp.profileData) {
            resolve({ ok: false, error: (resp && resp.error) || 'Failed to load student portfolio.' });
            return;
          }
          resolve({ ok: true, profileData: resp.profileData });
        }
      );
    });
  }

  async function initPopup() {
    setSyncState('busy', 'Syncing CRM');
    let conn = await resolveCrmConnection();
    activeConn = conn;
    if (!conn) {
      setSyncState('', 'Not synced');
      studentSelect.innerHTML = '<option value="">Open CRM tab to sync</option>';
      studentSelect.disabled = true;
      renderStudentTicket(null);
      return;
    }

    let res = await fetchStudentsList(conn);
    if (!res.ok) {
      const refreshed = await requestSyncFromOpenCrmTab();
      if (refreshed && (refreshed.token !== conn.token || refreshed.apiOrigin !== conn.apiOrigin)) {
        conn = refreshed;
        activeConn = conn;
        res = await fetchStudentsList(conn);
      } else if (BAKED_ORIGIN && BAKED_TOKEN && (conn.apiOrigin !== BAKED_ORIGIN || conn.token !== BAKED_TOKEN)) {
        conn = { apiOrigin: BAKED_ORIGIN, token: BAKED_TOKEN };
        activeConn = conn;
        res = await fetchStudentsList(conn);
      }
    }

    if (!res.ok) {
      setSyncState('', 'Sync error');
      studentSelect.innerHTML = '<option value="">Unable to load students</option>';
      studentSelect.disabled = true;
      renderStudentTicket(null);
      showMsg(res.error, true);
      return;
    }

    syncedStudents = res.students;
    if (syncedStudents.length === 0) {
      setSyncState('synced', 'CRM synced');
      studentSelect.innerHTML = '<option value="">No students in CRM</option>';
      studentSelect.disabled = true;
      renderStudentTicket(null);
      return;
    }

    setSyncState('synced', 'CRM synced');
    studentSelect.disabled = false;
    studentSelect.innerHTML = '';
    for (const st of syncedStudents) {
      const opt = document.createElement('option');
      opt.value = String(st.id);
      opt.textContent = st.passportNumber
        ? st.fullName + ' · ' + st.passportNumber
        : st.fullName;
      studentSelect.appendChild(opt);
    }

    chrome.storage.local.get(['crmSelectedStudentId'], (stored) => {
      const savedId = stored && stored.crmSelectedStudentId ? String(stored.crmSelectedStudentId) : '';
      const hasSaved = savedId && syncedStudents.some((s) => String(s.id) === savedId);
      if (hasSaved) {
        studentSelect.value = savedId;
      } else if (syncedStudents[0]) {
        studentSelect.value = String(syncedStudents[0].id);
      }
      renderStudentTicket(getSelectedStudent());
    });
  }

  studentSelect.addEventListener('change', () => {
    const val = studentSelect.value;
    if (val) {
      chrome.storage.local.set({ crmSelectedStudentId: val });
    }
    showMsg('', false);
    renderStudentTicket(getSelectedStudent());
  });

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg && msg.type === 'CRM_AUTOFILL_PROGRESS' && isApplying) {
      const done = Number(msg.doneSteps) || 0;
      const active = Number(msg.activeStep) || 0;
      const label = msg.stageLabel || 'Analyzing portal fields';
      const countText = msg.countText || (done + ' / 6');
      renderProgress(done, active, label, countText);
    }
  });

  playBtn.addEventListener('click', async () => {
    showMsg('', false);
    const student = getSelectedStudent();
    if (!student || !activeConn) {
      showMsg('Select a synced student first.', true);
      return;
    }

    isApplying = true;
    playBtn.disabled = true;
    chrome.storage.local.set({ crmAutofillPaused: false });
    renderProgress(1, 2, 'Loading portfolio...', '1 / 6');

    const profRes = await fetchStudentProfile(activeConn, student.id);
    if (!profRes.ok) {
      isApplying = false;
      playBtn.disabled = false;
      renderStudentTicket(student);
      showMsg(profRes.error, true);
      return;
    }

    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      const tab = tabs && tabs[0];
      if (!tab || !tab.id) {
        isApplying = false;
        playBtn.disabled = false;
        showMsg('No active portal tab found.', true);
        return;
      }

      renderProgress(2, 3, 'Analyzing portal boxes...', '2 / 6');
      const payload = {
        type: 'CRM_RUN_PAGE_AUTOFILL',
        studentId: student.id,
        apiOrigin: activeConn.apiOrigin,
        token: activeConn.token,
        profileData: profRes.profileData,
        pageTitle: tab.title || '',
        pageUrl: tab.url || '',
      };

      chrome.scripting.executeScript(
        { target: { tabId: tab.id, allFrames: true }, files: ['content.js'] },
        () => {
          void chrome.runtime.lastError;
          chrome.tabs.sendMessage(tab.id, payload, (resp) => {
            isApplying = false;
            playBtn.disabled = false;
            if (chrome.runtime.lastError || !resp || !resp.ok) {
              renderProgress(1, 0, 'Portal tab not ready', '0 / 6');
              showMsg((resp && resp.error) || 'Reload the portal tab once and click Play again.', true);
              return;
            }
            const totalBoxes = Number(resp.totalBoxes) || 0;
            const filledBoxes = Number(resp.filledBoxes) || 0;
            if (resp.aborted) {
              renderProgress(2, 0, 'Auto-fill stopped', filledBoxes + ' / ' + (totalBoxes || 6));
              showMsg('Auto-fill stopped.', false);
              return;
            }
            const segs = totalBoxes > 0 ? Math.min(6, Math.max(1, Math.round((filledBoxes / totalBoxes) * 6))) : 6;
            const countLabel = totalBoxes > 0 ? filledBoxes + ' / ' + totalBoxes : '6 / 6';
            renderProgress(segs, segs < 6 ? segs + 1 : 0, resp.stageLabel || 'Auto-fill complete', countLabel);
            showMsg(
              filledBoxes > 0
                ? 'Filled ' + filledBoxes + ' box' + (filledBoxes === 1 ? '' : 'es') + ' for ' + student.fullName + '.'
                : 'Page checked — no blank matching boxes found.',
              false
            );
          });
        }
      );
    });
  });

  stopBtn.addEventListener('click', () => {
    isApplying = false;
    playBtn.disabled = false;
    chrome.storage.local.set({ crmAutofillPaused: true });
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      const tab = tabs && tabs[0];
      if (tab && tab.id) {
        chrome.tabs.sendMessage(tab.id, { type: 'CRM_STOP_AUTOFILL' }, () => {
          void chrome.runtime.lastError;
        });
      }
    });
    chrome.storage.local.remove(['crmPortalScanSession'], () => {
      const student = getSelectedStudent();
      renderStudentTicket(student);
      showMsg('Stopped & cleared active scan.', false);
    });
  });

  uploadBtn.addEventListener('click', async () => {
    showMsg('', false);
    uploadBtn.disabled = true;
    renderProgress(2, 3, 'Scanning portal page...', '2 / 6');

    const conn = activeConn || (await resolveCrmConnection());
    if (!conn) {
      uploadBtn.disabled = false;
      showMsg('Keep your CRM tab signed in once to save portal scans.', true);
      return;
    }

    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      const tab = tabs && tabs[0];
      if (!tab || !tab.id) {
        uploadBtn.disabled = false;
        showMsg('No active portal tab found.', true);
        return;
      }

      chrome.scripting.executeScript(
        { target: { tabId: tab.id, allFrames: true }, func: scrapeCurrentFrameData },
        (results) => {
          if (chrome.runtime.lastError || !results || results.length === 0) {
            uploadBtn.disabled = false;
            showMsg('Cannot scan this page. Reload the portal tab and try again.', true);
            return;
          }
          const combinedFields = [];
          const combinedTables = [];
          const pageUrl = (tab.url || '').split('#')[0];
          let pageTitle = tab.title || 'Portal Page';
          for (const r of results) {
            const d = r && r.result;
            if (!d) continue;
            if (Array.isArray(d.fields)) combinedFields.push(...d.fields);
            if (Array.isArray(d.tables)) combinedTables.push(...d.tables);
            if (d.title && d.fields && d.fields.length > 0) pageTitle = d.title;
          }
          if (combinedFields.length === 0 && combinedTables.length === 0) {
            uploadBtn.disabled = false;
            renderStudentTicket(getSelectedStudent());
            showMsg('No filled fields found on this page to save.', true);
            return;
          }

          renderProgress(4, 5, 'Sending to CRM...', '4 / 6');
          const sessionPayload = {
            portalUrl: pageUrl,
            pages: [
              {
                url: pageUrl,
                title: pageTitle,
                scannedAt: new Date().toISOString(),
                fields: combinedFields,
                tables: combinedTables,
              },
            ],
          };

          chrome.runtime.sendMessage(
            {
              type: 'CRM_IMPORT_PORTAL_SCAN',
              apiOrigin: conn.apiOrigin,
              token: conn.token,
              session: sessionPayload,
            },
            (resp) => {
              uploadBtn.disabled = false;
              if (chrome.runtime.lastError || !resp || !resp.ok) {
                renderStudentTicket(getSelectedStudent());
                showMsg((resp && resp.error) || 'Failed to save to CRM.', true);
                return;
              }
              chrome.storage.local.remove(['crmPortalScanSession'], () => {
                renderProgress(6, 0, 'Saved to CRM Portal File', '6 / 6');
                showMsg('Saved "' + (resp.fullName || 'Student') + '" (' + combinedFields.length + ' fields) to CRM!', false);
              });
            }
          );
        }
      );
    });
  });

  function scrapeCurrentFrameData() {
    const fields = [];
    const seen = new Set();
    function clean(s) {
      return String(s || '').replace(/\\s+/g, ' ').trim();
    }
    function getLabel(el) {
      if (el.id) {
        const lbl = document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
        if (lbl && clean(lbl.textContent)) return clean(lbl.textContent);
      }
      const wrap = el.closest('label');
      if (wrap && clean(wrap.textContent)) return clean(wrap.textContent);
      const td = el.closest('td');
      if (td && td.previousElementSibling && clean(td.previousElementSibling.textContent)) {
        return clean(td.previousElementSibling.textContent);
      }
      const formItem = el.closest('.el-form-item, .ant-form-item, .form-group, tr');
      if (formItem) {
        const lNode = formItem.querySelector('label, th, .el-form-item__label, .ant-form-item-label');
        if (lNode && clean(lNode.textContent)) return clean(lNode.textContent);
      }
      return clean(el.getAttribute('aria-label') || el.placeholder || el.name || el.id || 'Field');
    }

    const inputs = Array.from(document.querySelectorAll('input, select, textarea'));
    for (const el of inputs) {
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      const type = (el.type || '').toLowerCase();
      if (type === 'hidden' || type === 'password' || type === 'submit' || type === 'button' || type === 'file') continue;

      let val = '';
      if (type === 'radio' || type === 'checkbox') {
        if (!el.checked) continue;
        const wrap = el.closest('label');
        val = clean((wrap && wrap.textContent) || el.value || 'Checked');
      } else if (el.tagName === 'SELECT') {
        const opt = el.options && el.options[el.selectedIndex];
        val = clean((opt && opt.text) || el.value || '');
        if (/^please select|^choose|^--/i.test(val)) continue;
      } else {
        val = clean(el.value);
      }
      if (!val) continue;
      const lbl = getLabel(el).slice(0, 90);
      const key = lbl + '::' + val;
      if (seen.has(key)) continue;
      seen.add(key);
      fields.push({ label: lbl, name: clean(el.name || el.id), value: val });
    }

    const tables = [];
    for (const tbl of Array.from(document.querySelectorAll('table'))) {
      const rows = [];
      for (const tr of Array.from(tbl.querySelectorAll('tr'))) {
        const cells = Array.from(tr.querySelectorAll('th, td')).map((c) => clean(c.textContent)).filter(Boolean);
        if (cells.length >= 2) {
          rows.push(cells);
          if (cells.length === 2 || cells.length === 4) {
            for (let i = 0; i + 1 < cells.length; i += 2) {
              const l = cells[i].slice(0, 80);
              const v = cells[i + 1];
              if (l && v && v.length <= 220 && !seen.has(l + '::' + v)) {
                seen.add(l + '::' + v);
                fields.push({ label: l, name: '', value: v });
              }
            }
          }
        }
      }
      if (rows.length > 0) tables.push(rows);
    }

    return { title: document.title || '', url: window.location.href, fields, tables };
  }

  void initPopup();
})();
`.trim();
}

const BACKGROUND_JS = `
chrome.runtime.onInstalled.addListener(() => {
  try {
    chrome.tabs.query({ url: ['http://*/*', 'https://*/*'] }, (tabs) => {
      if (chrome.runtime.lastError || !Array.isArray(tabs)) return;
      for (const tab of tabs) {
        if (!tab.id) continue;
        try {
          chrome.scripting.executeScript(
            { target: { tabId: tab.id, allFrames: true }, files: ['content.js'] },
            () => {
              void chrome.runtime.lastError;
            }
          );
        } catch {}
      }
    });
  } catch {}
});

async function fetchCrmApi(apiOrigin, path, opts) {
  const method = (opts && opts.method) || 'GET';
  const headers = (opts && opts.headers) || {};
  const body = opts && opts.body ? opts.body : undefined;
  let directErrMsg = '';

  // 1. Direct extension fetch (works on localhost / direct domain / ais-pre public preview)
  try {
    const resp = await fetch(apiOrigin + path, { method, headers, body });
    const ct = resp.headers.get('content-type') || '';
    if (ct.includes('application/json')) {
      const data = await resp.json().catch(() => ({}));
      return { ok: resp.ok, status: resp.status, data };
    }
    directErrMsg = 'CRM returned non-JSON (' + resp.status + ')';
  } catch (err) {
    directErrMsg = err && err.message ? err.message : 'Failed to fetch';
  }

  // 2. Fallback: relay same-origin fetch through an open CRM tab / AI Studio iframe
  try {
    const tabs = await new Promise((resolve) => {
      chrome.tabs.query({}, (list) => resolve(Array.isArray(list) ? list : []));
    });
    const ranked = tabs
      .filter((t) => t && t.id && t.url && /^https?:/i.test(t.url))
      .sort((a, b) => {
        const score = (t) => {
          if (t.url.startsWith(apiOrigin)) return 4;
          if (t.title && t.title.includes('Student Application')) return 3;
          if (t.url.includes('aistudio.google.com') || t.url.includes('.run.app')) return 2;
          return 0;
        };
        return score(b) - score(a);
      })
      .filter((t) => {
        return (
          t.url.startsWith(apiOrigin) ||
          (t.title && t.title.includes('Student Application')) ||
          t.url.includes('aistudio.google.com') ||
          t.url.includes('.run.app')
        );
      });

    for (const tab of ranked) {
      await new Promise((resolve) => {
        try {
          chrome.scripting.executeScript(
            { target: { tabId: tab.id, allFrames: true }, files: ['content.js'] },
            () => {
              void chrome.runtime.lastError;
              resolve();
            }
          );
        } catch {
          resolve();
        }
      });

      const relayed = await new Promise((resolve) => {
        let done = false;
        const timer = setTimeout(() => {
          if (!done) {
            done = true;
            resolve(null);
          }
        }, 4500);
        chrome.tabs.sendMessage(
          tab.id,
          { type: 'CRM_TAB_PROXY_FETCH', apiOrigin, path, method, headers, body },
          (resp) => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            void chrome.runtime.lastError;
            resolve(resp && resp.handled ? resp : null);
          }
        );
      });

      if (relayed && relayed.handled) {
        return {
          ok: Boolean(relayed.ok),
          status: relayed.status || 0,
          data: relayed.data || { error: relayed.error || 'Tab relay failed' },
        };
      }
    }
  } catch {}

  return {
    ok: false,
    status: 0,
    data: { error: directErrMsg || 'Keep your CRM tab open once so UniApply can sync.' },
  };
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === 'CRM_FETCH_STUDENTS') {
    const { apiOrigin, token } = message;
    (async () => {
      try {
        const res = await fetchCrmApi(apiOrigin, '/api/extension/students', {
          headers: { Authorization: 'Bearer ' + token },
        });
        if (!res.ok) {
          sendResponse({
            ok: false,
            error: (res.data && res.data.error) || ('CRM rejected sync (' + res.status + ')'),
          });
          return;
        }
        sendResponse({ ok: true, students: (res.data && res.data.students) || [] });
      } catch (err) {
        sendResponse({ ok: false, error: err && err.message ? err.message : 'Network error' });
      }
    })();
    return true;
  }

  if (message?.type === 'CRM_FETCH_STUDENT_PROFILE') {
    const { apiOrigin, token, studentId } = message;
    (async () => {
      try {
        const res = await fetchCrmApi(apiOrigin, '/api/students/' + studentId + '/autofill-profile', {
          headers: { Authorization: 'Bearer ' + token },
        });
        if (!res.ok) {
          sendResponse({
            ok: false,
            error: (res.data && res.data.error) || ('Failed to load profile (' + res.status + ')'),
          });
          return;
        }
        sendResponse({ ok: true, profileData: res.data });
      } catch (err) {
        sendResponse({ ok: false, error: err && err.message ? err.message : 'Network error' });
      }
    })();
    return true;
  }

  if (message?.type === 'CRM_AI_MAP_FIELDS') {
    const { apiOrigin, token, studentId, pageTitle, pageUrl, pageIntent, fields } = message;
    (async () => {
      try {
        const res = await fetchCrmApi(apiOrigin, '/api/extension/map-fields', {
          method: 'POST',
          headers: {
            Authorization: 'Bearer ' + token,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ studentId, pageTitle, pageUrl, pageIntent, fields }),
        });
        if (!res.ok) {
          sendResponse({
            ok: false,
            error: (res.data && res.data.error) || ('AI mapping failed (' + res.status + ')'),
          });
          return;
        }
        sendResponse({
          ok: true,
          mappings: res.data && Array.isArray(res.data.mappings) ? res.data.mappings : [],
          skippedLowConfidenceKeys:
            res.data && Array.isArray(res.data.skippedLowConfidenceKeys)
              ? res.data.skippedLowConfidenceKeys
              : [],
          fromCacheCount: (res.data && Number(res.data.fromCacheCount)) || 0,
        });
      } catch (err) {
        sendResponse({ ok: false, error: err && err.message ? err.message : 'Network error' });
      }
    })();
    return true;
  }

  if (message?.type === 'CRM_FETCH_AUTOFILL') {
    const { apiOrigin, token, appId, studentId } = message;
    (async () => {
      try {
        const headers = { Authorization: 'Bearer ' + token };
        const [appRes, profRes] = await Promise.all([
          fetchCrmApi(apiOrigin, '/api/applications/' + appId, { headers }),
          fetchCrmApi(apiOrigin, '/api/students/' + studentId + '/autofill-profile', { headers }),
        ]);
        if (!appRes.ok || !profRes.ok) {
          sendResponse({ ok: false, error: 'Failed to fetch JSON autofill profile from CRM.' });
          return;
        }
        sendResponse({ ok: true, appData: appRes.data, profileData: profRes.data });
      } catch (err) {
        sendResponse({ ok: false, error: err && err.message ? err.message : 'Network error' });
      }
    })();
    return true;
  }

  if (message?.type === 'CRM_IMPORT_PORTAL_SCAN') {
    const { apiOrigin, token, session } = message;
    (async () => {
      try {
        const res = await fetchCrmApi(apiOrigin, '/api/extension/portal-import', {
          method: 'POST',
          headers: {
            Authorization: 'Bearer ' + token,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(session),
        });
        if (!res.ok) {
          sendResponse({
            ok: false,
            error: (res.data && res.data.error) || ('CRM rejected import (' + res.status + ')'),
          });
          return;
        }
        sendResponse({
          ok: true,
          studentId: res.data && res.data.studentId,
          fullName: res.data && res.data.fullName,
        });
      } catch (err) {
        sendResponse({ ok: false, error: err && err.message ? err.message : 'Network error' });
      }
    })();
    return true;
  }
});
`.trim();

const CONTENT_JS = `
(function () {
  const EXT_VERSION = '${EXTENSION_VERSION}';
  try {
    document.documentElement.dataset.crmExtensionReady = EXT_VERSION;
  } catch {}

  if (window.__crmContentBootstrapped === EXT_VERSION) {
    return;
  }
  window.__crmContentBootstrapped = EXT_VERSION;

  let activeAppData = null;
  let activeProfileData = null;
  let abortAutoFill = false;

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || !msg.type) return;
    if (msg.type === 'CRM_REQUEST_SYNC') {
      try {
        window.postMessage({ type: 'CRM_REQUEST_FRESH_CONFIG' }, window.location.origin);
      } catch {}
      return;
    }
    if (msg.type === 'CRM_TAB_PROXY_FETCH') {
      if (msg.apiOrigin && window.location.origin !== msg.apiOrigin) {
        return;
      }
      (async () => {
        try {
          const resp = await fetch(msg.path, {
            method: msg.method || 'GET',
            headers: msg.headers || {},
            body: msg.body || undefined,
            credentials: 'same-origin',
          });
          const ct = resp.headers.get('content-type') || '';
          const data = ct.includes('application/json')
            ? await resp.json().catch(() => ({}))
            : { error: 'Non-JSON response (' + resp.status + ')' };
          sendResponse({ handled: true, ok: resp.ok, status: resp.status, data });
        } catch (err) {
          sendResponse({
            handled: true,
            ok: false,
            status: 0,
            error: err && err.message ? err.message : 'Tab fetch failed',
          });
        }
      })();
      return true;
    }
    if (msg.type === 'CRM_STOP_AUTOFILL') {
      abortAutoFill = true;
      updateBadgeStatus('Stopped', false);
      sendResponse && sendResponse({ ok: true });
      return;
    }
    if (msg.type === 'CRM_RUN_PAGE_AUTOFILL') {
      void runSmartPortalAutoFill(msg).then((result) => {
        sendResponse && sendResponse(result);
      });
      return true;
    }
  });

  window.addEventListener('message', (event) => {
    if (event.data?.type === 'CRM_PING_EXTENSION') {
      try {
        document.documentElement.dataset.crmExtensionReady = EXT_VERSION;
      } catch {}
      try {
        window.postMessage({ type: 'CRM_EXTENSION_PONG', version: EXT_VERSION }, '*');
      } catch {}
      return;
    }

    if (event.data?.type === 'CRM_SYNC_CONFIG' && event.data.token && event.data.apiOrigin) {
      chrome.storage.local.set({
        crmPortalConfig: {
          apiOrigin: event.data.apiOrigin,
          token: event.data.token,
          updatedAt: Date.now(),
        },
      });
      return;
    }

    if (event.data?.type === 'CRM_TRIGGER_FILL_LOGIN' && event.data.appData) {
      const creds = event.data.appData.credentials || {};
      fillLoginForm(creds.username, creds.password, false);
      return;
    }

    if (event.data?.type === 'CRM_TRIGGER_FILL_FORM' && event.data.profileData) {
      void fillAllPortalFields(event.data.profileData, { forceRefill: true });
      return;
    }

    if (event.source !== window) return;

    if (event.data?.type === 'CRM_PREPARE_AUTOFILL' && event.data.payload) {
      const p = event.data.payload;
      const now = Date.now();
      const sessionObj = {
        expiresAt: now + 15 * 60 * 1000,
        targetHost: p.targetHost || '',
        appData: p.appData,
        profileData: p.profileData,
      };
      chrome.storage.local.get(['crmSessionsByAppId'], (existing) => {
        const byApp = Object.assign({}, (existing && existing.crmSessionsByAppId) || {});
        for (const k of Object.keys(byApp)) {
          if (!byApp[k] || byApp[k].expiresAt <= now) delete byApp[k];
        }
        if (p.appData && p.appData.applicationId) {
          byApp[String(p.appData.applicationId)] = sessionObj;
        }
        chrome.storage.local.set(
          {
            crmAutofillSession: sessionObj,
            crmSessionsByAppId: byApp,
          },
          () => {
            window.postMessage({ type: 'CRM_PREPARE_AUTOFILL_ACK', requestId: p.requestId }, '*');
          }
        );
      });
    }
  });

  function markControlFilled(el) {
    try {
      if (el && el.style) {
        el.style.outline = '2px solid #16a34a';
        el.style.outlineOffset = '1px';
      }
      if (el && el.dataset) {
        el.dataset.crmFilled = '1';
      }
    } catch {}
  }

  function markControlUncertain(el) {
    try {
      if (el && el.style) {
        el.style.outline = '2px dashed #d97706';
        el.style.outlineOffset = '1px';
      }
    } catch {}
  }

  function updateBadgeStatus(statusText, busy) {
    try {
      const lbl = document.getElementById('crm-autofill-status-lbl');
      if (lbl) lbl.textContent = statusText;
      const startBtn = document.getElementById('crm-autofill-start-btn');
      if (startBtn) startBtn.disabled = Boolean(busy);
    } catch {}
  }

  function setNativeInputValue(el, value) {
    if (!el || value == null) return false;
    const strVal = String(value);
    const proto =
      el.tagName === 'TEXTAREA'
        ? HTMLTextAreaElement.prototype
        : el.tagName === 'SELECT'
        ? HTMLSelectElement.prototype
        : HTMLInputElement.prototype;
    const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
    try {
      if (el.hasAttribute('readonly') && !el.disabled) {
        el.removeAttribute('readonly');
      }
      el.focus();
      el.click();
    } catch {}
    if (descriptor && descriptor.set) {
      descriptor.set.call(el, strVal);
    } else {
      el.value = strVal;
    }
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true }));
    el.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true }));
    el.dispatchEvent(new Event('blur', { bubbles: true }));
    markControlFilled(el);
    return true;
  }

  function isVisible(el) {
    if (!el || el.disabled) return false;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function cleanLabelText(raw) {
    return String(raw || '')
      .replace(/\\s+/g, ' ')
      .replace(/^[\\s*＊]+/, '')
      .replace(/[\\s:：]+$/, '')
      .trim();
  }

  function getCleanFieldLabel(el) {
    if (!el) return '';
    let baseLabel = '';
    if (el.id) {
      try {
        const lbl = document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
        if (lbl && cleanLabelText(lbl.textContent)) baseLabel = cleanLabelText(lbl.textContent);
      } catch {}
    }
    if (!baseLabel) {
      const td = el.closest ? el.closest('td') : null;
      if (td && td.previousElementSibling && cleanLabelText(td.previousElementSibling.textContent)) {
        baseLabel = cleanLabelText(td.previousElementSibling.textContent);
      }
      if (td && !baseLabel) {
        const tr = td.closest ? td.closest('tr') : null;
        const th = tr && tr.querySelector ? tr.querySelector('th') : null;
        if (th && cleanLabelText(th.textContent)) baseLabel = cleanLabelText(th.textContent);
      }
      if (td && baseLabel) {
        const siblingsInTd = Array.from(
          td.querySelectorAll('input:not([type="hidden"]), select, textarea')
        ).filter(isVisible);
        if (siblingsInTd.length > 1) {
          const suffix = cleanLabelText(el.placeholder || el.getAttribute('aria-label') || el.name || '');
          if (suffix && !baseLabel.toLowerCase().includes(suffix.toLowerCase())) {
            return baseLabel + ' — ' + suffix;
          }
          const idx = siblingsInTd.indexOf(el);
          if (idx >= 0) return baseLabel + (idx === 0 ? ' — From' : ' — To');
        }
      }
    }
    if (!baseLabel) {
      const formItem = el.closest ? el.closest('.el-form-item, .ant-form-item, .form-group, tr') : null;
      if (formItem) {
        const lblNode = formItem.querySelector('label, th, .el-form-item__label, .ant-form-item-label');
        if (lblNode && cleanLabelText(lblNode.textContent)) {
          baseLabel = cleanLabelText(lblNode.textContent);
        }
      }
    }
    if (!baseLabel) {
      const wrap = el.closest ? el.closest('label') : null;
      if (wrap && cleanLabelText(wrap.textContent)) baseLabel = cleanLabelText(wrap.textContent);
    }
    if (baseLabel) return baseLabel;
    return cleanLabelText(el.getAttribute('aria-label') || el.placeholder || el.name || el.id || '');
  }

  function getNearestSectionHeading(el) {
    try {
      let cur = el.closest ? el.closest('table, fieldset, section, form, .card, .panel') : el.parentElement;
      for (let d = 0; d < 4 && cur; d++) {
        const prev = cur.previousElementSibling;
        if (prev && cleanLabelText(prev.textContent) && cleanLabelText(prev.textContent).length <= 80) {
          return cleanLabelText(prev.textContent);
        }
        const h = cur.querySelector ? cur.querySelector('h1, h2, h3, h4, legend, .card-header, .section-title, th[colspan]') : null;
        if (h && !h.contains(el) && cleanLabelText(h.textContent) && cleanLabelText(h.textContent).length <= 80) {
          return cleanLabelText(h.textContent);
        }
        cur = cur.parentElement;
      }
    } catch {}
    return '';
  }

  function getOwnHintText(el) {
    const labelEl = el.id ? document.querySelector('label[for="' + CSS.escape(el.id) + '"]') : null;
    const wrappingLabel = el.closest('label');
    const prevText = el.previousElementSibling ? el.previousElementSibling.textContent || '' : '';
    const cleanLbl = getCleanFieldLabel(el);
    return (
      cleanLbl + ' ' +
      (el.name || '') + ' ' +
      (el.id || '') + ' ' +
      (el.placeholder || '') + ' ' +
      (el.getAttribute('aria-label') || '') + ' ' +
      (el.getAttribute('title') || '') + ' ' +
      (el.getAttribute('autocomplete') || '') + ' ' +
      (el.className || '') + ' ' +
      (labelEl?.textContent || '') + ' ' +
      (wrappingLabel?.textContent || '') + ' ' +
      prevText.slice(0, 60)
    ).toLowerCase();
  }

  function getFieldContainerHint(el) {
    let cur = el.parentElement;
    let best = '';
    const ownName = el.name || '';
    for (let depth = 0; depth < 3 && cur && cur !== document.body && cur.tagName !== 'FORM'; depth++) {
      const otherFields = Array.from(
        cur.querySelectorAll('input:not([type="hidden"]):not([type="submit"]):not([type="button"]), select, textarea')
      ).filter((node) => {
        if (node === el) return false;
        const nt = (node.type || '').toLowerCase();
        if ((nt === 'radio' || nt === 'checkbox') && ownName && node.name === ownName) return false;
        return true;
      });
      if (otherFields.length > 0) break;
      best = (cur.innerText || cur.textContent || '').slice(0, 120).toLowerCase();
      cur = cur.parentElement;
    }
    return (getOwnHintText(el) + ' ' + best).toLowerCase();
  }

  function isCaptchaLike(el) {
    const hint = getFieldContainerHint(el);
    return /verify|verification|captcha|vcode|checkcode|yzm|验证码|校验码|图形码/.test(hint);
  }

  function classifyPortalPage() {
    const titleTxt = ((document.title || '') + ' ' +
      Array.from(document.querySelectorAll('h1, h2, h3, .page-title, .panel-title'))
        .slice(0, 6)
        .map((n) => n.textContent || '')
        .join(' ')
    ).toLowerCase();

    const visibleInputs = Array.from(
      document.querySelectorAll('input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="file"]):not([type="image"]), select, textarea')
    ).filter(isVisible);
    const pwdInputs = visibleInputs.filter((el) => (el.type || '').toLowerCase() === 'password');
    const labelsJoined = visibleInputs.slice(0, 20).map((el) => getCleanFieldLabel(el).toLowerCase()).join(' | ');

    if (
      /add\\s*students?|create\\s*student|new\\s*student|添加学生|新增学生|注册账号/.test(titleTxt) ||
      (pwdInputs.length > 0 && /surname|family\\s*name|passport|country\\s*of\\s*citizenship/.test(labelsJoined))
    ) {
      return 'CREATE_STUDENT_ACCOUNT_PAGE';
    }

    if (
      pwdInputs.length === 0 &&
      visibleInputs.length <= 4 &&
      (/student\\s*list|application\\s*list|学生列表|申请列表/.test(titleTxt) ||
        (visibleInputs.some((el) => /search|keyword|query|搜索/.test(getOwnHintText(el))) &&
          Boolean(document.querySelector('table'))))
    ) {
      return 'SEARCH_OR_LIST_PAGE';
    }

    if (
      pwdInputs.length > 0 &&
      !/personal\\s*information|family\\s*name|given\\s*name|education\\s*experience|基本信息|个人资料/.test(titleTxt + ' ' + labelsJoined)
    ) {
      return 'LOGIN_PAGE';
    }

    return 'APPLICATION_FORM_PAGE';
  }

  function findCaptchaInput(scope, pwdInput, allInputs) {
    const pwdIdx = allInputs.indexOf(pwdInput);
    const candidates = allInputs.filter((el) => el !== pwdInput && el.type !== 'password');
    const afterPwd = pwdIdx >= 0 ? candidates.filter((el) => allInputs.indexOf(el) > pwdIdx) : candidates;
    const matchAfter = afterPwd.find((el) => isCaptchaLike(el));
    if (matchAfter) return matchAfter;
    return candidates.find((el) => isCaptchaLike(el)) || null;
  }

  function findSubmitButton(scope, pwdInput) {
    const form = pwdInput.closest('form') || scope;
    const buttons = Array.from(
      form.querySelectorAll('button, input[type="submit"], input[type="button"], a[role="button"], a.login-btn, a.btn-login, .login-btn, .btn-login, input[value*="Log"], input[value*="登"]')
    ).filter(isVisible);

    const submitTyped = buttons.find((b) => (b.type || '').toLowerCase() === 'submit');
    if (submitTyped) return submitTyped;

    return buttons.find((b) => {
      const txt = ((b.textContent || '') + ' ' + (b.value || '') + ' ' + (b.id || '') + ' ' + (b.className || '')).toLowerCase();
      if (/register|forgot|reset|cancel|back|clear|create|注册|忘记/.test(txt)) return false;
      return /sign\\s*in|log\\s*in|login|submit|enter|登录|登\\s*录/.test(txt);
    }) || null;
  }

  function fillLoginForm(username, password, allowAutoSubmit) {
    if (classifyPortalPage() !== 'LOGIN_PAGE') {
      return { filled: false, hasCaptcha: false };
    }

    const allInputs = Array.from(
      document.querySelectorAll('input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="checkbox"]):not([type="radio"]):not([type="file"]):not([type="image"])')
    ).filter(isVisible);

    let pwdInputs = Array.from(document.querySelectorAll('input[type="password"]')).filter(isVisible);
    if (pwdInputs.length === 0) {
      pwdInputs = allInputs.filter((inp) => {
        const hint = getFieldContainerHint(inp);
        if (/passport|护照|search|搜索/.test(hint)) return false;
        return /\\b(?:password|passwd|pwd)\\b|登录密码|用户密码/.test(hint);
      });
    }
    if (pwdInputs.length === 0) return { filled: false, hasCaptcha: false };

    const pwdInput = pwdInputs[0];
    const formScope = pwdInput.closest('form') || document;
    const pwdIdx = allInputs.indexOf(pwdInput);
    let userInput = null;

    userInput = allInputs.find((inp) => {
      if (inp === pwdInput || inp.type === 'password') return false;
      if (isCaptchaLike(inp)) return false;
      const hint = getFieldContainerHint(inp);
      if (/passport|surname|given|family|search|搜索|护照/.test(hint)) return false;
      return /\\b(?:user|username|email|account|login|uname|phone|mobile)\\b|账号|邮箱|用户名|手机/.test(hint);
    }) || null;

    if (!userInput) {
      for (let i = pwdIdx - 1; i >= 0; i--) {
        const candidate = allInputs[i];
        const type = (candidate.type || 'text').toLowerCase();
        const hint = getOwnHintText(candidate);
        if (
          (type === 'text' || type === 'email' || type === 'tel' || type === '') &&
          !isCaptchaLike(candidate) &&
          !/search|搜索|passport|护照|surname|given|family/.test(hint)
        ) {
          userInput = candidate;
          break;
        }
      }
    }

    let filledAny = false;
    if (userInput && username) {
      setNativeInputValue(userInput, username);
      filledAny = true;
    }
    if (pwdInput && password) {
      setNativeInputValue(pwdInput, password);
      filledAny = true;
    }

    const captchaInput = findCaptchaInput(formScope, pwdInput, allInputs);
    if (filledAny) {
      if (captchaInput) {
        try {
          captchaInput.focus();
        } catch {}
      } else if (allowAutoSubmit && username && password && !pwdInput.dataset.crmSubmitted) {
        pwdInput.dataset.crmSubmitted = '1';
        const btn = findSubmitButton(formScope, pwdInput);
        if (btn) {
          setTimeout(() => {
            try {
              btn.click();
            } catch {}
          }, 300);
        }
      }
    }

    return { filled: filledAny, hasCaptcha: Boolean(captchaInput) };
  }

  const DEMONYM_TO_COUNTRY = {
    pakistani: 'pakistan',
    bangladeshi: 'bangladesh',
    afghan: 'afghanistan',
    iranian: 'iran',
    emirati: 'united arab emirates',
    saudi: 'saudi arabia',
    egyptian: 'egypt',
    yemeni: 'yemen',
    moroccan: 'morocco',
    sudanese: 'sudan',
    libyan: 'libya',
    nigerian: 'nigeria',
    ethiopian: 'ethiopia',
    kenyan: 'kenya',
    tanzanian: 'tanzania',
    ghanaian: 'ghana',
    zambian: 'zambia',
    zimbabwean: 'zimbabwe',
    indian: 'india',
    nepalese: 'nepal',
    nepali: 'nepal',
    indonesian: 'indonesia',
    malaysian: 'malaysia',
    russian: 'russia',
    turkish: 'turkey',
    uzbek: 'uzbekistan',
    kazakh: 'kazakhstan',
    vietnamese: 'vietnam',
    thai: 'thailand',
    chinese: 'china',
  };

  const VALUE_SYNONYM_GROUPS = [
    ['male', 'man', 'mr', '男', '男性'],
    ['female', 'woman', 'ms', 'mrs', 'miss', '女', '女性'],
    ['single', 'unmarried', 'never married', '未婚', '单身'],
    ['married', '已婚'],
    ['divorced', '离异', '离婚'],
    ['widowed', '丧偶'],
    ['ordinary passport', 'ordinary', 'normal passport', 'regular passport', 'private passport', '普通护照', '因私普通护照'],
    ['father', 'dad', '父亲', '父', '爸爸'],
    ['mother', 'mom', '母亲', '母', '妈妈'],
    ['spouse', 'husband', 'wife', '配偶', '丈夫', '妻子'],
    ['brother', 'elder brother', 'younger brother', '兄弟', '哥哥', '弟弟'],
    ['sister', 'elder sister', 'younger sister', '姐妹', '姐姐', '妹妹'],
    ['son', '儿子'],
    ['daughter', '女儿'],
    ['senior high', 'high school', 'senior middle school', 'high school graduate', 'secondary school', 'secondary', '高中', '高级中学', '高中毕业'],
    ['junior high', 'junior middle school', 'middle school', '初中', '初级中学'],
    ['bachelor', 'undergraduate', '本科', '学士', '大学本科'],
    ['master', 'postgraduate', 'graduate', '硕士'],
    ['doctor', 'phd', 'doctoral', '博士'],
    ['associate', 'diploma', 'college', '专科', '大专'],
    ['student', 'full time student', '学生', '在校学生'],
    ['yes', 'true', 'graduated', '是', '已毕业', '有'],
    ['no', 'false', 'none', 'healthy', 'good', '否', '未毕业', '无', '健康'],
    ['islam', 'islamism', 'muslim', '伊斯兰教', '穆斯林'],
    ['christian', 'christianity', '基督教'],
    ['buddhist', 'buddhism', '佛教'],
    ['hindu', 'hinduism', '印度教'],
  ];

  function normOptionToken(s) {
    const tok = String(s || '').toLowerCase().replace(/[^a-z0-9\\u4e00-\\u9fff]+/g, ' ').trim();
    return DEMONYM_TO_COUNTRY[tok] || tok;
  }

  function matchOptionByTextOrValue(candidates, rawValue) {
    const strVal = String(rawValue || '').trim();
    if (!strVal || !candidates || candidates.length === 0) return null;
    const target = normOptionToken(strVal);
    if (!target) return null;

    let matched = candidates.find((c) => {
      const ov = normOptionToken(c.value);
      const ot = normOptionToken(c.text);
      return (ov && ov === target) || (ot && ot === target);
    });
    if (matched) return matched;

    const group = VALUE_SYNONYM_GROUPS.find((g) =>
      g.some((alias) => target === alias || target.split(' ').includes(alias) || (/^[\\u4e00-\\u9fff]+$/.test(alias) && target.includes(alias)))
    );
    if (group) {
      matched = candidates.find((c) => {
        const ov = normOptionToken(c.value);
        const ot = normOptionToken(c.text);
        if (/^(?:please\\s*select|select|choose|请选择|--|$)/.test(ot) && !ov) return false;
        return group.some((alias) => ov === alias || ot === alias || ot.split(' ').includes(alias) || (/^[\\u4e00-\\u9fff]+$/.test(alias) && ot.includes(alias)));
      });
      if (matched) return matched;
    }

    return candidates.find((c) => {
      const ot = normOptionToken(c.text);
      if (!ot || /^(?:please\\s*select|select|choose|请选择)$/.test(ot)) return false;
      return ot.includes(target) || (target.length >= 3 && target.includes(ot));
    }) || null;
  }

  function setSelectValue(selectEl, rawValue) {
    if (!selectEl || rawValue == null) return false;
    const options = Array.from(selectEl.options || []).filter((opt) => !opt.disabled);
    if (options.length === 0) return false;
    const candidates = options.map((opt) => ({
      opt,
      value: String(opt.value || ''),
      text: String(opt.textContent || opt.text || ''),
    }));
    const hit = matchOptionByTextOrValue(candidates, rawValue);
    if (!hit) return false;
    return setNativeInputValue(selectEl, hit.opt.value);
  }

  async function setCustomDropdownValue(containerEl, rawValue) {
    if (!containerEl || !rawValue) return false;
    const trigger =
      containerEl.querySelector('.el-input__inner, .el-select__selected-item, .ant-select-selector, .layui-select-title input, [role="combobox"], input') ||
      containerEl;
    if (!trigger) return false;
    try {
      trigger.click();
    } catch {
      return false;
    }
    await new Promise((r) => setTimeout(r, 120));

    const optionNodes = Array.from(
      document.querySelectorAll(
        '.el-select-dropdown__item, .ant-select-item-option, .layui-form-select dl dd, [role="listbox"] [role="option"]'
      )
    ).filter(isVisible);

    if (optionNodes.length === 0) return false;
    const candidates = optionNodes.map((node) => ({
      node,
      value: node.getAttribute('data-value') || node.getAttribute('lay-value') || '',
      text: (node.textContent || '').replace(/\\s+/g, ' ').trim(),
    }));
    const hit = matchOptionByTextOrValue(candidates, rawValue);
    if (!hit) {
      try {
        document.body && document.body.click();
      } catch {}
      return false;
    }
    try {
      hit.node.click();
      return true;
    } catch {
      return false;
    }
  }

  function setRadioOrCheckboxGroup(inputs, rawValue) {
    if (!Array.isArray(inputs) || inputs.length === 0 || !rawValue) return false;
    const candidates = inputs.map((inp) => {
      const wrap = inp.closest ? inp.closest('label') : null;
      const forLbl = inp.id ? document.querySelector('label[for="' + CSS.escape(inp.id) + '"]') : null;
      const nextText = inp.nextSibling && inp.nextSibling.nodeType === 3 ? inp.nextSibling.textContent : '';
      const text = ((wrap && wrap.textContent) || (forLbl && forLbl.textContent) || nextText || inp.value || '').replace(/\\s+/g, ' ').trim();
      return { inp, value: String(inp.value || ''), text };
    });
    const hit = matchOptionByTextOrValue(candidates, rawValue);
    if (!hit) return false;
    if (!hit.inp.checked) {
      try {
        hit.inp.click();
      } catch {}
      hit.inp.checked = true;
      hit.inp.dispatchEvent(new Event('change', { bubbles: true }));
      hit.inp.dispatchEvent(new Event('input', { bubbles: true }));
    }
    return true;
  }

  function formatValueForControl(el, rawValue) {
    const strVal = String(rawValue == null ? '' : rawValue).trim();
    if (!strVal) return '';
    const type = (el.type || '').toLowerCase();
    if (type === 'month') {
      const m = strVal.match(/(\\d{4})[-./](\\d{1,2})/);
      if (m) return m[1] + '-' + m[2].padStart(2, '0');
    }
    if (type === 'date') {
      const d = strVal.match(/(\\d{4})[-./](\\d{1,2})[-./](\\d{1,2})/);
      if (d) return d[1] + '-' + d[2].padStart(2, '0') + '-' + d[3].padStart(2, '0');
      const ym = strVal.match(/^(\\d{4})[-./](\\d{1,2})$/);
      if (ym) return ym[1] + '-' + ym[2].padStart(2, '0') + '-01';
    }
    if (type === 'number') {
      const num = strVal.match(/-?\\d+(?:\\.\\d+)?/);
      if (num) return num[0];
    }
    return strVal;
  }

  function parseDurationRange(rawDuration) {
    const raw = String(rawDuration || '').trim();
    if (!raw) return { startDate: '', endDate: '', fullDuration: '' };
    const normDate = (tok) => {
      const full = tok.match(/(\\d{4})\\s*[-./年]\\s*(\\d{1,2})(?:\\s*[-./月]\\s*(\\d{1,2}))?/);
      if (full) {
        const y = full[1];
        const m = full[2].padStart(2, '0');
        const d = full[3] ? full[3].padStart(2, '0') : '01';
        return y + '-' + m + '-' + d;
      }
      const yr = tok.match(/^\\d{4}$/);
      return yr ? yr[0] + '-09-01' : tok.trim();
    };
    const parts = raw.split(/\\s+(?:to|until|through|and)\\s+|\\s*[~～至—–]+\\s*|\\s+-\\s+/i).filter(Boolean);
    if (parts.length >= 2) {
      return {
        startDate: normDate(parts[0]),
        endDate: /present|now|current|至今/i.test(parts[1]) ? '' : normDate(parts[1]),
        fullDuration: raw,
      };
    }
    const tokens = raw.match(/\\d{4}[-./年]\\d{1,2}(?:[-./月]\\d{1,2})?/g) || [];
    if (tokens.length >= 2) {
      return {
        startDate: normDate(tokens[0]),
        endDate: normDate(tokens[1]),
        fullDuration: raw,
      };
    }
    return { startDate: tokens[0] ? normDate(tokens[0]) : '', endDate: '', fullDuration: raw };
  }

  function computeAgeFromDob(dob) {
    const m = String(dob || '').match(/(\\d{4})[-./](\\d{1,2})[-./](\\d{1,2})/);
    if (!m) return '';
    const birthYear = Number(m[1]);
    const birthMonth = Number(m[2]);
    const birthDay = Number(m[3]);
    if (!Number.isFinite(birthYear) || birthYear < 1900 || birthYear > 2025) return '';
    const now = new Date();
    let age = now.getFullYear() - birthYear;
    if (now.getMonth() + 1 < birthMonth || (now.getMonth() + 1 === birthMonth && now.getDate() < birthDay)) {
      age -= 1;
    }
    return age > 0 && age < 120 ? String(age) : '';
  }

  function isPortalDefaultTodayDate(el) {
    if (!el || el.tagName === 'SELECT') return false;
    const v = String(el.value || '').trim();
    if (!v) return false;
    const now = new Date();
    const yyyy = String(now.getFullYear());
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const dd = String(now.getDate()).padStart(2, '0');
    const todayIso = yyyy + '-' + mm + '-' + dd;
    const todaySlash = yyyy + '/' + mm + '/' + dd;
    if (v !== todayIso && v !== todaySlash) return false;
    const lbl = getCleanFieldLabel(el).toLowerCase();
    if (/today|application\\s*date|sign\\s*date|填表日期/.test(lbl)) return false;
    return true;
  }

  function isAccidentalCredentialValue(el, creds) {
    if (!el || !creds) return false;
    const v = String(el.value || '').trim();
    if (!v) return false;
    const vl = v.toLowerCase();
    return (
      (creds.username && vl === String(creds.username).trim().toLowerCase()) ||
      (creds.password && v === creds.password)
    );
  }

  function isControlBlank(el, creds) {
    if (!el) return false;
    if (el.tagName === 'SELECT') {
      const val = String(el.value || '').trim();
      if (!val) return true;
      const opt = el.options && el.options[el.selectedIndex];
      const txt = String(opt ? opt.textContent || opt.text : '').trim();
      return /^(?:please\\s*select|select|choose|\\.+please\\s*select\\.+|请选择|--)$/i.test(txt);
    }
    const raw = String(el.value || '').trim();
    if (!raw) return true;
    if (isPortalDefaultTodayDate(el)) return true;
    if (creds && isAccidentalCredentialValue(el, creds)) return true;
    return false;
  }

  function extractDynamicSectionItems(profile) {
    if (!profile || typeof profile !== 'object') {
      return { family: [], education: [], work: [] };
    }

    const rawFamily = Array.isArray(profile.familyMembers)
      ? profile.familyMembers
      : Array.isArray(profile.parents?.familyMembers)
      ? profile.parents.familyMembers
      : [
          profile.parents?.father ? Object.assign({ relation: 'FATHER' }, profile.parents.father) : null,
          profile.parents?.mother ? Object.assign({ relation: 'MOTHER' }, profile.parents.mother) : null,
        ].filter(Boolean);

    const family = rawFamily
      .filter((fm) => {
        if (!fm || typeof fm !== 'object') return false;
        return Boolean(
          String(fm.name || '').trim() ||
            String(fm.occupation || '').trim() ||
            String(fm.organization || '').trim() ||
            String(fm.idOrPassportNumber || '').trim() ||
            String(fm.dateOfBirth || '').trim()
        );
      })
      .map((fm) => ({
        relation: String(fm.relation || '').trim(),
        name: String(fm.name || '').trim(),
        age: String(fm.age || '').trim() || computeAgeFromDob(fm.dateOfBirth),
        dateOfBirth: String(fm.dateOfBirth || '').trim(),
        occupation: String(fm.occupation || '').trim(),
        organization: String(fm.organization || '').trim(),
        phone: String(fm.phone || '').trim(),
        email: String(fm.email || '').trim(),
        address: String(fm.address || '').trim(),
        nationality: String(fm.nationality || '').trim(),
        idOrPassportNumber: String(fm.idOrPassportNumber || '').trim(),
      }));

    const rawEduList = Array.isArray(profile.education?.history)
      ? profile.education.history
      : Array.isArray(profile.educationHistory)
      ? profile.educationHistory
      : profile.education &&
        (String(profile.education.institutionName || '').trim() ||
          String(profile.education.subjectMajor || '').trim() ||
          String(profile.education.duration || '').trim())
      ? [
          {
            universityName: profile.education.institutionName || '',
            major: profile.education.subjectMajor || '',
            studyDuration: profile.education.duration || '',
          },
        ]
      : [];

    const education = rawEduList
      .filter((edu) => {
        if (!edu || typeof edu !== 'object') return false;
        return Boolean(
          String(edu.universityName || edu.school || '').trim() ||
            String(edu.major || edu.subject || '').trim() ||
            String(edu.studyDuration || edu.duration || '').trim()
        );
      })
      .map((edu) => {
        const durationStr = String(edu.studyDuration || edu.duration || '').trim();
        const parsedRange = parseDurationRange(durationStr);
        return {
          universityName: String(edu.universityName || edu.school || '').trim(),
          major: String(edu.major || edu.subject || '').trim(),
          studyDuration: durationStr,
          startDate: String(edu.startDate || '').trim() || parsedRange.startDate,
          endDate: String(edu.endDate || '').trim() || parsedRange.endDate,
          educationStatus: String(edu.educationStatus || edu.level || '').trim(),
          diplomaReceived: String(edu.diplomaReceived || edu.diploma || '').trim(),
        };
      });

    const rawWork = Array.isArray(profile.workExperience) ? profile.workExperience : [];
    const work = rawWork
      .filter((w) => {
        if (!w || typeof w !== 'object') return false;
        return Boolean(
          String(w.company || w.organization || '').trim() ||
            String(w.workEngaged || w.position || '').trim() ||
            String(w.duration || '').trim() ||
            String(w.achievements || '').trim()
        );
      })
      .map((w) => {
        const durationStr = String(w.duration || '').trim();
        const parsedRange = parseDurationRange(durationStr);
        return {
          duration: durationStr,
          startDate: String(w.startDate || '').trim() || parsedRange.startDate,
          endDate: String(w.endDate || '').trim() || parsedRange.endDate,
          company: String(w.company || w.organization || '').trim(),
          position: String(w.position || w.workEngaged || '').trim(),
          workEngaged: String(w.workEngaged || w.position || '').trim(),
          achievements: String(w.achievements || '').trim(),
        };
      });

    return { family, education, work };
  }

  const SECTION_PATTERNS = [
    {
      type: 'family',
      regex: /(?:family\\s*(?:member|members|background|info|information|relation|relations|status)|relatives?|parents?\\s*(?:info|information)?|主要家庭成员|家庭主要成员|家庭成员|家庭情况|亲属情况)/i,
      exclude: /emergency|urgent|紧急/i,
    },
    {
      type: 'education',
      regex: /(?:education(?:al)?\\s*(?:background|experience|history|info|information)|academic\\s*(?:background|experience|history)|learning\\s*experience|study\\s*experience|教育背景|教育经历|学习经历|学历情况)/i,
      exclude: null,
    },
    {
      type: 'work',
      regex: /(?:work(?:ing)?\\s*(?:experience|history|background)|employment\\s*(?:history|experience)|job\\s*history|职业经历|工作经历|工作经验)/i,
      exclude: null,
    },
  ];

  const ADD_BTN_POSITIVE =
    /^(?:\\+\\s*)?(?:add(?:\\s*(?:more|row|new|entry|record|member|experience|education|family|one|another))?|new\\s*(?:row|entry|record)|append|insert|添加|新增|增加|加一行|\\+)$|\\b(?:add\\s+(?:row|more|member|family|education|experience|record|entry)|添加(?:一行|记录|成员|经历)|新增(?:一行|记录|成员|经历))\\b/i;
  const ADD_BTN_NEGATIVE =
    /delete|remove|del\\b|clear|cancel|reset|submit|save|next|prev|back|upload|search|删除|移除|清空|取消|提交|保存|下一步|上一步|上传/i;

  function isSectionButtonAdd(btn) {
    if (!btn || !isVisible(btn)) return false;
    if (btn.tagName === 'A') {
      const href = String(btn.getAttribute('href') || '').trim();
      if (href && !href.startsWith('#') && !href.toLowerCase().startsWith('javascript:')) {
        return false;
      }
    }
    const label = (
      (btn.textContent || '') + ' ' +
      (btn.value || '') + ' ' +
      (btn.getAttribute('aria-label') || '') + ' ' +
      (btn.getAttribute('title') || '')
    )
      .replace(/\\s+/g, ' ')
      .trim();
    if (!label || label.length > 50) return false;
    if (ADD_BTN_NEGATIVE.test(label)) return false;
    return ADD_BTN_POSITIVE.test(label);
  }

  function queryScopeElements(scope, selector) {
    const seen = new Set();
    const out = [];
    for (const root of scope.containers) {
      if (!root || !root.isConnected) continue;
      if (root.matches && root.matches(selector) && !seen.has(root)) {
        seen.add(root);
        out.push(root);
      }
      const matches = root.querySelectorAll ? root.querySelectorAll(selector) : [];
      for (const node of matches) {
        if (!seen.has(node)) {
          seen.add(node);
          out.push(node);
        }
      }
    }
    return out;
  }

  function findSectionAddButton(scope) {
    const candidates = queryScopeElements(
      scope,
      'button, a, input[type="button"], input[type="submit"], [role="button"]'
    );
    return candidates.find((el) => isSectionButtonAdd(el)) || null;
  }

  function getVisibleControlsIn(container) {
    if (!container || !container.querySelectorAll) return [];
    return Array.from(container.querySelectorAll('input, select, textarea')).filter((el) => {
      if (!isVisible(el)) return false;
      const t = (el.type || '').toLowerCase();
      return t !== 'hidden' && t !== 'submit' && t !== 'button' && t !== 'file' && t !== 'image' && t !== 'reset';
    });
  }

  function findDynamicSectionScopes() {
    if (!document.body) return [];
    const candidateNodes = Array.from(
      document.body.querySelectorAll(
        'h1, h2, h3, h4, h5, h6, legend, caption, dt, strong, b, label, [class*="title"], [class*="header"], [class*="head"], div, p, span, th'
      )
    );

    const matchedHeadings = [];
    for (const el of candidateNodes) {
      if (!isVisible(el)) continue;
      if (el.closest('input, select, textarea, button')) continue;
      if (el.tagName === 'TH' && Number(el.getAttribute('colspan') || '1') < 3) continue;
      const txt = (el.textContent || '').replace(/\\s+/g, ' ').trim();
      if (!txt || txt.length > 90) continue;

      let matchedType = null;
      for (const def of SECTION_PATTERNS) {
        if (def.regex.test(txt) && (!def.exclude || !def.exclude.test(txt))) {
          matchedType = def.type;
          break;
        }
      }
      if (!matchedType) continue;

      const hasMoreSpecificChild = Array.from(el.querySelectorAll('*')).some((ch) => {
        const chTxt = (ch.textContent || '').replace(/\\s+/g, ' ').trim();
        if (!chTxt || chTxt.length > 90) return false;
        const def = SECTION_PATTERNS.find((d) => d.type === matchedType);
        return Boolean(def && def.regex.test(chTxt) && (!def.exclude || !def.exclude.test(chTxt)));
      });
      if (hasMoreSpecificChild) continue;

      matchedHeadings.push({ type: matchedType, el });
    }

    const dedupHeadings = [];
    for (const item of matchedHeadings) {
      const duplicate = dedupHeadings.some(
        (prev) => prev.type === item.type && (prev.el.contains(item.el) || item.el.contains(prev.el))
      );
      if (!duplicate) dedupHeadings.push(item);
    }

    const allHeadingEls = dedupHeadings.map((h) => h.el);
    const countHeadingsInside = (root) =>
      dedupHeadings.filter((h) => root.contains(h.el)).length;

    const scopes = [];
    for (let idx = 0; idx < dedupHeadings.length; idx++) {
      const h = dedupHeadings[idx];
      let bestRoot = null;
      let cur = h.el.parentElement;
      for (let depth = 0; depth < 6 && cur && cur !== document.body && cur !== document.documentElement; depth++) {
        if (countHeadingsInside(cur) > 1) break;
        const hasAdd = Array.from(
          cur.querySelectorAll('button, a, input[type="button"], [role="button"]')
        ).some((b) => isSectionButtonAdd(b));
        const hasControls = getVisibleControlsIn(cur).length > 0 || Boolean(cur.querySelector('table'));
        if (hasAdd || hasControls) {
          bestRoot = cur;
        }
        cur = cur.parentElement;
      }

      if (bestRoot) {
        scopes.push({ type: h.type, headingEl: h.el, markerEl: bestRoot, containers: [bestRoot] });
        continue;
      }

      const parent = h.el.parentElement;
      if (!parent) continue;
      const children = Array.from(parent.children);
      const startIdx = children.findIndex((ch) => ch === h.el || ch.contains(h.el));
      if (startIdx < 0) continue;
      const slice = [];
      for (let s = startIdx + 1; s < children.length; s++) {
        const sib = children[s];
        const hitsNextHeading = allHeadingEls.some((other) => other !== h.el && (sib === other || sib.contains(other)));
        if (hitsNextHeading) break;
        slice.push(sib);
      }
      if (slice.length > 0) {
        scopes.push({ type: h.type, headingEl: h.el, markerEl: h.el, containers: slice });
      }
    }

    return scopes;
  }

  function getSectionRows(scope) {
    const tables = queryScopeElements(scope, 'table').filter(
      (tbl) => getVisibleControlsIn(tbl).length > 0
    );
    if (tables.length > 0) {
      const primaryTable = tables[0];
      const tbodies = Array.from(primaryTable.querySelectorAll('tbody')).filter(
        (tb) => getVisibleControlsIn(tb).length > 0
      );
      if (tbodies.length > 1) {
        return tbodies;
      }
      const trs = Array.from(primaryTable.querySelectorAll('tr')).filter((tr) => {
        if (tr.closest('thead')) return false;
        return getVisibleControlsIn(tr).length > 0;
      });
      if (trs.length > 0) return trs;
    }

    const controls = queryScopeElements(scope, 'input, select, textarea').filter((el) => {
      if (!isVisible(el)) return false;
      const t = (el.type || '').toLowerCase();
      return t !== 'hidden' && t !== 'submit' && t !== 'button' && t !== 'file' && t !== 'image' && t !== 'reset';
    });
    if (controls.length === 0) return [];

    const explicitRows = [];
    const seenExplicit = new Set();
    for (const ctrl of controls) {
      const rowNode = ctrl.closest(
        '[data-row], [data-index], fieldset, .el-row, .ant-row, .form-row, .row-item, .item-row, [class*="family-row"], [class*="edu-row"], [class*="work-row"], [class*="-item"]'
      );
      if (
        rowNode &&
        scope.containers.some((c) => c === rowNode || c.contains(rowNode)) &&
        rowNode !== scope.markerEl &&
        getVisibleControlsIn(rowNode).length >= 2 &&
        !seenExplicit.has(rowNode)
      ) {
        seenExplicit.add(rowNode);
        explicitRows.push(rowNode);
      }
    }
    if (explicitRows.length > 0) return explicitRows;

    let listParent = null;
    for (const container of scope.containers) {
      if (getVisibleControlsIn(container).length > 0) {
        listParent = container;
        break;
      }
    }
    if (!listParent) return [];

    for (let depth = 0; depth < 6; depth++) {
      const controlChildren = Array.from(listParent.children || []).filter(
        (ch) => ch !== scope.headingEl && !isSectionButtonAdd(ch) && getVisibleControlsIn(ch).length > 0
      );
      if (controlChildren.length > 1) {
        const multiFieldChildren = controlChildren.filter((ch) => getVisibleControlsIn(ch).length >= 2);
        if (multiFieldChildren.length > 0) return multiFieldChildren;
        return [listParent];
      }
      if (controlChildren.length === 1) {
        const only = controlChildren[0];
        const grandControlChildren = Array.from(only.children || []).filter(
          (ch) => !isSectionButtonAdd(ch) && getVisibleControlsIn(ch).length > 0
        );
        if (grandControlChildren.length > 1 && grandControlChildren.every((gc) => getVisibleControlsIn(gc).length === 1)) {
          return [only];
        }
        listParent = only;
      } else {
        break;
      }
    }

    return [listParent];
  }

  function waitForNewRow(scope, beforeRowsSet, targetIdx, timeoutMs) {
    return new Promise((resolve) => {
      const start = Date.now();
      let settled = false;
      let observer = null;
      let pollId = null;

      const check = () => {
        const currentRows = getSectionRows(scope);
        const added = currentRows.find((r) => !beforeRowsSet.has(r));
        if (added) return added;
        if (currentRows.length > beforeRowsSet.size && currentRows[targetIdx]) {
          return currentRows[targetIdx];
        }
        return null;
      };

      const finish = (row) => {
        if (settled) return;
        settled = true;
        if (observer) {
          try {
            observer.disconnect();
          } catch {}
        }
        if (pollId) clearInterval(pollId);
        if (row) {
          setTimeout(() => resolve(row), 60);
        } else {
          resolve(null);
        }
      };

      const immediate = check();
      if (immediate) {
        finish(immediate);
        return;
      }

      const observeTarget = scope.markerEl?.parentElement || document.body;
      if (typeof MutationObserver !== 'undefined' && observeTarget) {
        observer = new MutationObserver(() => {
          const found = check();
          if (found) finish(found);
        });
        observer.observe(observeTarget, { childList: true, subtree: true });
      }

      pollId = setInterval(() => {
        const found = check();
        if (found) {
          finish(found);
          return;
        }
        if (Date.now() - start >= (timeoutMs || 1500)) {
          finish(null);
        }
      }, 60);
    });
  }

  function getTableColumnHeaderHint(el, rowEl) {
    const td = el.closest ? el.closest('td') : null;
    const tr = td && td.closest ? td.closest('tr') : null;
    const tbl = tr && tr.closest ? tr.closest('table') : null;
    if (!td || !tr || !tbl || typeof td.cellIndex !== 'number') return '';

    const colIdx = td.cellIndex;
    const headerRows = Array.from(tbl.querySelectorAll('thead tr'));
    let headerRow = headerRows.length > 0 ? headerRows[headerRows.length - 1] : null;
    if (!headerRow) {
      const allRows = Array.from(tbl.querySelectorAll('tr'));
      headerRow = allRows.find((r) => r !== tr && r.querySelectorAll('th').length > 0) || null;
    }
    if (!headerRow) return '';
    const cells = Array.from(headerRow.children || []);
    const headerCell = cells[colIdx];
    if (headerCell) {
      return (headerCell.textContent || '').replace(/\\s+/g, ' ').trim();
    }
    return '';
  }

  function getScopedFieldHint(el, rowEl) {
    const parts = [
      el.name || '',
      el.id || '',
      el.placeholder || '',
      el.getAttribute('aria-label') || '',
      el.getAttribute('title') || '',
      el.className || '',
    ];

    if (el.id && rowEl.querySelector) {
      try {
        const lbl = rowEl.querySelector('label[for="' + CSS.escape(el.id) + '"]');
        if (lbl) parts.push(lbl.textContent || '');
      } catch {}
    }

    const wrapLbl = el.closest ? el.closest('label') : null;
    if (wrapLbl && rowEl.contains(wrapLbl)) {
      parts.push(wrapLbl.textContent || '');
    }

    const fieldGroup = el.closest ? el.closest('.el-form-item, .ant-form-item, .form-group, .field, td') : null;
    if (fieldGroup && rowEl.contains(fieldGroup)) {
      const lblNode = fieldGroup.querySelector('label, .el-form-item__label, .ant-form-item-label');
      if (lblNode) parts.push(lblNode.textContent || '');
      if (fieldGroup.tagName === 'TD' && fieldGroup.previousElementSibling && fieldGroup.previousElementSibling.tagName === 'TH') {
        parts.push(fieldGroup.previousElementSibling.textContent || '');
      }
      if (getVisibleControlsIn(fieldGroup).length === 1) {
        parts.push((fieldGroup.textContent || '').slice(0, 80));
      }
    }

    const prev = el.previousElementSibling;
    if (prev && rowEl.contains(prev)) {
      parts.push((prev.textContent || '').slice(0, 60));
    }

    const colHeader = getTableColumnHeaderHint(el, rowEl);
    if (colHeader) parts.push(colHeader);

    return parts.join(' ').replace(/\\s+/g, ' ').toLowerCase();
  }

  async function fillScopedControl(el, rawVal, rowIndex, isNewlyAdded) {
    const strVal = String(rawVal == null ? '' : rawVal).trim();
    if (!strVal) return false;
    const assignedRow = el.dataset ? el.dataset.crmDynamicRowIndex : '';
    if (assignedRow && assignedRow !== String(rowIndex)) return false;
    if (!isNewlyAdded && !isControlBlank(el) && assignedRow !== String(rowIndex)) return false;

    const customWrap = el.closest ? el.closest('.el-select, .ant-select, .layui-form-select') : null;
    let ok = false;
    if (el.tagName === 'SELECT') {
      ok = setSelectValue(el, strVal);
    } else if (customWrap && (el.readOnly || el.getAttribute('readonly') !== null || customWrap.classList.contains('el-select'))) {
      ok = await setCustomDropdownValue(customWrap, strVal);
      if (!ok) ok = setNativeInputValue(el, formatValueForControl(el, strVal));
    } else {
      ok = setNativeInputValue(el, formatValueForControl(el, strVal));
    }
    if (ok && el.dataset) {
      el.dataset.crmDynamicRowIndex = String(rowIndex);
    }
    return ok;
  }

  async function fillScopedRow(rowEl, item, sectionType, rowIndex, isNewlyAdded) {
    const controls = getVisibleControlsIn(rowEl);
    if (controls.length === 0) return 0;

    let filledCount = 0;

    if (sectionType === 'family') {
      const telEmailVal = [item.phone, item.email].filter(Boolean).join(' / ');
      const rules = [
        { regex: /relation|relationship|kinship|appellation|与本人关系|成员关系|关系|称谓/i, val: item.relation },
        { regex: /^(?!.*(?:company|org|work|unit|school|employer|university|公司|单位|机构)).*(?:name|姓名|成员姓名)/i, val: item.name },
        { regex: /\\bage\\b|年龄/i, val: item.age },
        { regex: /birth|dob|出生/i, val: item.dateOfBirth },
        { regex: /occupation|profession|job|career|duty|position|职业|职务/i, val: item.occupation },
        { regex: /company|organization|employer|work.?unit|institution|unit|dept|工作单位|学习单位|单位|机构|公司/i, val: item.organization },
        { regex: /(?:tel|phone|mobile).*?(?:email|mail)|联系电话和邮箱|联系方式/i, val: telEmailVal },
        { regex: /phone|mobile|tel|contact|电话|手机/i, val: item.phone },
        { regex: /email|e-mail|mail|邮箱/i, val: item.email },
        { regex: /address|residence|home|住址|地址/i, val: item.address },
        { regex: /nationality|citizenship|country|国籍|国家/i, val: item.nationality },
        { regex: /passport|id.?no|id.?num|identity|证件/i, val: item.idOrPassportNumber },
      ];
      for (const ctrl of controls) {
        const hint = getScopedFieldHint(ctrl, rowEl);
        for (const r of rules) {
          if (!r.val) continue;
          if (r.regex.test(hint)) {
            if (await fillScopedControl(ctrl, r.val, rowIndex, isNewlyAdded)) filledCount++;
            break;
          }
        }
      }
      return filledCount;
    }

    if (sectionType === 'education' || sectionType === 'work') {
      const isEdu = sectionType === 'education';
      const usedDateTargets = new Set();
      const rules = isEdu
        ? [
            { key: 'startDate', regex: /^(?!.*(?:school|university|college|institution|academy|major|diploma|cert|学校|院校|专业|证)).*(?:start|begin|from|enroll|admission|开始|入学|起始|\\b起\\b)/i, val: item.startDate },
            { key: 'endDate', regex: /^(?!.*(?:school|university|college|institution|academy|major|diploma|cert|学校|院校|专业|证)).*(?:end|finish|graduat|until|结束|毕业|终止|\\b止\\b)/i, val: item.endDate },
            { key: 'duration', regex: /duration|period|起止|时间/i, val: item.studyDuration },
            { key: 'school', regex: /school|university|college|institution|academy|学校|毕业院校|院校|学习单位|单位/i, val: item.universityName },
            { key: 'major', regex: /major|subject|field|specialty|discipline|program|专业|所学专业/i, val: item.major },
            { key: 'level', regex: /level|degree|education.?status|学历|学位/i, val: item.educationStatus },
            { key: 'diploma', regex: /diploma|certificate|qualification|是否获得|毕业证|证书/i, val: item.diplomaReceived },
          ]
        : [
            { key: 'startDate', regex: /^(?!.*(?:company|organization|employer|institution|unit|position|title|公司|单位|机构|职务)).*(?:start|begin|from|开始|起始|\\b起\\b)/i, val: item.startDate },
            { key: 'endDate', regex: /^(?!.*(?:company|organization|employer|institution|unit|position|title|公司|单位|机构|职务)).*(?:end|finish|until|结束|终止|\\b止\\b)/i, val: item.endDate },
            { key: 'duration', regex: /duration|period|起止|时间/i, val: item.duration },
            { key: 'company', regex: /company|organization|employer|institution|unit|单位|公司|机构/i, val: item.company },
            { key: 'position', regex: /position|title|post|role|job|work.?engaged|occupation|职务|岗位|职位|工作内容/i, val: item.position || item.workEngaged },
            { key: 'achievements', regex: /achievement|remark|note|description|业绩|备注|说明/i, val: item.achievements },
          ];

      for (const ctrl of controls) {
        const hint = getScopedFieldHint(ctrl, rowEl);
        let matched = false;
        for (const r of rules) {
          if (!r.val) continue;
          if (r.regex.test(hint)) {
            if (await fillScopedControl(ctrl, r.val, rowIndex, isNewlyAdded)) {
              filledCount++;
              if (r.key === 'startDate' || r.key === 'endDate') usedDateTargets.add(r.key);
            }
            matched = true;
            break;
          }
        }
        if (!matched && /date|time|period|起止|时间|from|to/i.test(hint)) {
          const val = !usedDateTargets.has('startDate') && item.startDate
            ? (usedDateTargets.add('startDate'), item.startDate)
            : !usedDateTargets.has('endDate') && item.endDate
            ? (usedDateTargets.add('endDate'), item.endDate)
            : '';
          if (val && (await fillScopedControl(ctrl, val, rowIndex, isNewlyAdded))) filledCount++;
        }
      }
      return filledCount;
    }

    return filledCount;
  }

  let dynamicFillInFlight = null;

  async function fillDynamicSections(profile, opts) {
    if (!profile) return 0;
    if (dynamicFillInFlight) {
      try {
        await dynamicFillInFlight;
      } catch {}
    }

    const forceRefill = Boolean(opts && opts.forceRefill);
    const run = async () => {
      const sectionItems = extractDynamicSectionItems(profile);
      const scopes = findDynamicSectionScopes();
      let totalFilled = 0;

      for (const scope of scopes) {
        if (abortAutoFill) break;
        const items = sectionItems[scope.type] || [];
        if (!Array.isArray(items) || items.length === 0) continue;

        const marker = scope.markerEl;
        if (!forceRefill && marker && marker.dataset && marker.dataset.crmDynamicFilled === String(items.length)) {
          continue;
        }

        for (let idx = 0; idx < items.length; idx++) {
          if (abortAutoFill) break;
          const item = items[idx];
          const rows = getSectionRows(scope);
          let targetRow = rows[idx] || null;
          let isNewlyAdded = false;

          if (!targetRow) {
            const addBtn = findSectionAddButton(scope);
            if (!addBtn) break;
            const beforeSet = new Set(rows);
            try {
              addBtn.click();
            } catch {
              break;
            }
            targetRow = await waitForNewRow(scope, beforeSet, idx, 1500);
            if (!targetRow) break;
            isNewlyAdded = true;
          }

          totalFilled += await fillScopedRow(targetRow, item, scope.type, idx, isNewlyAdded);
        }

        if (!abortAutoFill && marker && marker.dataset) {
          marker.dataset.crmDynamicFilled = String(items.length);
        }
      }

      return totalFilled;
    };

    dynamicFillInFlight = run();
    try {
      return await dynamicFillInFlight;
    } finally {
      dynamicFillInFlight = null;
    }
  }

  function isInsideDynamicScope(el, scopes) {
    return scopes.some((sc) =>
      sc.containers.some((c) => c === el || (c.contains && c.contains(el)))
    );
  }

  function deriveEmailPasswordClient(email, fallbackPassport) {
    const rawEmail = String(email || '').trim();
    const localRaw = rawEmail.includes('@') ? rawEmail.split('@')[0] : rawEmail;
    const cleaned = localRaw.replace(/[^a-zA-Z0-9._-]/g, '');
    const base = cleaned || String(fallbackPassport || 'Student').replace(/[^a-zA-Z0-9]/g, '') || 'Student';
    const norm = base.replace(/^[^a-zA-Z0-9]+/, '') || 'Student';
    return norm.charAt(0).toUpperCase() + norm.slice(1) + '@123';
  }

  function deriveNativeLanguageClient(countryOrNationality) {
    const raw = String(countryOrNationality || '').trim().toLowerCase();
    if (!raw) return 'English';
    if (/bangladesh/.test(raw)) return 'Bengali';
    if (/pakistan/.test(raw)) return 'Urdu';
    if (/afghan/.test(raw)) return 'Pashto';
    if (/iran|persia/.test(raw)) return 'Persian';
    if (/yemen|saudi|uae|united arab emirates|emirati|egypt|morocc|maroc|sudan|libya|iraq|jordan|syria|oman|qatar|bahrain|kuwait|leban|algeria|tunisia|palestin/.test(raw)) return 'Arabic';
    if (/indonesia/.test(raw)) return 'Indonesian';
    if (/malaysia|brunei/.test(raw)) return 'Malay';
    if (/india/.test(raw)) return 'Hindi';
    if (/nepal/.test(raw)) return 'Nepali';
    if (/sri\s*lanka/.test(raw)) return 'Sinhala';
    if (/turkey|turkiye|turkish/.test(raw)) return 'Turkish';
    if (/russia/.test(raw)) return 'Russian';
    if (/kyrgyz/.test(raw)) return 'Kyrgyz';
    if (/kazakh/.test(raw)) return 'Kazakh';
    if (/uzbek/.test(raw)) return 'Uzbek';
    if (/tajik/.test(raw)) return 'Tajik';
    if (/turkmen/.test(raw)) return 'Turkmen';
    if (/vietnam/.test(raw)) return 'Vietnamese';
    if (/thailand|\bthai\b/.test(raw)) return 'Thai';
    if (/myanmar|burma|burmese/.test(raw)) return 'Burmese';
    if (/cambodia|khmer/.test(raw)) return 'Khmer';
    if (/\blaos\b|\blao\b/.test(raw)) return 'Lao';
    if (/korea/.test(raw)) return 'Korean';
    if (/japan/.test(raw)) return 'Japanese';
    if (/china|chinese/.test(raw)) return 'Chinese';
    if (/ethiopia/.test(raw)) return 'Amharic';
    if (/somali/.test(raw)) return 'Somali';
    if (/tanzania|kenya/.test(raw)) return 'Swahili';
    if (/rwanda/.test(raw)) return 'Kinyarwanda';
    if (/guinea|senegal|ivory|cote\s*d|cameroon|congo|\bmali\b|benin|togo|\bniger\b|gabon|france|french/.test(raw) && !/nigeria|papua|equatorial|guinea-bissau/.test(raw)) return 'French';
    if (/brazil|brasil|brasileir|portug|angola|mozambique/.test(raw)) return 'Portuguese';
    if (/spain|spanish|mexic|colombia|argentin|peru|chile|venezuela|ecuador|bolivia|paraguay|uruguay|cuba|dominican|guatemala|honduras|el salvador|nicaragua|costa rica|panama/.test(raw)) return 'Spanish';
    if (/german|austria|switzerland|swiss/.test(raw)) return 'German';
    if (/ital/.test(raw)) return 'Italian';
    if (/netherland|dutch|holland|belgi/.test(raw)) return 'Dutch';
    return 'English';
  }

  function deriveSeniorHighClient(ed) {
    if (ed && ed.seniorHigh && (ed.seniorHigh.schoolName || ed.seniorHigh.startDate || ed.seniorHigh.endDate)) {
      return ed.seniorHigh;
    }
    const hist = Array.isArray(ed?.history) ? ed.history : [];
    const senior =
      hist.find((h) => /senior\\s*high|high\\s*school|secondary|高中/i.test(String(h.educationStatus || ''))) ||
      hist[0];
    const duration = String(senior?.studyDuration || ed?.duration || '').trim();
    const parsed = parseDurationRange(duration);
    return {
      schoolName: String(senior?.universityName || ed?.institutionName || '').trim(),
      major: String(senior?.major || ed?.subjectMajor || '').trim(),
      duration,
      startDate: parsed.startDate,
      endDate: parsed.endDate,
      educationStatus: String(senior?.educationStatus || ed?.highestDegree || 'SENIOR HIGH').trim(),
    };
  }

  function buildFlatFieldRules(profile, pageIntent) {
    const p = profile.passport || {};
    const c = profile.contact || {};
    const ed = profile.education || {};
    const senior = deriveSeniorHighClient(ed);
    const eng = profile.englishProficiency || {};
    const par = profile.parents || {};
    const nativeLang = p.nativeLanguage || deriveNativeLanguageClient(p.nationality || p.country);
    const emailPass = c.generatedPortalPassword || deriveEmailPasswordClient(c.email, p.passportNumber);
    const schoolVal = senior.schoolName || ed.institutionName || '';
    const employerVal = profile.employerOrInstitution || schoolVal;

    if (pageIntent === 'SEARCH_OR_LIST_PAGE') {
      return [{ keys: ['search', 'keyword', 'query', 'passportno', 'passportnumber'], val: p.passportNumber }];
    }

    if (pageIntent === 'CREATE_STUDENT_ACCOUNT_PAGE') {
      return [
        { keys: ['passportno', 'passportnumber', 'passport_no', 'passportnum'], val: p.passportNumber },
        { keys: ['surname', 'lastname', 'familyname', 'last_name'], val: p.surname },
        { keys: ['givenname', 'firstname', 'first_name'], val: p.givenName },
        { keys: ['accountemail', 'email', 'mail'], val: c.email },
        { keys: ['password', 'passwd', 'pwd'], val: emailPass },
        { keys: ['countryofcitizenship', 'nationality', 'citizenship', 'country'], val: p.nationality || p.country },
        { keys: ['name'], exactLabelOnly: true, val: p.givenName || p.fullName },
      ];
    }

    return [
      { keys: ['passporttype', 'passport_type'], val: p.passportType || 'Ordinary Passport' },
      { keys: ['passportexpiration', 'passportexpiry', 'expirydate', 'expiredate', 'expirationdate', 'validuntil'], val: p.expiryDate },
      { keys: ['passportissue', 'issuedate'], val: p.issueDate },
      { keys: ['passportno', 'passportnumber', 'passport_no', 'passportnum'], val: p.passportNumber },
      { keys: ['surname', 'lastname', 'familyname', 'last_name'], val: p.surname },
      { keys: ['givenname', 'firstname', 'first_name'], val: p.givenName },
      { keys: ['fullname', 'studentname', 'applicantname', 'nameinenglish'], val: p.fullName || [p.surname, p.givenName].filter(Boolean).join(' ') },
      { keys: ['gender', 'sex'], val: p.gender },
      { keys: ['maritalstatus', 'marital', 'marriage'], val: p.maritalStatus },
      { keys: ['religion'], val: p.religion },
      { keys: ['nativelanguage', 'mothertongue'], val: nativeLang },
      { keys: ['countryofgraduateschool', 'schoolcountry'], val: p.country || p.nationality },
      { keys: ['countryofbirth', 'birthcountry'], val: p.country || p.nationality },
      { keys: ['countryofcitizenship', 'nationality', 'citizenship', 'homecountry'], val: p.nationality || p.country },
      { keys: ['placeofbirth', 'birthplace', 'pob'], val: p.placeOfBirth },
      { keys: ['dateofbirth', 'dob', 'birthday', 'birthdate'], val: p.dateOfBirth },
      { keys: ['currentoccupation', 'occupation'], val: p.currentOccupation || 'Student' },
      { keys: ['drugtaking', 'drughistory'], val: p.drugHistory },
      { keys: ['physicalstatus', 'healthstatus'], val: p.physicalStatus },
      { keys: ['employerorinstitution', 'institutionaffiliated', 'affiliatedinstitution', 'employer'], val: employerVal },
      { keys: ['schoolofgraduation', 'graduationschool', 'graduateschool'], val: schoolVal },
      { keys: ['highestlevelofeducation', 'highesteducation', 'highestdegree', 'educationlevel'], val: ed.highestDegree || senior.educationStatus || 'Senior High' },
      { keys: ['majorofgraduation', 'major', 'subject', 'program'], val: ed.subjectMajor || senior.major },
      { keys: ['school', 'university', 'institution'], val: schoolVal },
      { keys: ['province', 'state'], val: c.addressProvince },
      { keys: ['city'], val: c.addressCity },
      { keys: ['zip', 'postal', 'postcode'], val: c.addressZip },
      { keys: ['phone', 'mobile', 'tel'], val: c.phone },
      { keys: ['email', 'mail'], val: c.email },
      { keys: ['address', 'street', 'residence'], val: c.address },
      { keys: ['fathername', 'father'], val: par.father?.name },
      { keys: ['mothername', 'mother'], val: par.mother?.name },
      { keys: ['gpa', 'cgpa'], val: ed.gpa },
      { keys: ['englishtest', 'languageproficiency', 'ielts', 'toefl'], val: eng.testType },
      { keys: ['englishscore', 'overallscore'], val: eng.overallScore },
    ];
  }

  function matchFlatRule(descriptor, rawHint, cleanLabel, rules, profile, pageIntent) {
    const cleanLower = String(cleanLabel || '').toLowerCase();
    const cleanCompact = cleanLower.replace(/[^a-z0-9]/g, '');

    if (/chinese\\s*name|中文姓名|中文名/.test(cleanLower) || descriptor.includes('chinesename')) {
      return profile?.passport?.chineseName || '';
    }

    if (/school\\s*time.*highest\\s*degree|highest\\s*degree.*from|highest\\s*degree.*to/.test(cleanLower) ||
        descriptor.includes('schooltimeofyourhighestdegree')) {
      const senior = deriveSeniorHighClient(profile.education || {});
      if (/from|start|begin|— from/.test(cleanLower) || /from$/.test(descriptor)) return senior.startDate || '';
      if (/to|end|finish|until|— to/.test(cleanLower) || /to$/.test(descriptor)) return senior.endDate || '';
    }

    if (pageIntent === 'CREATE_STUDENT_ACCOUNT_PAGE' && cleanCompact === 'name') {
      return profile?.passport?.givenName || profile?.passport?.fullName || '';
    }

    for (const rule of rules) {
      if (!rule.val || rule.exactLabelOnly) continue;
      if (rule.keys.some((k) => cleanCompact.includes(k) || descriptor.includes(k))) {
        return rule.val;
      }
    }
    if (/性别/.test(rawHint)) return profile?.passport?.gender || '';
    if (/婚姻/.test(rawHint)) return profile?.passport?.maritalStatus || '';
    if (/国籍/.test(rawHint)) return profile?.passport?.nationality || '';
    if (/宗教/.test(rawHint)) return profile?.passport?.religion || '';
    if (/出生日期/.test(rawHint)) return profile?.passport?.dateOfBirth || '';
    if (/出生地/.test(rawHint)) return profile?.passport?.placeOfBirth || '';
    if (/护照号码|护照号/.test(rawHint)) return profile?.passport?.passportNumber || '';
    if (/电话|手机/.test(rawHint)) return profile?.contact?.phone || '';
    if (/邮箱|电子邮件/.test(rawHint)) return profile?.contact?.email || '';
    if (/地址|住址/.test(rawHint)) return profile?.contact?.address || '';
    return '';
  }

  async function fillApplicationFields(profile, scopes, pageIntent, creds) {
    if (!profile) return 0;
    const activeIntent = pageIntent || classifyPortalPage();
    if (activeIntent === 'LOGIN_PAGE') return 0;

    const activeScopes = Array.isArray(scopes) ? scopes : findDynamicSectionScopes();
    const fieldRules = buildFlatFieldRules(profile, activeIntent);
    let count = 0;

    const controls = Array.from(document.querySelectorAll('input, select, textarea')).filter((el) => {
      if (!isVisible(el)) return false;
      const t = (el.type || '').toLowerCase();
      if (t === 'hidden' || t === 'submit' || t === 'button' || t === 'file' || t === 'image' || t === 'reset' || t === 'radio' || t === 'checkbox') return false;
      if (t === 'password' && activeIntent !== 'CREATE_STUDENT_ACCOUNT_PAGE') return false;
      if (isCaptchaLike(el)) return false;
      if (isInsideDynamicScope(el, activeScopes)) return false;
      return isControlBlank(el, creds);
    });

    for (const ctrl of controls) {
      if (abortAutoFill) break;
      const cleanLabel = getCleanFieldLabel(ctrl);
      const rawHint = getFieldContainerHint(ctrl);
      const descriptor = (cleanLabel + ' ' + (ctrl.name || '') + ' ' + (ctrl.id || '') + ' ' + (ctrl.placeholder || ''))
        .toLowerCase()
        .replace(/[^a-z0-9]/g, '');
      const matchedVal = matchFlatRule(descriptor, rawHint, cleanLabel, fieldRules, profile, activeIntent);
      if (!matchedVal) continue;

      const customWrap = ctrl.closest ? ctrl.closest('.el-select, .ant-select, .layui-form-select') : null;
      if (ctrl.tagName === 'SELECT') {
        if (setSelectValue(ctrl, matchedVal)) count++;
      } else if (customWrap && (ctrl.readOnly || ctrl.getAttribute('readonly') !== null || customWrap.classList.contains('el-select'))) {
        if (await setCustomDropdownValue(customWrap, matchedVal)) count++;
      } else {
        setNativeInputValue(ctrl, formatValueForControl(ctrl, matchedVal));
        count++;
      }
    }

    if (activeIntent === 'APPLICATION_FORM_PAGE') {
      const radioGroups = new Map();
      for (const r of Array.from(document.querySelectorAll('input[type="radio"]'))) {
        if (!isVisible(r) || isInsideDynamicScope(r, activeScopes)) continue;
        const key = r.name || r.id || ('grp_' + (r.closest && r.closest('td, .el-form-item, .ant-form-item, .form-group') ? getCleanFieldLabel(r) : ''));
        if (!radioGroups.has(key)) radioGroups.set(key, []);
        radioGroups.get(key).push(r);
      }
      for (const [, grp] of radioGroups) {
        if (abortAutoFill) break;
        if (grp.some((r) => r.checked)) continue;
        const cleanLabel = getCleanFieldLabel(grp[0]);
        const rawHint = getFieldContainerHint(grp[0]);
        const descriptor = (cleanLabel + ' ' + (grp[0].name || '') + ' ' + rawHint).toLowerCase().replace(/[^a-z0-9]/g, '');
        const matchedVal = matchFlatRule(descriptor, rawHint, cleanLabel, fieldRules, profile, activeIntent);
        if (matchedVal && setRadioOrCheckboxGroup(grp, matchedVal)) {
          markControlFilled(grp[0]);
          count++;
        }
      }
    }

    return count;
  }

  function collectUnmatchedPortalFields(activeScopes, creds) {
    const out = [];
    const fieldMap = new Map();
    let seq = 0;

    const controls = Array.from(document.querySelectorAll('input, select, textarea')).filter((el) => {
      if (!isVisible(el)) return false;
      const t = (el.type || '').toLowerCase();
      if (t === 'hidden' || t === 'submit' || t === 'button' || t === 'file' || t === 'image' || t === 'reset' || t === 'radio' || t === 'checkbox') return false;
      if (isCaptchaLike(el)) return false;
      if (isInsideDynamicScope(el, activeScopes)) return false;
      return isControlBlank(el, creds);
    });

    for (const ctrl of controls) {
      if (out.length >= 60) break;
      const label = getCleanFieldLabel(ctrl);
      if (!label && !ctrl.placeholder && !ctrl.name && !ctrl.id) continue;
      const key = 'f_' + (++seq);
      const customWrap = ctrl.closest ? ctrl.closest('.el-select, .ant-select, .layui-form-select') : null;
      let options = undefined;
      if (ctrl.tagName === 'SELECT') {
        options = Array.from(ctrl.options || [])
          .filter((o) => !o.disabled)
          .map((o) => (o.textContent || o.text || o.value || '').trim())
          .filter((t) => t && !/^(?:please\\s*select|select|choose|\\.+please\\s*select\\.+|请选择|--)$/i.test(t))
          .slice(0, 120);
      }
      out.push({
        key,
        label: label || ctrl.name || ctrl.id || 'Field',
        nameAttr: ctrl.name || '',
        idAttr: ctrl.id || '',
        sectionHeading: getNearestSectionHeading(ctrl),
        tagName: customWrap ? 'CUSTOM_SELECT' : ctrl.tagName,
        inputType: (ctrl.type || 'text').toLowerCase(),
        placeholder: ctrl.placeholder || '',
        currentValue: String(ctrl.value || '').trim(),
        isDefaultTodayDate: isPortalDefaultTodayDate(ctrl),
        options,
      });
      fieldMap.set(key, { kind: customWrap ? 'custom_select' : ctrl.tagName === 'SELECT' ? 'select' : 'input', el: customWrap || ctrl });
    }

    const radioGroups = new Map();
    for (const r of Array.from(document.querySelectorAll('input[type="radio"]'))) {
      if (!isVisible(r) || isInsideDynamicScope(r, activeScopes)) continue;
      const gKey = r.name || getCleanFieldLabel(r) || r.id;
      if (!gKey) continue;
      if (!radioGroups.has(gKey)) radioGroups.set(gKey, []);
      radioGroups.get(gKey).push(r);
    }
    for (const [gKey, grp] of radioGroups) {
      if (out.length >= 60) break;
      if (grp.some((r) => r.checked)) continue;
      const label = getCleanFieldLabel(grp[0]) || gKey;
      const options = grp.map((inp) => {
        const wrap = inp.closest ? inp.closest('label') : null;
        return ((wrap && wrap.textContent) || inp.value || '').replace(/\\s+/g, ' ').trim();
      }).filter(Boolean);
      const key = 'r_' + (++seq);
      out.push({
        key,
        label,
        nameAttr: grp[0].name || '',
        idAttr: grp[0].id || '',
        sectionHeading: getNearestSectionHeading(grp[0]),
        tagName: 'RADIO',
        inputType: 'radio',
        options,
      });
      fieldMap.set(key, { kind: 'radio', grp });
    }

    return { fields: out, fieldMap };
  }

  async function applyAiMappings(mappings, fieldMap, skippedLowConfidenceKeys) {
    let applied = 0;
    for (const m of mappings || []) {
      if (abortAutoFill) break;
      const target = fieldMap.get(m.key);
      if (!target || !m.value) continue;
      if (target.kind === 'select') {
        if (setSelectValue(target.el, m.value)) {
          markControlFilled(target.el);
          applied++;
        }
      } else if (target.kind === 'custom_select') {
        if (await setCustomDropdownValue(target.el, m.value)) {
          markControlFilled(target.el);
          applied++;
        }
      } else if (target.kind === 'radio') {
        if (setRadioOrCheckboxGroup(target.grp, m.value)) {
          markControlFilled(target.grp[0]);
          applied++;
        }
      } else {
        setNativeInputValue(target.el, formatValueForControl(target.el, m.value));
        applied++;
      }
    }
    for (const sk of skippedLowConfidenceKeys || []) {
      const target = fieldMap.get(sk);
      if (!target) continue;
      const node = target.kind === 'radio' ? target.grp[0] : target.el;
      if (node) markControlUncertain(node);
    }
    return applied;
  }

  function emitPopupProgress(doneSteps, activeStep, stageLabel, countText) {
    try {
      chrome.runtime.sendMessage({
        type: 'CRM_AUTOFILL_PROGRESS',
        doneSteps,
        activeStep,
        stageLabel,
        countText,
      });
    } catch {}
  }

  async function fillAllPortalFields(profile, opts) {
    if (!profile) return 0;
    const pageIntent = classifyPortalPage();
    if (pageIntent === 'LOGIN_PAGE') return 0;
    const scopes = findDynamicSectionScopes();
    const flatCount = await fillApplicationFields(profile, scopes, pageIntent, activeAppData?.credentials);
    const dynamicCount =
      pageIntent === 'APPLICATION_FORM_PAGE' ? await fillDynamicSections(profile, opts) : 0;
    return flatCount + dynamicCount;
  }

  async function runSmartPortalAutoFill(msg) {
    const profile = msg.profileData;
    if (!profile) return { ok: false, error: 'Missing student portfolio.' };
    abortAutoFill = false;
    activeProfileData = profile;
    if (!activeAppData) {
      activeAppData = { universityName: msg.pageTitle || 'Portal', studentId: msg.studentId };
    }
    showCornerBadge(activeAppData, profile, false);
    const pageIntent = classifyPortalPage();
    const creds = (msg.appData && msg.appData.credentials) || (activeAppData && activeAppData.credentials) || null;

    if (pageIntent === 'LOGIN_PAGE' && creds) {
      updateBadgeStatus('Filling login...', true);
      const lRes = fillLoginForm(creds.username, creds.password, false);
      const n = lRes.filled ? (creds.username && creds.password ? 2 : 1) : 0;
      updateBadgeStatus(n > 0 ? 'Login Filled' : 'Ready', false);
      return { ok: true, aborted: false, filledBoxes: n, totalBoxes: n, stageLabel: 'Login checked' };
    }

    updateBadgeStatus('Filling fields...', true);
    const scopes = findDynamicSectionScopes();
    emitPopupProgress(2, 3, 'Filling profile & dropdowns...', '2 / 6');
    const flatCount = await fillApplicationFields(profile, scopes, pageIntent, creds);

    let dynamicCount = 0;
    if (!abortAutoFill && pageIntent === 'APPLICATION_FORM_PAGE') {
      emitPopupProgress(4, 5, 'Filling family & education rows...', '4 / 6');
      dynamicCount = await fillDynamicSections(profile, { forceRefill: true });
    }

    let aiCount = 0;
    const collected = collectUnmatchedPortalFields(scopes, creds);
    const initialUnmatched = collected.fields.length;

    if (!abortAutoFill && initialUnmatched > 0 && msg.studentId && msg.apiOrigin && msg.token) {
      updateBadgeStatus('AI analyzing boxes...', true);
      emitPopupProgress(5, 6, 'AI + Cache analyzing boxes...', '5 / 6');
      const aiResp = await new Promise((resolve) => {
        chrome.runtime.sendMessage(
          {
            type: 'CRM_AI_MAP_FIELDS',
            apiOrigin: msg.apiOrigin,
            token: msg.token,
            studentId: msg.studentId,
            pageTitle: msg.pageTitle || document.title || '',
            pageUrl: msg.pageUrl || window.location.href,
            pageIntent,
            fields: collected.fields,
          },
          (r) => resolve(r || { ok: false, mappings: [] })
        );
      });
      if (!abortAutoFill && aiResp && aiResp.ok && Array.isArray(aiResp.mappings)) {
        aiCount = await applyAiMappings(aiResp.mappings, collected.fieldMap, aiResp.skippedLowConfidenceKeys);
      }
    }

    const filledBoxes = flatCount + dynamicCount + aiCount;
    const totalBoxes = Math.max(filledBoxes, filledBoxes + Math.max(0, initialUnmatched - aiCount));
    updateBadgeStatus(abortAutoFill ? 'Stopped' : ('Filled ' + filledBoxes + ' box' + (filledBoxes === 1 ? '' : 'es')), false);
    return {
      ok: true,
      aborted: abortAutoFill,
      filledBoxes,
      totalBoxes,
      stageLabel: abortAutoFill ? 'Stopped' : 'Auto-fill complete',
    };
  }

  function showCornerBadge(appData, profileData, hasCaptcha) {
    if (window.top !== window.self) return;
    if (document.getElementById('crm-autofill-badge')) return;
    const box = document.createElement('div');
    box.id = 'crm-autofill-badge';
    box.style.cssText =
      'position:fixed;right:16px;bottom:16px;z-index:2147483647;background:#0B1F3A;color:#FAF7F0;border:1.5px solid #C9A24B;border-radius:12px;padding:8px 12px;font-family:system-ui,sans-serif;font-size:12px;box-shadow:0 10px 25px rgba(0,0,0,0.32);display:flex;align-items:center;gap:8px;';

    const titleWrap = document.createElement('div');
    titleWrap.style.cssText = 'display:flex;flex-direction:column;line-height:1.2;margin-right:2px;';

    const uniLabel = document.createElement('span');
    uniLabel.textContent = 'CRM: ' + (appData?.universityName || 'Portal');
    uniLabel.style.cssText = 'font-weight:700;font-size:11.5px;color:#FAF7F0;';

    const statusLbl = document.createElement('span');
    statusLbl.id = 'crm-autofill-status-lbl';
    statusLbl.textContent = hasCaptcha ? 'Enter CAPTCHA' : 'Ready (Click Start)';
    statusLbl.style.cssText = 'font-size:10.5px;color:#FDE68A;font-weight:600;';

    titleWrap.appendChild(uniLabel);
    titleWrap.appendChild(statusLbl);

    const startBtn = document.createElement('button');
    startBtn.id = 'crm-autofill-start-btn';
    startBtn.type = 'button';
    startBtn.textContent = '▶ Start';
    startBtn.style.cssText =
      'background:#C9A24B;color:#0B1F3A;border:none;border-radius:7px;padding:5px 10px;font-weight:800;cursor:pointer;font-size:11px;';
    startBtn.onclick = async () => {
      abortAutoFill = false;
      chrome.storage.local.set({ crmAutofillPaused: false });
      chrome.storage.local.get(['crmPortalConfig'], async (cfgRes) => {
        const cfg = (cfgRes && cfgRes.crmPortalConfig) || {};
        const sId = appData?.studentId || profileData?.studentId || 0;
        await runSmartPortalAutoFill({
          studentId: sId,
          apiOrigin: cfg.apiOrigin || '',
          token: cfg.token || '',
          profileData,
          appData,
          pageTitle: document.title || '',
          pageUrl: window.location.href,
        });
      });
    };

    const stopBtn = document.createElement('button');
    stopBtn.id = 'crm-autofill-stop-btn';
    stopBtn.type = 'button';
    stopBtn.textContent = '■ Stop';
    stopBtn.style.cssText =
      'background:#DC2626;color:#FFFFFF;border:none;border-radius:7px;padding:5px 10px;font-weight:800;cursor:pointer;font-size:11px;';
    stopBtn.onclick = () => {
      abortAutoFill = true;
      chrome.storage.local.set({ crmAutofillPaused: true });
      updateBadgeStatus('Stopped', false);
    };

    const close = document.createElement('button');
    close.type = 'button';
    close.textContent = '✕';
    close.style.cssText = 'background:transparent;color:#94a3b8;border:none;cursor:pointer;font-size:13px;padding:0 2px;';
    close.onclick = () => box.remove();

    box.appendChild(titleWrap);
    box.appendChild(startBtn);
    box.appendChild(stopBtn);
    box.appendChild(close);
    document.body.appendChild(box);
  }

  function runWithPayload(appData, profileData) {
    activeAppData = appData;
    activeProfileData = profileData;
    const creds = appData?.credentials || {};

    chrome.storage.local.get(['crmAutofillPaused'], (pauseRes) => {
      const paused = Boolean(pauseRes && pauseRes.crmAutofillPaused);
      let attempts = 0;
      const tryPortalCheck = async () => {
        attempts++;
        const intent = classifyPortalPage();
        let hasCaptcha = false;
        if (!paused && intent === 'LOGIN_PAGE') {
          const res = fillLoginForm(creds.username, creds.password, true);
          hasCaptcha = res.hasCaptcha;
          showCornerBadge(appData, profileData, hasCaptcha);
          if (res.filled) {
            updateBadgeStatus(hasCaptcha ? 'Enter CAPTCHA' : 'Login Filled', false);
            return;
          }
          if (attempts < 10) {
            setTimeout(() => {
              void tryPortalCheck();
            }, 650);
          }
          return;
        }
        showCornerBadge(appData, profileData, false);
        if (paused) {
          updateBadgeStatus('Stopped', false);
        }
      };
      setTimeout(() => {
        void tryPortalCheck();
      }, 300);
    });
  }

  const hash = window.location.hash || '';
  const hashParams = new URLSearchParams(hash.startsWith('#') ? hash.slice(1) : hash);
  const token = hashParams.get('crm_ext_token');
  const appId = hashParams.get('crm_app');
  const studentId = hashParams.get('crm_student');
  const apiOrigin = hashParams.get('crm_api');

  if (token && apiOrigin && appId && studentId) {
    chrome.storage.local.set({
      crmPortalConfig: { apiOrigin, token, updatedAt: Date.now() },
      crmAutofillPaused: false,
    });
    chrome.storage.local.get(['crmSessionsByAppId', 'crmAutofillSession'], (res) => {
      const now = Date.now();
      const byApp = (res && res.crmSessionsByAppId) || {};
      const cached = byApp[String(appId)] || (res && res.crmAutofillSession);
      if (cached && cached.expiresAt > now && cached.appData) {
        runWithPayload(cached.appData, cached.profileData);
      }
      chrome.runtime.sendMessage(
        { type: 'CRM_FETCH_AUTOFILL', apiOrigin, token, appId, studentId },
        (resp) => {
          if (chrome.runtime.lastError || !resp || !resp.ok) return;
          runWithPayload(resp.appData, resp.profileData);
        }
      );
    });
    return;
  }

  chrome.storage.local.get(['crmAutofillSession'], (res) => {
    const sess = res && res.crmAutofillSession;
    if (!sess || sess.expiresAt <= Date.now()) return;
    if (document.title.includes('Student Application CRM')) return;
    runWithPayload(sess.appData, sess.profileData);
  });
})();
`.trim();

function buildZipArchive(entries: Array<{ name: string; data: Buffer }>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const crc = zlib.crc32(entry.data) >>> 0;
    const size = entry.data.byteLength;

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0, 6);
    localHeader.writeUInt16LE(0, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(size, 18);
    localHeader.writeUInt32LE(size, 22);
    localHeader.writeUInt16LE(nameBuf.byteLength, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, entry.data);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0, 8);
    centralHeader.writeUInt16LE(0, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(size, 20);
    centralHeader.writeUInt32LE(size, 24);
    centralHeader.writeUInt16LE(nameBuf.byteLength, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.byteLength + nameBuf.byteLength + size;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.byteLength, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

export function generateAutofillExtensionZip(opts?: {
  apiOrigin?: string;
  extToken?: string;
}): Buffer {
  const popupJs = buildPopupJs(opts?.apiOrigin || '', opts?.extToken || '');
  return buildZipArchive([
    { name: 'manifest.json', data: Buffer.from(MANIFEST_JSON, 'utf8') },
    { name: 'background.js', data: Buffer.from(BACKGROUND_JS, 'utf8') },
    { name: 'content.js', data: Buffer.from(CONTENT_JS, 'utf8') },
    { name: 'popup.html', data: Buffer.from(POPUP_HTML, 'utf8') },
    { name: 'popup.js', data: Buffer.from(popupJs, 'utf8') },
  ]);
}
