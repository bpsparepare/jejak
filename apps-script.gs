// Google Apps Script: Deploy > New deployment > Web app (atau Manage deployments > Edit > New version)
// Execute as: Me | Who has access: Anyone
const FOLDER_ID = '1N5H-Uv3_jJo-u3ialRPGDlTLtKPvYR5K';

function inFolder(item, targetId, depth) {
  if (depth > 5) return false;
  const parents = item.getParents();
  while (parents.hasNext()) {
    const p = parents.next();
    if (p.getId() === targetId || inFolder(p, targetId, depth + 1)) return true;
  }
  return false;
}

function doGet(e) {
  try {
    const id = e && e.parameter && String(e.parameter.id || '').trim();
    if (!id) return out({ ok: false, error: 'Parameter id wajib diisi' });
    const file = DriveApp.getFileById(id);
    let allowed = inFolder(file, FOLDER_ID, 0);
    if (!allowed) {
      try {
        const acc = file.getSharingAccess();
        allowed = (acc === DriveApp.Access.ANYONE || acc === DriveApp.Access.ANYONE_WITH_LINK);
      } catch (_) {}
    }
    if (!allowed) return out({ ok: false, error: 'File tidak berada di folder JEJAK dan tidak dibagikan publik' });
    const blob = file.getBlob();
    const rawMime = blob.getContentType() || '';
    const mime = rawMime.indexOf('image/') === 0 ? rawMime.split(';')[0].trim() : 'image/jpeg';
    return out({
      ok: true,
      mime: mime,
      data: Utilities.base64Encode(blob.getBytes())
    });
  } catch (err) { return out({ ok: false, error: String(err) }); }
}

function doPost(e) {
  try {
    const d = JSON.parse(e.postData.contents);
    const blob = Utilities.newBlob(Utilities.base64Decode(d.data), d.mime || 'image/jpeg', d.file_name);
    const file = DriveApp.getFolderById(FOLDER_ID).createFile(blob);
    return out({ ok: true, file_id: file.getId(), file_name: file.getName(),
      view_link: 'https://drive.google.com/file/d/' + file.getId() + '/view' });
  } catch (err) { return out({ ok: false, error: String(err) }); }
}
function out(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
