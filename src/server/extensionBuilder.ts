import zlib from 'node:zlib';

const EXTENSION_VERSION = '1.3.0';

const MANIFEST_JSON = JSON.stringify(
  {
    manifest_version: 3,
    name: 'Student Application CRM — Portal Auto-Fill & Scanner',
    version: EXTENSION_VERSION,
    description:
      'Auto-fills university portal login & student details, and scans multi-page portals directly into CRM Portal File with 1 click.',
    permissions: ['storage', 'activeTab', 'scripting', 'tabs'],
    host_permissions: ['http://*/*', 'https://*/*'],
    action: {
      default_title: 'CRM Portal Scanner',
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
  <title>CRM Portal Scanner</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; font-family: system-ui, -apple-system, sans-serif; }
    body { width: 280px; background: #FAF7F0; color: #0B1F3A; padding: 14px; }
    .top { display: flex; align-items: center; justify-content: space-between; margin-bottom: 10px; }
    .brand { font-size: 13px; font-weight: 800; color: #0B1F3A; }
    .ver { font-size: 10px; font-weight: 700; background: #0B1F3A; color: #C9A24B; padding: 2px 7px; border-radius: 99px; }
    .summary { background: #fff; border: 1px solid rgba(11,31,58,0.12); border-radius: 10px; padding: 10px 12px; margin-bottom: 11px; text-align: center; }
    .summary strong { display: block; font-size: 14px; color: #0B1F3A; font-weight: 800; }
    .summary span { display: block; font-size: 11px; color: #526075; margin-top: 2px; }
    .actions { display: flex; flex-direction: column; gap: 7px; }
    .btn { width: 100%; border: none; border-radius: 9px; padding: 10px 12px; font-size: 12.5px; font-weight: 700; cursor: pointer; transition: 0.15s; }
    .btn-scan { background: #0B1F3A; color: #FAF7F0; }
    .btn-scan:hover { background: #16345d; }
    .btn-send { background: #C9A24B; color: #0B1F3A; }
    .btn-send:hover { background: #d6b25e; }
    .btn-clear { background: #fff; color: #526075; border: 1px solid rgba(11,31,58,0.16); padding: 8px 12px; font-size: 12px; }
    .btn-clear:hover { background: #f1ede4; color: #0B1F3A; }
    .btn:disabled { opacity: 0.5; cursor: not-allowed; }
    .msg { display: none; margin-top: 9px; border-radius: 8px; padding: 8px 10px; font-size: 11px; line-height: 1.35; text-align: center; font-weight: 600; }
    .msg.ok { display: block; background: #ecfdf5; color: #065f46; border: 1px solid #a7f3d0; }
    .msg.err { display: block; background: #fef2f2; color: #991b1b; border: 1px solid #fecaca; }
  </style>
</head>
<body>
  <div class="top">
    <div class="brand">CRM Portal Scanner</div>
    <span class="ver">v${EXTENSION_VERSION}</span>
  </div>

  <div class="summary">
    <strong id="counterText">0 Pages • 0 Fields</strong>
    <span id="subText">Open a portal page and click Scan Now</span>
  </div>

  <div class="actions">
    <button type="button" id="scanBtn" class="btn btn-scan">Scan Now</button>
    <button type="button" id="saveSendBtn" class="btn btn-send" disabled>Save &amp; Send</button>
    <button type="button" id="clearBtn" class="btn btn-clear">Clear</button>
  </div>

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

  const counterText = document.getElementById('counterText');
  const subText = document.getElementById('subText');
  const scanBtn = document.getElementById('scanBtn');
  const saveSendBtn = document.getElementById('saveSendBtn');
  const clearBtn = document.getElementById('clearBtn');
  const statusMsg = document.getElementById('statusMsg');

  function showMsg(text, isErr) {
    statusMsg.textContent = text;
    statusMsg.className = 'msg ' + (isErr ? 'err' : 'ok');
  }

  function renderSession(session) {
    const pages = session && Array.isArray(session.pages) ? session.pages : [];
    let fieldsCount = 0;
    for (const p of pages) {
      fieldsCount += p.fields ? p.fields.length : 0;
    }
    counterText.textContent = pages.length + (pages.length === 1 ? ' Page' : ' Pages') + ' • ' + fieldsCount + ' Fields';
    saveSendBtn.disabled = pages.length === 0;
    if (pages.length === 0) {
      subText.textContent = 'Open a portal page and click Scan Now';
    } else {
      const last = pages[pages.length - 1];
      subText.textContent = 'Last: ' + (last.title || last.url || 'Portal Page').slice(0, 34);
    }
  }

  function resolveCrmConnection() {
    return new Promise((resolve) => {
      chrome.storage.local.get(['crmPortalConfig'], (res) => {
        const cfg = res && res.crmPortalConfig;
        if (cfg && cfg.apiOrigin && cfg.token) {
          resolve({ apiOrigin: cfg.apiOrigin, token: cfg.token });
          return;
        }
        if (BAKED_ORIGIN && BAKED_TOKEN) {
          resolve({ apiOrigin: BAKED_ORIGIN, token: BAKED_TOKEN });
          return;
        }
        // Automatically query any open CRM tab in Chrome
        chrome.tabs.query({}, (tabs) => {
          const crmTab = (tabs || []).find((t) =>
            (t.title && t.title.includes('Student Application')) ||
            (t.url && BAKED_ORIGIN && t.url.startsWith(BAKED_ORIGIN))
          );
          if (!crmTab || !crmTab.id) {
            resolve(null);
            return;
          }
          chrome.tabs.sendMessage(crmTab.id, { type: 'CRM_REQUEST_SYNC' }, () => {
            void chrome.runtime.lastError;
            setTimeout(() => {
              chrome.storage.local.get(['crmPortalConfig'], (r2) => {
                const c2 = r2 && r2.crmPortalConfig;
                if (c2 && c2.apiOrigin && c2.token) {
                  resolve({ apiOrigin: c2.apiOrigin, token: c2.token });
                } else {
                  resolve(null);
                }
              });
            }, 400);
          });
        });
      });
    });
  }

  chrome.storage.local.get(['crmPortalScanSession'], (res) => {
    renderSession(res && res.crmPortalScanSession);
  });

  scanBtn.addEventListener('click', () => {
    statusMsg.className = 'msg';
    scanBtn.disabled = true;
    scanBtn.textContent = 'Scanning...';
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      const tab = tabs && tabs[0];
      if (!tab || !tab.id) {
        scanBtn.disabled = false;
        scanBtn.textContent = 'Scan Now';
        showMsg('No active portal tab found.', true);
        return;
      }
      chrome.scripting.executeScript(
        { target: { tabId: tab.id, allFrames: true }, func: scrapeCurrentFrameData },
        (results) => {
          scanBtn.disabled = false;
          scanBtn.textContent = 'Scan Now';
          if (chrome.runtime.lastError || !results || results.length === 0) {
            showMsg('Cannot scan this page. Reload the portal tab and try again.', true);
            return;
          }
          const combinedFields = [];
          const combinedTables = [];
          let pageUrl = tab.url || '';
          let pageTitle = tab.title || 'Portal Page';
          for (const r of results) {
            const d = r && r.result;
            if (!d) continue;
            if (Array.isArray(d.fields)) combinedFields.push(...d.fields);
            if (Array.isArray(d.tables)) combinedTables.push(...d.tables);
            if (d.title && d.fields && d.fields.length > 0) pageTitle = d.title;
          }
          if (combinedFields.length === 0 && combinedTables.length === 0) {
            showMsg('No filled fields found on this screen.', true);
            return;
          }
          chrome.storage.local.get(['crmPortalScanSession'], (res) => {
            const prev = (res && res.crmPortalScanSession) || { portalUrl: pageUrl, pages: [] };
            const cleanUrl = pageUrl.split('#')[0];
            const existingIdx = prev.pages.findIndex(
              (p) => (p.url || '').split('#')[0] === cleanUrl && p.title === pageTitle
            );
            const pageEntry = {
              url: cleanUrl,
              title: pageTitle,
              scannedAt: new Date().toISOString(),
              fields: combinedFields,
              tables: combinedTables,
            };
            const nextPages = [...prev.pages];
            if (existingIdx >= 0) nextPages[existingIdx] = pageEntry;
            else nextPages.push(pageEntry);
            const nextSession = { portalUrl: prev.portalUrl || cleanUrl, pages: nextPages };
            chrome.storage.local.set({ crmPortalScanSession: nextSession }, () => {
              renderSession(nextSession);
              showMsg('Scanned ' + combinedFields.length + ' field(s)! Scan next page or click Save & Send.', false);
            });
          });
        }
      );
    });
  });

  saveSendBtn.addEventListener('click', async () => {
    statusMsg.className = 'msg';
    saveSendBtn.disabled = true;
    saveSendBtn.textContent = 'Sending...';

    const conn = await resolveCrmConnection();
    if (!conn) {
      saveSendBtn.disabled = false;
      saveSendBtn.textContent = 'Save & Send';
      showMsg('Keep your CRM tab signed in once, then click Save & Send again.', true);
      return;
    }

    chrome.storage.local.get(['crmPortalScanSession'], (res) => {
      const sess = res && res.crmPortalScanSession;
      if (!sess || !Array.isArray(sess.pages) || sess.pages.length === 0) {
        saveSendBtn.disabled = false;
        saveSendBtn.textContent = 'Save & Send';
        showMsg('Click Scan Now on a portal page first.', true);
        return;
      }
      chrome.runtime.sendMessage(
        {
          type: 'CRM_IMPORT_PORTAL_SCAN',
          apiOrigin: conn.apiOrigin,
          token: conn.token,
          session: sess,
        },
        (resp) => {
          saveSendBtn.disabled = false;
          saveSendBtn.textContent = 'Save & Send';
          if (chrome.runtime.lastError || !resp || !resp.ok) {
            showMsg((resp && resp.error) || 'Failed to save to CRM.', true);
            return;
          }
          chrome.storage.local.remove(['crmPortalScanSession'], () => {
            renderSession({ pages: [] });
            showMsg('Saved "' + (resp.fullName || 'Student') + '" to CRM Portal File!', false);
          });
        }
      );
    });
  });

  clearBtn.addEventListener('click', () => {
    chrome.storage.local.remove(['crmPortalScanSession'], () => {
      renderSession({ pages: [] });
      showMsg('Cleared scanned data.', false);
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

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === 'CRM_FETCH_AUTOFILL') {
    const { apiOrigin, token, appId, studentId } = message;
    (async () => {
      try {
        const headers = { Authorization: 'Bearer ' + token };
        const [appResp, profileResp] = await Promise.all([
          fetch(apiOrigin + '/api/applications/' + appId, { headers, credentials: 'include' }),
          fetch(apiOrigin + '/api/students/' + studentId + '/autofill-profile', { headers, credentials: 'include' }),
        ]);
        const appCt = appResp.headers.get('content-type') || '';
        const profCt = profileResp.headers.get('content-type') || '';
        if (!appResp.ok || !profileResp.ok || !appCt.includes('application/json') || !profCt.includes('application/json')) {
          sendResponse({ ok: false, error: 'Failed to fetch JSON autofill profile from CRM.' });
          return;
        }
        const appData = await appResp.json();
        const profileData = await profileResp.json();
        sendResponse({ ok: true, appData, profileData });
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
        const resp = await fetch(apiOrigin + '/api/extension/portal-import', {
          method: 'POST',
          headers: {
            Authorization: 'Bearer ' + token,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(session),
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok) {
          sendResponse({ ok: false, error: data.error || ('CRM rejected import (' + resp.status + ')') });
          return;
        }
        sendResponse({ ok: true, studentId: data.studentId, fullName: data.fullName });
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

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg && msg.type === 'CRM_REQUEST_SYNC') {
      try {
        window.postMessage({ type: 'CRM_REQUEST_FRESH_CONFIG' }, window.location.origin);
      } catch {}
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
      fillApplicationFields(event.data.profileData);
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
    return true;
  }

  function isVisible(el) {
    if (!el || el.disabled) return false;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function getOwnHintText(el) {
    const labelEl = el.id ? document.querySelector('label[for="' + CSS.escape(el.id) + '"]') : null;
    const wrappingLabel = el.closest('label');
    const prevText = el.previousElementSibling ? el.previousElementSibling.textContent || '' : '';
    return (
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
    for (let depth = 0; depth < 3 && cur && cur !== document.body; depth++) {
      const inputsInside = cur.querySelectorAll('input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="checkbox"]):not([type="radio"])');
      if (inputsInside.length > 1) break;
      best = (cur.innerText || cur.textContent || '').slice(0, 120).toLowerCase();
      cur = cur.parentElement;
    }
    return (getOwnHintText(el) + ' ' + best).toLowerCase();
  }

  function isCaptchaLike(el) {
    const hint = getFieldContainerHint(el);
    return /verify|verification|captcha|vcode|checkcode|yzm|验证码|校验码|图形码/.test(hint);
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
    const allInputs = Array.from(
      document.querySelectorAll('input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="checkbox"]):not([type="radio"]):not([type="file"]):not([type="image"])')
    ).filter(isVisible);

    let pwdInputs = Array.from(document.querySelectorAll('input[type="password"]')).filter(isVisible);
    if (pwdInputs.length === 0) {
      pwdInputs = allInputs.filter((inp) => /pass|pwd|密码/.test(getFieldContainerHint(inp)));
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
      return /user|email|account|login|name|uname|phone|mobile|账号|邮箱|用户名|手机/.test(hint);
    }) || null;

    if (!userInput) {
      for (let i = pwdIdx - 1; i >= 0; i--) {
        const candidate = allInputs[i];
        const type = (candidate.type || 'text').toLowerCase();
        if ((type === 'text' || type === 'email' || type === 'tel' || type === '') && !isCaptchaLike(candidate) && !/search|搜索/.test(getOwnHintText(candidate))) {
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

  function fillApplicationFields(profile) {
    if (!profile) return 0;
    const fieldRules = [
      { keys: ['passportno', 'passportnumber', 'passport_no', 'passport'], val: profile.passport?.passportNumber },
      { keys: ['surname', 'lastname', 'familyname', 'last_name'], val: profile.passport?.surname },
      { keys: ['givenname', 'firstname', 'first_name'], val: profile.passport?.givenName },
      { keys: ['nationality', 'citizenship', 'country'], val: profile.passport?.nationality },
      { keys: ['placeofbirth', 'birthplace', 'pob'], val: profile.passport?.placeOfBirth },
      { keys: ['dateofbirth', 'dob', 'birthday', 'birthdate'], val: profile.passport?.dateOfBirth },
      { keys: ['issuedate', 'passportissue'], val: profile.passport?.issueDate },
      { keys: ['expirydate', 'expiredate', 'passportexpiry'], val: profile.passport?.expiryDate },
      { keys: ['province', 'state'], val: profile.contact?.addressProvince },
      { keys: ['city'], val: profile.contact?.addressCity },
      { keys: ['zip', 'postal'], val: profile.contact?.addressZip },
      { keys: ['drugtaking', 'drughistory'], val: profile.passport?.drugHistory },
      { keys: ['physicalstatus', 'healthstatus'], val: profile.passport?.physicalStatus },
      { keys: ['phone', 'mobile', 'tel'], val: profile.contact?.phone },
      { keys: ['email', 'mail'], val: profile.contact?.email },
      { keys: ['address', 'street', 'residence'], val: profile.contact?.address },
      { keys: ['fathername', 'father'], val: profile.parents?.father?.name },
      { keys: ['mothername', 'mother'], val: profile.parents?.mother?.name },
      { keys: ['refereename', 'recommendername'], val: profile.referee?.name },
      { keys: ['refereeaddress', 'recommenderaddress'], val: profile.referee?.address },
      { keys: ['refereephone', 'recommendertel'], val: profile.referee?.phone },
      { keys: ['school', 'university', 'institution'], val: profile.education?.institutionName },
      { keys: ['major', 'subject', 'program'], val: profile.education?.subjectMajor },
    ];

    const inputs = Array.from(document.querySelectorAll('input, textarea')).filter(
      (el) => isVisible(el) && el.type !== 'password' && el.type !== 'hidden' && !el.value
    );

    let count = 0;
    for (const inp of inputs) {
      const labelText = getFieldContainerHint(inp);
      const descriptor = (
        (inp.name || '') + ' ' + (inp.id || '') + ' ' + (inp.placeholder || '') + ' ' + labelText
      )
        .toLowerCase()
        .replace(/[^a-z0-9]/g, '');

      for (const rule of fieldRules) {
        if (!rule.val) continue;
        if (rule.keys.some((k) => descriptor.includes(k))) {
          setNativeInputValue(inp, rule.val);
          count++;
          break;
        }
      }
    }
    return count;
  }

  function showCornerBadge(appData, profileData, hasCaptcha) {
    if (window.top !== window.self) return;
    if (document.getElementById('crm-autofill-badge')) return;
    const box = document.createElement('div');
    box.id = 'crm-autofill-badge';
    box.style.cssText =
      'position:fixed;right:16px;bottom:16px;z-index:2147483647;background:#0B1F3A;color:#FAF7F0;border:1.5px solid #C9A24B;border-radius:12px;padding:10px 14px;font-family:system-ui,sans-serif;font-size:12px;box-shadow:0 10px 25px rgba(0,0,0,0.28);display:flex;align-items:center;gap:10px;';

    const label = document.createElement('span');
    label.textContent =
      'CRM: ' + (appData?.universityName || 'Portal') + (hasCaptcha ? ' (Enter CAPTCHA)' : ' Ready');
    label.style.fontWeight = '600';

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = 'Fill Form';
    btn.style.cssText =
      'background:#C9A24B;color:#0B1F3A;border:none;border-radius:7px;padding:5px 10px;font-weight:700;cursor:pointer;font-size:11px;';
    btn.onclick = () => {
      if (appData?.credentials) {
        fillLoginForm(appData.credentials.username, appData.credentials.password, false);
      }
      const n = fillApplicationFields(profileData);
      label.textContent = n > 0 ? 'Filled ' + n + ' field(s)!' : 'Login / Fields Checked';
    };

    const close = document.createElement('button');
    close.type = 'button';
    close.textContent = '✕';
    close.style.cssText = 'background:transparent;color:#94a3b8;border:none;cursor:pointer;font-size:13px;';
    close.onclick = () => box.remove();

    box.appendChild(label);
    box.appendChild(btn);
    box.appendChild(close);
    document.body.appendChild(box);
  }

  function runWithPayload(appData, profileData) {
    activeAppData = appData;
    activeProfileData = profileData;
    const creds = appData?.credentials || {};

    let attempts = 0;
    const tryFill = () => {
      attempts++;
      const res = fillLoginForm(creds.username, creds.password, true);
      fillApplicationFields(profileData);
      if (res.filled || attempts >= 1) {
        showCornerBadge(appData, profileData, res.hasCaptcha);
      }
      if (!res.filled && attempts < 14) {
        setTimeout(tryFill, 650);
      }
    };
    setTimeout(tryFill, 300);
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
