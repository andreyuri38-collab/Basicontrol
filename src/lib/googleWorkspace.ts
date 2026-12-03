// Google Workspace (Drive & Sheets) client-side API & in-memory token management

export const WORKSPACE_SCOPES: string[] = [
  'https://www.googleapis.com/auth/drive',
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/drive.readonly',
  'https://www.googleapis.com/auth/spreadsheets',
  'https://www.googleapis.com/auth/spreadsheets.readonly',
  'https://www.googleapis.com/auth/drive.activity',
  'https://www.googleapis.com/auth/drive.activity.readonly',
  'https://www.googleapis.com/auth/drive.appdata',
  'https://www.googleapis.com/auth/drive.apps.readonly',
  'https://www.googleapis.com/auth/drive.install',
  'https://www.googleapis.com/auth/drive.meet.readonly',
  'https://www.googleapis.com/auth/drive.metadata',
  'https://www.googleapis.com/auth/drive.metadata.readonly',
  'https://www.googleapis.com/auth/drive.photos.readonly',
  'https://www.googleapis.com/auth/drive.scripts',
];

// In-memory OAuth access token cache ONLY (never stored in localStorage/sessionStorage)
let cachedAccessToken: string | null = null;

export const setWorkspaceAccessToken = (token: string | null) => {
  cachedAccessToken = token;
};

export const getWorkspaceAccessToken = (): string | null => {
  return cachedAccessToken;
};

export const clearWorkspaceAccessToken = () => {
  cachedAccessToken = null;
};

export class WorkspaceAuthError extends Error {
  constructor(message = 'Sessão do Google Workspace expirada ou não autorizada.') {
    super(message);
    this.name = 'WorkspaceAuthError';
  }
}

async function workspaceFetch(url: string, options: RequestInit = {}): Promise<Response> {
  const token = getWorkspaceAccessToken();
  if (!token) {
    throw new WorkspaceAuthError('Conecte sua conta Google para acessar o Drive e Planilhas.');
  }

  const headers = new Headers(options.headers || {});
  headers.set('Authorization', `Bearer ${token}`);

  const res = await fetch(url, { ...options, headers });

  if (res.status === 401) {
    clearWorkspaceAccessToken();
    throw new WorkspaceAuthError('Token de acesso expirado. Conecte-se novamente com o Google.');
  }

  return res;
}

async function parseGoogleResponse<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let message = `Erro ${res.status} na API do Google`;
    try {
      const errBody = await res.json();
      if (errBody?.error?.message) {
        message = errBody.error.message;
      }
    } catch {
      // ignore json parse error
    }
    throw new Error(message);
  }
  if (res.status === 204) {
    return {} as T;
  }
  return res.json() as Promise<T>;
}

// --- Google Drive API v3 ---

export interface DriveFile {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  modifiedTime?: string;
  webViewLink?: string;
  iconLink?: string;
  parents?: string[];
  trashed?: boolean;
}

export const DRIVE_MIME_FOLDER = 'application/vnd.google-apps.folder';
export const DRIVE_MIME_SHEET = 'application/vnd.google-apps.spreadsheet';
export const DRIVE_MIME_DOC = 'application/vnd.google-apps.document';

export async function listDriveFiles(params: {
  folderId?: string;
  searchQuery?: string;
  mimeTypeFilter?: string;
  pageSize?: number;
  pageToken?: string;
} = {}): Promise<{ files: DriveFile[]; nextPageToken?: string }> {
  const { folderId = 'root', searchQuery = '', mimeTypeFilter = 'all', pageSize = 50, pageToken } = params;

  const qParts: string[] = ['trashed = false'];

  if (searchQuery.trim()) {
    const escaped = searchQuery.trim().replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    qParts.push(`name contains '${escaped}'`);
  } else if (folderId) {
    qParts.push(`'${folderId}' in parents`);
  }

  if (mimeTypeFilter === 'folders') {
    qParts.push(`mimeType = '${DRIVE_MIME_FOLDER}'`);
  } else if (mimeTypeFilter === 'spreadsheets') {
    qParts.push(`mimeType = '${DRIVE_MIME_SHEET}'`);
  } else if (mimeTypeFilter === 'pdfs') {
    qParts.push(`(mimeType = 'application/pdf' or mimeType = '${DRIVE_MIME_DOC}')`);
  } else if (mimeTypeFilter === 'images') {
    qParts.push(`mimeType contains 'image/'`);
  }

  const url = new URL('https://www.googleapis.com/drive/v3/files');
  url.searchParams.set('q', qParts.join(' and '));
  url.searchParams.set('pageSize', String(pageSize));
  url.searchParams.set('orderBy', 'folder,modifiedTime desc');
  url.searchParams.set(
    'fields',
    'nextPageToken,files(id,name,mimeType,size,modifiedTime,webViewLink,iconLink,parents,trashed)'
  );
  url.searchParams.set('supportsAllDrives', 'true');
  url.searchParams.set('includeItemsFromAllDrives', 'true');
  if (pageToken) {
    url.searchParams.set('pageToken', pageToken);
  }

  const res = await workspaceFetch(url.toString());
  return parseGoogleResponse<{ files: DriveFile[]; nextPageToken?: string }>(res);
}

export async function createDriveFolder(name: string, parentId = 'root'): Promise<DriveFile> {
  const res = await workspaceFetch(
    'https://www.googleapis.com/drive/v3/files?fields=id,name,mimeType,modifiedTime,webViewLink,parents',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name,
        mimeType: DRIVE_MIME_FOLDER,
        parents: parentId ? [parentId] : undefined,
      }),
    }
  );
  return parseGoogleResponse<DriveFile>(res);
}

export async function uploadFileToDrive(params: {
  file: Blob;
  fileName: string;
  mimeType: string;
  parentId?: string;
}): Promise<DriveFile> {
  const { file, fileName, mimeType, parentId = 'root' } = params;
  const metadata = {
    name: fileName,
    mimeType,
    parents: parentId ? [parentId] : undefined,
  };

  const form = new FormData();
  form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
  form.append('file', file);

  const res = await workspaceFetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,size,modifiedTime,webViewLink,parents',
    {
      method: 'POST',
      body: form,
    }
  );
  return parseGoogleResponse<DriveFile>(res);
}

export async function renameDriveFile(fileId: string, newName: string): Promise<DriveFile> {
  const res = await workspaceFetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=id,name,mimeType,modifiedTime,webViewLink`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: newName }),
    }
  );
  return parseGoogleResponse<DriveFile>(res);
}

export async function moveDriveFileToFolder(fileId: string, addParentId: string, removeParentId?: string): Promise<DriveFile> {
  const url = new URL(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`);
  url.searchParams.set('addParents', addParentId);
  if (removeParentId) {
    url.searchParams.set('removeParents', removeParentId);
  }
  url.searchParams.set('fields', 'id,name,mimeType,parents,webViewLink');
  const res = await workspaceFetch(url.toString(), {
    method: 'PATCH',
  });
  return parseGoogleResponse<DriveFile>(res);
}

export async function trashDriveFile(fileId: string): Promise<DriveFile> {
  const res = await workspaceFetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=id,name,trashed`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ trashed: true }),
    }
  );
  return parseGoogleResponse<DriveFile>(res);
}

export async function deleteDriveFilePermanently(fileId: string): Promise<void> {
  const res = await workspaceFetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`,
    {
      method: 'DELETE',
    }
  );
  await parseGoogleResponse<Record<string, unknown>>(res);
}

export async function downloadDriveFile(fileId: string): Promise<Blob> {
  const res = await workspaceFetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`
  );
  if (!res.ok) {
    throw new Error(`Falha ao baixar arquivo (${res.status})`);
  }
  return res.blob();
}

// --- Google Sheets API v4 ---

export interface SheetTabInfo {
  sheetId: number;
  title: string;
  rowCount?: number;
  columnCount?: number;
}

export interface SpreadsheetMetadata {
  spreadsheetId: string;
  spreadsheetUrl: string;
  title: string;
  sheets: SheetTabInfo[];
}

export async function getSpreadsheetMetadata(spreadsheetId: string): Promise<SpreadsheetMetadata> {
  const url = new URL(`https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}`);
  url.searchParams.set(
    'fields',
    'spreadsheetId,spreadsheetUrl,properties.title,sheets(properties(sheetId,title,gridProperties(rowCount,columnCount)))'
  );

  const res = await workspaceFetch(url.toString());
  const data = await parseGoogleResponse<{
    spreadsheetId: string;
    spreadsheetUrl: string;
    properties?: { title?: string };
    sheets?: Array<{
      properties?: {
        sheetId?: number;
        title?: string;
        gridProperties?: { rowCount?: number; columnCount?: number };
      };
    }>;
  }>(res);

  return {
    spreadsheetId: data.spreadsheetId,
    spreadsheetUrl: data.spreadsheetUrl,
    title: data.properties?.title || 'Planilha sem título',
    sheets: (data.sheets || []).map((s, idx) => ({
      sheetId: s.properties?.sheetId ?? idx,
      title: s.properties?.title || `Aba ${idx + 1}`,
      rowCount: s.properties?.gridProperties?.rowCount,
      columnCount: s.properties?.gridProperties?.columnCount,
    })),
  };
}

function formatA1SheetRef(sheetTitle: string, cellRange = 'A1:Z500'): string {
  const escapedTitle = sheetTitle.replace(/'/g, "''");
  return `'${escapedTitle}'!${cellRange}`;
}

export async function getSheetValues(
  spreadsheetId: string,
  sheetTitle: string,
  cellRange = 'A1:Z500'
): Promise<string[][]> {
  const range = formatA1SheetRef(sheetTitle, cellRange);
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}`;
  const res = await workspaceFetch(url);
  const data = await parseGoogleResponse<{ values?: string[][] }>(res);
  return data.values || [];
}

export async function updateSheetValues(
  spreadsheetId: string,
  sheetTitle: string,
  cellRange: string,
  values: (string | number | boolean)[][]
): Promise<{ updatedCells?: number; updatedRows?: number }> {
  const range = formatA1SheetRef(sheetTitle, cellRange);
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}?valueInputOption=USER_ENTERED`;
  const res = await workspaceFetch(url, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      range,
      majorDimension: 'ROWS',
      values,
    }),
  });
  return parseGoogleResponse<{ updatedCells?: number; updatedRows?: number }>(res);
}

export async function clearSheetValues(spreadsheetId: string, sheetTitle: string, cellRange = 'A1:Z5000'): Promise<void> {
  const range = formatA1SheetRef(sheetTitle, cellRange);
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}:clear`;
  const res = await workspaceFetch(url, {
    method: 'POST',
  });
  await parseGoogleResponse(res);
}

export async function appendSheetRows(
  spreadsheetId: string,
  sheetTitle: string,
  rows: (string | number | boolean)[][]
): Promise<{ updates?: { updatedRows?: number } }> {
  const range = formatA1SheetRef(sheetTitle, 'A1');
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`;
  const res = await workspaceFetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      majorDimension: 'ROWS',
      values: rows,
    }),
  });
  return parseGoogleResponse<{ updates?: { updatedRows?: number } }>(res);
}

export interface SheetCreateTabInput {
  title: string;
  headers: string[];
  rows: (string | number | boolean)[][];
}

export async function createFormattedSpreadsheet(
  title: string,
  tabs: SheetCreateTabInput[],
  folderId?: string
): Promise<SpreadsheetMetadata> {
  const res = await workspaceFetch('https://sheets.googleapis.com/v4/spreadsheets', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      properties: { title },
      sheets: tabs.map((tab, index) => ({
        properties: {
          sheetId: index + 1,
          title: tab.title,
          gridProperties: {
            frozenRowCount: 1,
          },
        },
      })),
    }),
  });

  const created = await parseGoogleResponse<{
    spreadsheetId: string;
    spreadsheetUrl: string;
    properties?: { title?: string };
    sheets?: Array<{ properties?: { sheetId?: number; title?: string } }>;
  }>(res);

  const spreadsheetId = created.spreadsheetId;

  // Populate values for each tab
  const valueRanges = tabs.map((tab) => ({
    range: formatA1SheetRef(tab.title, 'A1'),
    majorDimension: 'ROWS',
    values: [tab.headers, ...tab.rows],
  }));

  await workspaceFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        valueInputOption: 'USER_ENTERED',
        data: valueRanges,
      }),
    }
  ).then(parseGoogleResponse);

  // Format header rows cleanly (orange brand accent + bold white text + auto-resize)
  const formatRequests: Record<string, unknown>[] = [];
  tabs.forEach((tab, index) => {
    const sheetId = created.sheets?.[index]?.properties?.sheetId ?? index + 1;
    formatRequests.push({
      repeatCell: {
        range: {
          sheetId,
          startRowIndex: 0,
          endRowIndex: 1,
          startColumnIndex: 0,
          endColumnIndex: tab.headers.length,
        },
        cell: {
          userEnteredFormat: {
            backgroundColor: { red: 0.917, green: 0.345, blue: 0.047 },
            textFormat: {
              foregroundColor: { red: 1, green: 1, blue: 1 },
              bold: true,
              fontSize: 10,
            },
            horizontalAlignment: 'LEFT',
            verticalAlignment: 'MIDDLE',
          },
        },
        fields: 'userEnteredFormat(backgroundColor,textFormat,horizontalAlignment,verticalAlignment)',
      },
    });
    formatRequests.push({
      autoResizeDimensions: {
        dimensions: {
          sheetId,
          dimension: 'COLUMNS',
          startIndex: 0,
          endIndex: tab.headers.length,
        },
      },
    });
  });

  if (formatRequests.length > 0) {
    await workspaceFetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}:batchUpdate`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requests: formatRequests }),
      }
    ).then(parseGoogleResponse);
  }

  // Optionally move into chosen Drive folder
  if (folderId && folderId !== 'root') {
    await moveDriveFileToFolder(spreadsheetId, folderId, 'root');
  }

  return {
    spreadsheetId,
    spreadsheetUrl: created.spreadsheetUrl,
    title: created.properties?.title || title,
    sheets: (created.sheets || []).map((s, idx) => ({
      sheetId: s.properties?.sheetId ?? idx + 1,
      title: s.properties?.title || tabs[idx].title,
    })),
  };
}

export function extractSpreadsheetIdFromInput(input: string): string {
  const trimmed = input.trim();
  const match = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  if (match && match[1]) {
    return match[1];
  }
  return trimmed;
}
