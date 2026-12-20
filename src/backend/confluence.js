import api, { route } from '@forge/api';

const NAMED_ENTITIES = {
  nbsp: ' ',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  rsquo: '’',
  lsquo: '‘',
  rdquo: '”',
  ldquo: '“',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  times: '×',
  minus: '−',
  le: '≤',
  ge: '≥',
  deg: '°',
  amp: '&',
};

function decodeEntities(text) {
  // Single pass, so "&amp;lt;" becomes the literal text "&lt;" and is not decoded twice.
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, name) => {
    if (name[0] === '#') {
      const code = name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      try {
        return String.fromCodePoint(code);
      } catch {
        return match;
      }
    }
    const decoded = NAMED_ENTITIES[name.toLowerCase()];
    return decoded === undefined ? match : decoded;
  });
}

const escapeForTags = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// Small HTML-to-text converter for Confluence storage format.
export function storageToText(html) {
  if (!html) return '';
  return decodeEntities(
    String(html)
      // Code macros keep their text in CDATA, which may contain "<" and ">".
      .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_, inner) => escapeForTags(inner))
      // Table cells usually wrap their text in <p>. Keep each row on one line.
      .replace(/<t([dh])(\s[^>]*)?>([\s\S]*?)<\/t\1>/gi, (_, tag, attrs, inner) =>
        `<t${tag}>${inner.replace(/<br\s*\/?>|<\/(p|h[1-6]|li|div|pre|blockquote)>/gi, ' ').replace(/<li[^>]*>/gi, '')}</t${tag}>`
      )
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|h[1-6]|li|tr|div|pre|blockquote)>/gi, '\n')
      .replace(/<li[^>]*>/gi, '- ')
      .replace(/<\/t[dh]>/gi, ' | ')
      .replace(/<[^>]+>/g, '')
  )
    .replace(/ \| *\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

async function readJson(res, what) {
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`${what} failed (${res.status}): ${body.slice(0, 300)}`);
  }
  return res.json();
}

const JSON_HEADERS = { Accept: 'application/json' };

export async function getPage(pageId) {
  const res = await api
    .asApp()
    .requestConfluence(route`/wiki/api/v2/pages/${pageId}?body-format=storage`, { headers: JSON_HEADERS });
  const page = await readJson(res, `Reading page ${pageId}`);
  return {
    id: page.id,
    title: page.title,
    parentId: page.parentId ? String(page.parentId) : null,
    text: storageToText(page.body?.storage?.value),
  };
}

export async function getChildPages(pageId) {
  const children = [];
  let cursor;
  do {
    const r = cursor
      ? route`/wiki/api/v2/pages/${pageId}/children?limit=100&cursor=${cursor}`
      : route`/wiki/api/v2/pages/${pageId}/children?limit=100`;
    const res = await api.asApp().requestConfluence(r, { headers: JSON_HEADERS });
    const data = await readJson(res, `Listing children of ${pageId}`);
    children.push(...(data.results || []).map((p) => ({ id: p.id, title: p.title })));
    const next = data._links?.next;
    // route`` URL-encodes interpolated values, so pass the decoded cursor to avoid double encoding.
    cursor = next ? new URL(next, 'https://x').searchParams.get('cursor') || undefined : undefined;
  } while (cursor);
  return children;
}

// Checks, as the app, whether a user may perform an operation on a page.
// The accountId must come from the trusted Forge context, never from LLM input.
export async function userCan(accountId, pageId, operation) {
  if (!accountId) return false;
  const res = await api.asApp().requestConfluence(route`/wiki/rest/api/content/${pageId}/permission/check`, {
    method: 'POST',
    headers: { ...JSON_HEADERS, 'Content-Type': 'application/json' },
    body: JSON.stringify({ subject: { type: 'user', identifier: accountId }, operation }),
  });
  if (!res.ok) {
    console.warn(`Permission check on ${pageId} returned ${res.status}`);
    return false;
  }
  const data = await res.json();
  return data.hasPermission === true;
}

export async function addFooterComment(pageId, storageHtml) {
  const res = await api.asApp().requestConfluence(route`/wiki/api/v2/footer-comments`, {
    method: 'POST',
    headers: { ...JSON_HEADERS, 'Content-Type': 'application/json' },
    body: JSON.stringify({ pageId, body: { representation: 'storage', value: storageHtml } }),
  });
  return readJson(res, `Commenting on page ${pageId}`);
}
