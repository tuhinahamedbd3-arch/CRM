import { parseDownloadFilenameFromContentDisposition } from './guetFileRename';

export function buildPortalAutofillUrl(
  rawUrl: string,
  params: {
    token: string;
    applicationId: number;
    studentId: number;
    apiOrigin: string;
  }
): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;

  try {
    const url = new URL(withScheme);
    const hashParams = new URLSearchParams();
    hashParams.set('crm_ext_token', params.token);
    hashParams.set('crm_app', String(params.applicationId));
    hashParams.set('crm_student', String(params.studentId));
    hashParams.set('crm_api', params.apiOrigin);

    const existingHash = url.hash.replace(/^#/, '');
    url.hash = existingHash
      ? `${existingHash}&${hashParams.toString()}`
      : hashParams.toString();
    return url.toString();
  } catch {
    return withScheme;
  }
}

export async function detectExtensionVersion(): Promise<string> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return '';
  }
  const datasetVer = document.documentElement.dataset.crmExtensionReady || '';
  if (datasetVer) return datasetVer;

  return new Promise<string>((resolve) => {
    let settled = false;
    const finish = (ver: string) => {
      if (settled) return;
      settled = true;
      window.removeEventListener('message', onPong);
      resolve(ver);
    };
    const onPong = (ev: MessageEvent) => {
      if (ev.source === window && ev.data?.type === 'CRM_EXTENSION_PONG') {
        finish(String(ev.data.version || '1.0.0'));
      }
    };
    window.addEventListener('message', onPong);
    window.postMessage({ type: 'CRM_PING_EXTENSION' }, window.location.origin);
    window.setTimeout(() => finish(document.documentElement.dataset.crmExtensionReady || ''), 220);
  });
}

export async function syncPortalAutofillToExtension(params: {
  portalUrl: string;
  applicationId: number;
  studentId: number;
  universityName: string;
  majorName: string;
  username: string;
  password: string;
  profileData?: unknown;
}): Promise<{ extensionActive: boolean; extensionVersion: string }> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return { extensionActive: false, extensionVersion: '' };
  }

  const version = await detectExtensionVersion();
  if (!version) {
    return { extensionActive: false, extensionVersion: '' };
  }

  let targetHost = '';
  try {
    targetHost = new URL(
      /^https?:\/\//i.test(params.portalUrl)
        ? params.portalUrl
        : `http://${params.portalUrl}`
    ).hostname;
  } catch {
    targetHost = '';
  }

  const requestId = `req_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

  await new Promise<void>((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      window.removeEventListener('message', onMsg);
      resolve();
    };
    const onMsg = (ev: MessageEvent) => {
      if (
        ev.source === window &&
        ev.data?.type === 'CRM_PREPARE_AUTOFILL_ACK' &&
        ev.data?.requestId === requestId
      ) {
        done();
      }
    };
    window.addEventListener('message', onMsg);
    window.postMessage(
      {
        type: 'CRM_PREPARE_AUTOFILL',
        payload: {
          requestId,
          targetHost,
          appData: {
            applicationId: params.applicationId,
            studentId: params.studentId,
            universityName: params.universityName,
            majorName: params.majorName,
            portalUrl: params.portalUrl,
            credentials: {
              username: params.username,
              password: params.password,
            },
          },
          profileData: params.profileData || null,
        },
      },
      window.location.origin
    );
    window.setTimeout(done, 500);
  });

  return { extensionActive: true, extensionVersion: version };
}

export async function downloadCrmExtensionZip(
  getFreshToken: () => Promise<string | null>
): Promise<void> {
  const token = await getFreshToken();
  const resp = await fetch('/api/extension/download', {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!resp.ok) {
    throw new Error(`Extension download failed (${resp.status})`);
  }
  const blob = await resp.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'student-crm-autofill-extension.zip';
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export async function downloadApplicationOfflineForm(
  applicationId: number,
  getFreshToken: () => Promise<string | null>
): Promise<{ fileName: string }> {
  const token = await getFreshToken();
  const resp = await fetch(`/api/applications/${applicationId}/apply-offline-form`, {
    method: 'POST',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });

  if (!resp.ok) {
    let errMessage = `Offline form auto-fill failed (${resp.status})`;
    const rawText = await resp.text().catch(() => '');
    if (rawText) {
      try {
        const parsed = JSON.parse(rawText) as { error?: string };
        if (parsed?.error) errMessage = parsed.error;
      } catch {
        errMessage = rawText;
      }
    }
    throw new Error(errMessage);
  }

  const blob = await resp.blob();
  const disp = resp.headers.get('Content-Disposition') || '';
  const extFromMime = blob.type.includes('zip')
    ? 'zip'
    : blob.type.includes('wordprocessingml')
    ? 'docx'
    : blob.type.includes('pdf')
    ? 'pdf'
    : 'docx';
  const downloadName = parseDownloadFilenameFromContentDisposition(
    disp,
    `Offline_Form_${applicationId}.${extFromMime}`
  );

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = downloadName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);

  return { fileName: downloadName };
}
