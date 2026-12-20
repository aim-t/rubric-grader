jest.mock('@forge/api', () => require('./mocks/forgeApi'));

const { requestConfluence, jsonResponse } = require('./mocks/forgeApi');
const { storageToText, getChildPages, getPage, userCan, addFooterComment } = require('../src/backend/confluence');

const urlOf = (call) => call[0].value;

describe('storageToText', () => {
  test('returns an empty string for empty, null or undefined input', () => {
    expect(storageToText('')).toBe('');
    expect(storageToText(null)).toBe('');
    expect(storageToText(undefined)).toBe('');
    expect(storageToText()).toBe('');
  });

  test('turns a rubric table into one line per row with cell separators', () => {
    const html =
      '<table><tbody>' +
      '<tr><th><p>Criterion</p></th><th><p>Max</p></th><th><p>Full credit</p></th></tr>' +
      '<tr><td><p>Method</p></td><td><p>4</p></td><td><p>Correct iteration</p></td></tr>' +
      '</tbody></table>';
    const text = storageToText(html);
    const lines = text.split('\n').filter((l) => l.trim());
    expect(lines.some((l) => /Criterion.*\|.*Max.*\|.*Full credit/.test(l))).toBe(true);
    expect(lines.some((l) => /Method.*\|.*4.*\|.*Correct iteration/.test(l))).toBe(true);
    expect(text).not.toMatch(/<|>/);
  });

  test('renders list items with dashes on separate lines', () => {
    expect(storageToText('<ul><li>First</li><li>Second</li></ul>')).toBe('- First\n- Second');
    expect(storageToText('<ol><li><p>One</p></li></ol>')).toContain('- One');
  });

  test('decodes named and numeric entities', () => {
    expect(storageToText('<p>a &lt; b &amp;&amp; c &gt; d &quot;q&quot; &#39;s&#39;</p>')).toBe(`a < b && c > d "q" 's'`);
    expect(storageToText('<p>x&nbsp;y &rsquo; &#8217; &#x2264; &mdash;</p>')).toBe('x y ’ ’ ≤ —');
  });

  test('does not double-decode escaped entities', () => {
    expect(storageToText('<p>&amp;lt;script&amp;gt;</p>')).toBe('&lt;script&gt;');
  });

  test('keeps unknown entities as they are', () => {
    expect(storageToText('<p>&bogus; &#xZZ;</p>')).toBe('&bogus; &#xZZ;');
  });

  test('keeps the text of code macros stored as CDATA', () => {
    const html =
      '<ac:structured-macro ac:name="code"><ac:plain-text-body><![CDATA[if x < 1 and y > 2:\n  print(x)]]></ac:plain-text-body></ac:structured-macro>';
    expect(storageToText(html)).toBe('if x < 1 and y > 2:\n  print(x)');
  });

  test('converts line breaks and collapses blank lines', () => {
    expect(storageToText('<p>a<br/>b</p><p></p><p></p><p></p><h2>c</h2>')).toBe('a\nb\n\nc');
  });
});

describe('getChildPages', () => {
  test('follows the _links.next cursor and builds each route correctly', async () => {
    const cursor = 'abc+/=def';
    requestConfluence
      .mockResolvedValueOnce(
        jsonResponse({
          results: [{ id: '11', title: 'Anna' }, { id: '12', title: 'Bence' }],
          _links: { next: `/wiki/api/v2/pages/100/children?limit=100&cursor=${encodeURIComponent(cursor)}` },
        })
      )
      .mockResolvedValueOnce(jsonResponse({ results: [{ id: '13', title: 'Clara' }], _links: {} }));

    const children = await getChildPages('100');

    expect(children).toEqual([
      { id: '11', title: 'Anna' },
      { id: '12', title: 'Bence' },
      { id: '13', title: 'Clara' },
    ]);
    expect(requestConfluence).toHaveBeenCalledTimes(2);
    expect(urlOf(requestConfluence.mock.calls[0])).toBe('/wiki/api/v2/pages/100/children?limit=100');
    // Encoded exactly once: the decoded cursor is passed to route``, which encodes it.
    expect(urlOf(requestConfluence.mock.calls[1])).toBe(
      `/wiki/api/v2/pages/100/children?limit=100&cursor=${encodeURIComponent(cursor)}`
    );
    expect(urlOf(requestConfluence.mock.calls[1])).not.toContain('%25');
  });

  test('stops when there is no next link and handles missing results', async () => {
    requestConfluence.mockResolvedValueOnce(jsonResponse({}));
    await expect(getChildPages('5')).resolves.toEqual([]);
    expect(requestConfluence).toHaveBeenCalledTimes(1);
  });

  test('throws a readable error on HTTP failure', async () => {
    requestConfluence.mockResolvedValueOnce(jsonResponse({ message: 'nope' }, 404));
    await expect(getChildPages('5')).rejects.toThrow(/Listing children of 5 failed \(404\)/);
  });

  test('rejects page IDs that try path manipulation', async () => {
    await expect(getChildPages('../admin')).rejects.toThrow(/path manipulation/);
  });
});

describe('getPage', () => {
  test('returns title, parentId and plain text', async () => {
    requestConfluence.mockResolvedValueOnce(
      jsonResponse({ id: '7', title: 'Anna', parentId: 100, body: { storage: { value: '<p>Hi &amp; bye</p>' } } })
    );
    await expect(getPage('7')).resolves.toEqual({ id: '7', title: 'Anna', parentId: '100', text: 'Hi & bye' });
    expect(urlOf(requestConfluence.mock.calls[0])).toBe('/wiki/api/v2/pages/7?body-format=storage');
  });

  test('handles a page with no body', async () => {
    requestConfluence.mockResolvedValueOnce(jsonResponse({ id: '7', title: 'Empty' }));
    await expect(getPage('7')).resolves.toMatchObject({ text: '', parentId: null });
  });
});

describe('userCan', () => {
  test('posts the accountId and operation and returns hasPermission', async () => {
    requestConfluence.mockResolvedValueOnce(jsonResponse({ hasPermission: true }));
    await expect(userCan('acc-1', '100', 'update')).resolves.toBe(true);
    const [r, init] = requestConfluence.mock.calls[0];
    expect(r.value).toBe('/wiki/rest/api/content/100/permission/check');
    expect(JSON.parse(init.body)).toEqual({ subject: { type: 'user', identifier: 'acc-1' }, operation: 'update' });
  });

  test('is false without an accountId, without calling Confluence', async () => {
    await expect(userCan(undefined, '100', 'read')).resolves.toBe(false);
    expect(requestConfluence).not.toHaveBeenCalled();
  });

  test('fails closed on an HTTP error', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    requestConfluence.mockResolvedValueOnce(jsonResponse({}, 403));
    await expect(userCan('acc-1', '100', 'read')).resolves.toBe(false);
  });
});

describe('addFooterComment', () => {
  test('posts storage-format HTML to the footer comments API', async () => {
    requestConfluence.mockResolvedValueOnce(jsonResponse({ id: 'c1' }));
    await addFooterComment('7', '<p>x</p>');
    const [r, init] = requestConfluence.mock.calls[0];
    expect(r.value).toBe('/wiki/api/v2/footer-comments');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({ pageId: '7', body: { representation: 'storage', value: '<p>x</p>' } });
  });
});
