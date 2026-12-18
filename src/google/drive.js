import { ApiError } from '../utils/errors.js';

const FOLDER_MIME = 'application/vnd.google-apps.folder';

/**
 * Thin wrapper over the Google Drive REST API (v3) for file organization.
 */
export class DriveApi {
  /** @param {import('./http.js').GoogleApiClient} client */
  constructor(client) {
    this.client = client;
  }

  /**
   * Verify that a destination folder exists, is a folder, and is not trashed.
   * @param {string} folderId
   * @returns {Promise<void>}
   * @throws {ApiError}
   */
  async assertFolder(folderId) {
    let file;
    try {
      file = await this.client.request({
        op: 'files.get', service: 'drive', path: `/drive/v3/files/${encodeURIComponent(folderId)}`,
        query: { fields: 'id,mimeType,trashed', supportsAllDrives: true },
      });
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        throw new ApiError('The configured Drive destination folder is not accessible.', {
          status: 404,
          hint: 'The narrow `drive.file` authorization can only use folders created by this tool. Run `sheet-tools drive create-folder "<name>"` and use the printed ID.',
        });
      }
      throw err;
    }
    if (file.mimeType !== FOLDER_MIME || file.trashed) {
      throw new ApiError('drive.destinationFolderId does not point to an active Drive folder.', { status: 400 });
    }
  }

  /**
   * Create a folder owned by this application (visible under `drive.file`).
   * @param {string} name
   * @returns {Promise<{id: string, url: string}>}
   */
  async createFolder(name) {
    const folder = await this.client.request({
      op: 'files.create', service: 'drive', method: 'POST', path: '/drive/v3/files', idempotent: false,
      query: { fields: 'id,webViewLink', supportsAllDrives: true },
      body:  { name, mimeType: FOLDER_MIME },
    });
    return { id: folder.id, url: folder.webViewLink };
  }

  /**
   * Move a file into a folder, replacing its current parents. Idempotent.
   * @param {string} fileId
   * @param {string} folderId
   * @returns {Promise<void>}
   */
  async moveToFolder(fileId, folderId) {
    const current = await this.client.request({
      op: 'files.get', service: 'drive', path: `/drive/v3/files/${encodeURIComponent(fileId)}`,
      query: { fields: 'parents', supportsAllDrives: true },
    });
    const parents = (current.parents ?? []).filter((id) => id !== folderId);
    await this.client.request({
      op: 'files.update', service: 'drive', method: 'PATCH', path: `/drive/v3/files/${encodeURIComponent(fileId)}`,
      query: {
        addParents: folderId, removeParents: parents.length ? parents.join(',') : undefined,
        fields: 'id,parents', supportsAllDrives: true,
      },
      body: {},
    });
  }
}
