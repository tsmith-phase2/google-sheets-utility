import http from 'node:http';

/**
 * In-process fake of the subset of Google Sheets / Drive APIs used by sheet-tools. It enforces the
 * constraints that matter (grid bounds, RAW input, freeze limits) and supports fault injection.
 */
export class MockGoogle {
  constructor() {
    this.spreadsheets = new Map();
    this.folders      = new Map();
    this.calls        = [];
    this.faults       = [];
    this.nextId       = 1;
    this.server       = http.createServer((req, res) => this.#handle(req, res));
  }

  async start() {
    await new Promise((resolve) => this.server.listen(0, '127.0.0.1', resolve));
    const url = `http://127.0.0.1:${this.server.address().port}`;
    this.baseUrls = { sheets: url, drive: url };
    return this;
  }

  async stop() {
    this.server.closeAllConnections();
    await new Promise((resolve) => this.server.close(resolve));
  }

  /** Make the next `count` matching requests fail. `match` is tested against "METHOD path". */
  fail(match, status, { count = 1, body, headers = {} } = {}) {
    this.faults.push({ match, status, count, body, headers });
  }

  callsTo(pattern) {
    return this.calls.filter((call) => pattern.test(`${call.method} ${call.path}`));
  }

  seedSpreadsheet({ title = 'Existing', sheets }) {
    const id = `seed${this.nextId++}`.padEnd(20, 'x');
    this.spreadsheets.set(id, {
      id, title, namedRanges: [],
      sheets: sheets.map((sheet) => ({
        properties: { sheetId: sheet.sheetId, title: sheet.title, gridProperties: { rowCount: sheet.rows, columnCount: sheet.columns } },
        values: sheet.values ?? [], bandedRanges: sheet.bandedRanges ?? [], protectedRanges: sheet.protectedRanges ?? [],
        conditionalFormats: [], merges: [], charts: [], filterViews: [],
      })),
      batches: [],
    });
    if (sheets.some((s) => s.namedRanges)) this.spreadsheets.get(id).namedRanges = sheets.flatMap((s) => s.namedRanges ?? []);
    return id;
  }

  async #handle(req, res) {
    const url    = new URL(req.url, 'http://x');
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const raw    = Buffer.concat(chunks).toString('utf8');
    const body   = raw ? JSON.parse(raw) : undefined;
    const path   = decodeURIComponent(url.pathname);
    const key    = `${req.method} ${path}`;
    this.calls.push({ method: req.method, path, query: Object.fromEntries(url.searchParams), ranges: url.searchParams.getAll('ranges'), body, auth: req.headers.authorization });

    const send = (status, json, headers = {}) => {
      res.writeHead(status, { 'content-type': 'application/json', ...headers });
      res.end(json === undefined ? '' : JSON.stringify(json));
    };

    if (this.deny?.(req.headers.authorization, path)) {
      return send(404, { error: { code: 404, message: 'File not found.', status: 'NOT_FOUND' } });
    }
    const fault = this.faults.find((f) => f.count > 0 && key.includes(f.match));
    if (fault) {
      fault.count -= 1;
      return send(fault.status, fault.body ?? { error: { code: fault.status, message: 'injected', status: 'INJECTED' } }, fault.headers);
    }

    try {
      const result = this.#route(req.method, path, url, body);
      return send(result.status ?? 200, result.json, result.headers);
    } catch (err) {
      return send(err.status ?? 500, { error: { code: err.status ?? 500, message: err.message, status: err.reason ?? 'ERROR' } });
    }
  }

  #fail(status, message, reason) { throw Object.assign(new Error(message), { status, reason }); }

  #sheet(id) {
    const ss = this.spreadsheets.get(id) ?? this.#fail(404, 'Requested entity was not found.', 'NOT_FOUND');
    return ss;
  }

  #route(method, path, url, body) {
    if (method === 'POST' && path === '/v4/spreadsheets') {
      const id = `mock${this.nextId++}`.padEnd(20, 'x');
      const grid = { ...body.sheets[0].properties.gridProperties };
      const ss = {
        id, title: body.properties.title, namedRanges: [], batches: [],
        sheets: [{ properties: { sheetId: 1000 + this.nextId, title: body.sheets[0].properties.title, gridProperties: grid },
          values: [], bandedRanges: [], protectedRanges: [], conditionalFormats: [], merges: [], charts: [], filterViews: [] }],
      };
      this.spreadsheets.set(id, ss);
      return { json: { spreadsheetId: id, spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${id}/edit`, sheets: [{ properties: ss.sheets[0].properties }] } };
    }

    let m = /^\/v4\/spreadsheets\/([^/:]+)\/values\/(.+)$/.exec(path);
    if (m && method === 'PUT') {
      if (url.searchParams.get('valueInputOption') !== 'RAW') this.#fail(400, 'valueInputOption must be RAW', 'INVALID_ARGUMENT');
      const ss = this.#sheet(m[1]);
      const range = /^'((?:[^']|'')+)'!A(\d+)$/.exec(m[2]);
      const tab = ss.sheets.find((s) => s.properties.title === range[1].replaceAll("''", "'"));
      const start = Number(range[2]) - 1;
      const grid = tab.properties.gridProperties;
      if (start + body.values.length > grid.rowCount || Math.max(...body.values.map((r) => r.length)) > grid.columnCount) {
        this.#fail(400, 'Range exceeds grid limits.', 'INVALID_ARGUMENT');
      }
      body.values.forEach((row, i) => { tab.values[start + i] = row; });
      return { json: { updatedRows: body.values.length } };
    }

    m = /^\/v4\/spreadsheets\/([^/:]+):batchUpdate$/.exec(path);
    if (m && method === 'POST') {
      const ss = this.#sheet(m[1]);
      ss.batches.push(body.requests);
      for (const request of body.requests) {
        if (request.updateSpreadsheetProperties) ss.title = request.updateSpreadsheetProperties.properties.title;
        const props = request.updateSheetProperties?.properties;
        if (props) {
          const tab = ss.sheets.find((s) => s.properties.sheetId === props.sheetId);
          const grid = props.gridProperties;
          if (grid?.frozenRowCount !== undefined && grid.frozenRowCount >= tab.properties.gridProperties.rowCount) {
            this.#fail(400, "You can't freeze all visible rows.", 'INVALID_ARGUMENT');
          }
          Object.assign(tab.properties.gridProperties, grid);
        }
        if (request.addBanding) {
          const tab = ss.sheets.find((s) => s.properties.sheetId === request.addBanding.bandedRange.range.sheetId);
          if (tab.bandedRanges.length) this.#fail(400, 'Banded range overlaps an existing one.', 'INVALID_ARGUMENT');
          tab.bandedRanges.push({ bandedRangeId: 500, ...request.addBanding.bandedRange });
        }
        if (request.deleteBanding) {
          for (const tab of ss.sheets) tab.bandedRanges = tab.bandedRanges.filter((b) => b.bandedRangeId !== request.deleteBanding.bandedRangeId);
        }
      }
      return { json: { spreadsheetId: ss.id } };
    }

    m = /^\/v4\/spreadsheets\/([^/:]+)\/values:batchGet$/.exec(path);
    if (m && method === 'GET') {
      const ss = this.#sheet(m[1]);
      const titles = url.searchParams.getAll('ranges').map((r) => r.slice(1, -1).replaceAll("''", "'"));
      return { json: { valueRanges: titles.map((t) => ({ values: ss.sheets.find((s) => s.properties.title === t).values })) } };
    }

    m = /^\/v4\/spreadsheets\/([^/:]+)$/.exec(path);
    if (m && method === 'GET') {
      const ss = this.#sheet(m[1]);
      return { json: {
        spreadsheetId: ss.id, namedRanges: ss.namedRanges,
        sheets: ss.sheets.map(({ values: _values, ...rest }) => rest),
      } };
    }

    if (method === 'POST' && path === '/drive/v3/files') {
      const id = `folder${this.nextId++}`.padEnd(20, 'x');
      this.folders.set(id, { id, name: body.name });
      return { json: { id, webViewLink: `https://drive.google.com/drive/folders/${id}` } };
    }
    m = /^\/drive\/v3\/files\/([^/]+)$/.exec(path);
    if (m && method === 'GET') {
      if (this.folders.has(m[1])) return { json: { id: m[1], mimeType: 'application/vnd.google-apps.folder', trashed: false } };
      if (this.spreadsheets.has(m[1])) return { json: { parents: this.spreadsheets.get(m[1]).parents ?? ['root'] } };
      this.#fail(404, 'File not found.', 'notFound');
    }
    if (m && method === 'PATCH') {
      const ss = this.#sheet(m[1]);
      ss.parents = [url.searchParams.get('addParents')];
      return { json: { id: m[1], parents: ss.parents } };
    }
    return this.#fail(404, `No route for ${method} ${path}`, 'NOT_FOUND');
  }
}
