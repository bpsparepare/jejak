// Google Apps Script khusus Upload Google Docs (bisa di-deploy di akun Google B)
// Deploy > New deployment > Web app (Execute as: Me | Who has access: Anyone)

// Jalankan fungsi ini SEKALI dari editor Apps Script (pilih "otorisasiUlang" lalu klik Run)
// agar izin Google Drive (baca & tulis) serta UrlFetchApp disetujui pada akun ini.
function otorisasiUlang() {
  const token = ScriptApp.getOAuthToken();
  const rootName = DriveApp.getRootFolder().getName();
  const infoRes = UrlFetchApp.fetch(
    'https://www.googleapis.com/oauth2/v3/tokeninfo?access_token=' + encodeURIComponent(token),
    { muteHttpExceptions: true }
  );
  const info = JSON.parse(infoRes.getContentText() || '{}');
  const scopes = String(info.scope || '').split(/\s+/).filter(Boolean);
  const hasFullDrive = scopes.indexOf('https://www.googleapis.com/auth/drive') !== -1;
  Logger.log('Drive root: ' + rootName);
  Logger.log('Scopes aktif: ' + scopes.join(', '));
  Logger.log('Izin tulis Drive penuh: ' + (hasFullDrive ? 'OK' : 'BELUM (hanya readonly — atur oauthScopes di appsscript.json)'));
}

// Referensi fungsi tulis DriveApp agar Apps Script otomatis meminta scope penuh (drive), bukan drive.readonly
function _requireDriveWriteScope_(folder, blob) {
  return folder.createFile(blob);
}

function extractFolderId(input) {
  const s = String(input || '').trim();
  if (!s) return '';
  let m = s.match(/\/folders\/([a-zA-Z0-9_-]+)/);
  if (m) return m[1];
  m = s.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  if (m) return m[1];
  if (/^[a-zA-Z0-9_-]{10,}$/.test(s)) return s;
  return '';
}

function driveApi(url, options, token) {
  const opt = Object.assign({}, options || {});
  opt.headers = Object.assign({}, opt.headers || {}, { Authorization: 'Bearer ' + token });
  opt.muteHttpExceptions = true;
  const resp = UrlFetchApp.fetch(url, opt);
  const status = resp.getResponseCode();
  const text = resp.getContentText();
  let json = null;
  try { json = JSON.parse(text); } catch (_) {}
  return { ok: status >= 200 && status < 300, status: status, text: text, json: json };
}

function uploadDocToFolder(d) {
  const folderId = extractFolderId(d.folder_id || d.folder_url);
  if (!folderId) return out({ ok: false, error: 'Link atau ID folder Google Drive tidak valid' });
  const fileName = String(d.file_name || '').trim();
  if (!fileName) return out({ ok: false, error: 'Nama file laporan kosong' });
  if (!d.data) return out({ ok: false, error: 'Data dokumen kosong' });

  const token = ScriptApp.getOAuthToken();
  const folderRes = driveApi(
    'https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(folderId) +
    '?supportsAllDrives=true&fields=id,name,mimeType,capabilities(canAddChildren)',
    { method: 'get' },
    token
  );
  if (!folderRes.ok || !folderRes.json) {
    return out({
      ok: false,
      error: 'Folder Google Drive tidak dapat diakses. Pastikan link benar dan akses folder diatur "Siapa saja yang memiliki link" sebagai Editor.'
    });
  }
  if (folderRes.json.mimeType !== 'application/vnd.google-apps.folder') {
    return out({ ok: false, error: 'Link yang dimasukkan bukan folder Google Drive.' });
  }
  if (folderRes.json.capabilities && folderRes.json.capabilities.canAddChildren === false) {
    return out({
      ok: false,
      error: 'Tidak memiliki izin Editor pada folder tujuan. Pastikan akses folder diatur sebagai Editor.'
    });
  }

  const docxBytes = Utilities.base64Decode(d.data);
  const escapedName = fileName.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  const q = "'" + folderId + "' in parents and name = '" + escapedName + "' and trashed = false";
  const listRes = driveApi(
    'https://www.googleapis.com/drive/v3/files?q=' + encodeURIComponent(q) +
    '&supportsAllDrives=true&includeItemsFromAllDrives=true&fields=files(id,name,mimeType)',
    { method: 'get' },
    token
  );
  const existing = (listRes.ok && listRes.json && Array.isArray(listRes.json.files)) ? listRes.json.files : [];

  let replacedDoc = null;
  for (let i = 0; i < existing.length; i++) {
    const f = existing[i];
    const trashRes = driveApi(
      'https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(f.id) + '?supportsAllDrives=true',
      { method: 'patch', contentType: 'application/json', payload: JSON.stringify({ trashed: true }) },
      token
    );
    if (!trashRes.ok && !replacedDoc && f.mimeType === 'application/vnd.google-apps.document') {
      const updRes = driveApi(
        'https://www.googleapis.com/upload/drive/v3/files/' + encodeURIComponent(f.id) +
        '?uploadType=media&supportsAllDrives=true&fields=id,name,mimeType,webViewLink',
        {
          method: 'patch',
          contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          payload: docxBytes
        },
        token
      );
      if (updRes.ok && updRes.json && updRes.json.id) replacedDoc = updRes.json;
    }
  }
  if (replacedDoc) {
    return out({
      ok: true,
      file_id: replacedDoc.id,
      file_name: replacedDoc.name || fileName,
      mime_type: replacedDoc.mimeType,
      view_link: replacedDoc.webViewLink || ('https://docs.google.com/document/d/' + replacedDoc.id + '/edit')
    });
  }

  const boundary = 'jejak_' + Utilities.getUuid().replace(/-/g, '');
  const metaPart =
    '--' + boundary + '\r\n' +
    'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
    JSON.stringify({
      name: fileName,
      mimeType: 'application/vnd.google-apps.document',
      parents: [folderId]
    }) + '\r\n' +
    '--' + boundary + '\r\n' +
    'Content-Type: application/vnd.openxmlformats-officedocument.wordprocessingml.document\r\n\r\n';
  const closePart = '\r\n--' + boundary + '--';

  const payload = Utilities.newBlob(metaPart, 'text/plain', 'meta').getBytes()
    .concat(docxBytes)
    .concat(Utilities.newBlob(closePart, 'text/plain', 'close').getBytes());

  const upRes = driveApi(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&supportsAllDrives=true&fields=id,name,mimeType,webViewLink',
    {
      method: 'post',
      contentType: 'multipart/related; boundary=' + boundary,
      payload: payload
    },
    token
  );
  if (!upRes.ok || !upRes.json || !upRes.json.id) {
    const errMsg = (upRes.json && upRes.json.error && upRes.json.error.message) || upRes.text || ('HTTP ' + upRes.status);
    return out({ ok: false, error: 'Gagal membuat Google Docs: ' + errMsg });
  }
  return out({
    ok: true,
    file_id: upRes.json.id,
    file_name: upRes.json.name || fileName,
    mime_type: upRes.json.mimeType,
    view_link: upRes.json.webViewLink || ('https://docs.google.com/document/d/' + upRes.json.id + '/edit')
  });
}

function doPost(e) {
  try {
    const d = JSON.parse(e.postData.contents);
    return uploadDocToFolder(d);
  } catch (err) { return out({ ok: false, error: String(err) }); }
}

function out(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
