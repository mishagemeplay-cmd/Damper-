export interface DriveFile {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  modifiedTime?: string;
  webViewLink?: string;
  appProperties?: Record<string, string>;
}

export class DriveAuthError extends Error {
  constructor(message = 'Сессия Google Drive истекла. Войдите снова.') {
    super(message);
    this.name = 'DriveAuthError';
  }
}

const DRIVE_API = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3/files';
const APP_FOLDER_NAME = 'SO Dumps';

function escapeQueryString(str: string): string {
  return str.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

async function checkResponse(resp: Response): Promise<Response> {
  if (resp.status === 401) {
    throw new DriveAuthError();
  }
  if (!resp.ok) {
    let errText = `Ошибка Google Drive (${resp.status})`;
    try {
      const data = await resp.json();
      if (data?.error?.message) {
        errText = data.error.message;
      }
    } catch {
      // keep default message
    }
    throw new Error(errText);
  }
  return resp;
}

export async function listDriveSoFiles(token: string, search = ''): Promise<DriveFile[]> {
  const parts = ["trashed = false", "mimeType != 'application/vnd.google-apps.folder'"];
  const trimmed = search.trim();
  if (trimmed) {
    parts.push(`name contains '${escapeQueryString(trimmed)}'`);
  } else {
    parts.push("name contains '.so'");
  }
  const q = encodeURIComponent(parts.join(' and '));
  const fields = encodeURIComponent('files(id,name,mimeType,size,modifiedTime,webViewLink,appProperties)');
  const resp = await checkResponse(
    await fetch(`${DRIVE_API}/files?q=${q}&fields=${fields}&pageSize=50&orderBy=modifiedTime desc`, {
      headers: { Authorization: `Bearer ${token}` },
    })
  );
  const data = (await resp.json()) as { files?: DriveFile[] };
  return data.files ?? [];
}

export async function listDriveMetadataFiles(token: string, search = ''): Promise<DriveFile[]> {
  const parts = ["trashed = false", "mimeType != 'application/vnd.google-apps.folder'"];
  const trimmed = search.trim();
  if (trimmed) {
    parts.push(`name contains '${escapeQueryString(trimmed)}'`);
  } else {
    parts.push("(name contains 'metadata' or name contains '.dat')");
  }
  const q = encodeURIComponent(parts.join(' and '));
  const fields = encodeURIComponent('files(id,name,mimeType,size,modifiedTime,webViewLink,appProperties)');
  const resp = await checkResponse(
    await fetch(`${DRIVE_API}/files?q=${q}&fields=${fields}&pageSize=50&orderBy=modifiedTime desc`, {
      headers: { Authorization: `Bearer ${token}` },
    })
  );
  const data = (await resp.json()) as { files?: DriveFile[] };
  return data.files ?? [];
}

export async function listSavedDumps(token: string): Promise<DriveFile[]> {
  const q = encodeURIComponent("trashed = false and appProperties has { key='app' and value='elfdump' }");
  const fields = encodeURIComponent('files(id,name,mimeType,size,modifiedTime,webViewLink,appProperties)');
  const resp = await checkResponse(
    await fetch(`${DRIVE_API}/files?q=${q}&fields=${fields}&pageSize=50&orderBy=modifiedTime desc`, {
      headers: { Authorization: `Bearer ${token}` },
    })
  );
  const data = (await resp.json()) as { files?: DriveFile[] };
  return data.files ?? [];
}

export async function downloadDriveFile(token: string, fileId: string): Promise<ArrayBuffer> {
  const resp = await checkResponse(
    await fetch(`${DRIVE_API}/files/${encodeURIComponent(fileId)}?alt=media`, {
      headers: { Authorization: `Bearer ${token}` },
    })
  );
  return resp.arrayBuffer();
}

export async function downloadDriveTextFile(token: string, fileId: string): Promise<string> {
  const resp = await checkResponse(
    await fetch(`${DRIVE_API}/files/${encodeURIComponent(fileId)}?alt=media`, {
      headers: { Authorization: `Bearer ${token}` },
    })
  );
  return resp.text();
}

async function getOrCreateDumpFolder(token: string): Promise<string | null> {
  const q = encodeURIComponent(
    `name = '${APP_FOLDER_NAME}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`
  );
  const resp = await checkResponse(
    await fetch(`${DRIVE_API}/files?q=${q}&fields=files(id,name)&pageSize=5`, {
      headers: { Authorization: `Bearer ${token}` },
    })
  );
  const data = (await resp.json()) as { files?: Array<{ id: string }> };
  if (data.files && data.files.length > 0) {
    return data.files[0].id;
  }

  const createResp = await checkResponse(
    await fetch(`${DRIVE_API}/files`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: APP_FOLDER_NAME,
        mimeType: 'application/vnd.google-apps.folder',
        appProperties: { app: 'elfdump' },
      }),
    })
  );
  const created = (await createResp.json()) as { id?: string };
  return created.id ?? null;
}

export async function saveDumpToDrive(
  token: string,
  fileName: string,
  content: string,
  mimeType = 'text/plain',
  sourceLibrary = ''
): Promise<DriveFile> {
  const folderId = await getOrCreateDumpFolder(token);
  const metadata: Record<string, unknown> = {
    name: fileName,
    mimeType,
    appProperties: {
      app: 'elfdump',
      ...(sourceLibrary ? { sourceLibrary: sourceLibrary.slice(0, 100) } : {}),
    },
  };
  if (folderId) {
    metadata.parents = [folderId];
  }

  const boundary = 'elfdump_boundary_' + Math.random().toString(36).slice(2);
  const body =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: ${mimeType}; charset=UTF-8\r\n\r\n` +
    `${content}\r\n` +
    `--${boundary}--`;

  const resp = await checkResponse(
    await fetch(`${DRIVE_UPLOAD_API}?uploadType=multipart&fields=id,name,mimeType,size,modifiedTime,webViewLink`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body,
    })
  );
  return (await resp.json()) as DriveFile;
}

export async function updateDumpInDrive(
  token: string,
  fileId: string,
  content: string,
  mimeType = 'text/plain'
): Promise<DriveFile> {
  const resp = await checkResponse(
    await fetch(
      `${DRIVE_UPLOAD_API}/${encodeURIComponent(fileId)}?uploadType=media&fields=id,name,mimeType,size,modifiedTime,webViewLink`,
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': `${mimeType}; charset=UTF-8`,
        },
        body: content,
      }
    )
  );
  return (await resp.json()) as DriveFile;
}

export async function deleteDriveFile(token: string, fileId: string): Promise<void> {
  await checkResponse(
    await fetch(`${DRIVE_API}/files/${encodeURIComponent(fileId)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    })
  );
}
