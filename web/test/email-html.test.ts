import { describe, expect, it } from 'vitest';
import { type HtmlOptions, prepareHtml, textDocument } from '../src/features/reader/email-html';

const options: HtmlOptions = {
  remote: false,
  origin: 'https://mail.test',
  remoteUrl: (url) => `https://mail.test/image?url=${url}`,
  inline: (id) => (id === 'logo' ? 'https://mail.test/logo' : undefined),
};

const prepared = (source: string, more: Partial<HtmlOptions> = {}) =>
  prepareHtml(source, { ...options, ...more });

describe('the sender’s HTML', () => {
  it('drops scripts and handlers, holds back remote pictures, shows its own', () => {
    const { html, blocked } = prepared(
      '<p onclick="steal()">Hi</p><script>steal()</script><img src="https://tracker.test/p.gif"><img src="cid:logo"><a href="javascript:steal()">x</a><a href="https://example.com">y</a>',
    );
    expect(blocked).toBe(1);
    expect(html).not.toContain('steal');
    expect(html).not.toContain('tracker.test');
    expect(html).toContain('src="https://mail.test/logo"');
    expect(html).toContain('target="_blank"');
    expect(html).toContain("default-src 'none'");
  });

  it('drops frames, forms, refreshes and bases', () => {
    const { html } = prepared(
      '<head><base href="https://evil.test/"><meta http-equiv="refresh" content="0;url=https://evil.test/"></head><iframe src="https://evil.test/"></iframe><form action="https://evil.test/"><input name="password"></form><object data="x"></object><embed src="x"><link rel="stylesheet" href="https://evil.test/a.css">',
    );
    expect(html).not.toContain('evil.test');
    expect(html).not.toContain('password');
  });

  it('keeps no link into the app itself, and no ping', () => {
    const { html } = prepared(
      '<a href="/api/sign-out">a</a><a href="settings">b</a><a href="data:text/html,x">c</a><a href="//evil.test/x">d</a><a href="https://ok.test/" ping="https://tracker.test/">e</a><svg><a xlink:href=" javascript:steal()"><text>f</text></a></svg>',
    );
    expect(html).not.toContain('sign-out');
    expect(html).not.toContain('href="settings"');
    expect(html).not.toContain('data:text');
    expect(html).not.toContain('evil.test');
    expect(html).not.toContain('tracker.test');
    expect(html).not.toContain('steal');
    expect(html).toContain('href="https://ok.test/"');
  });

  it('asks before following the links of a doubtful sender', () => {
    const { html } = prepared('<a href="https://bank.test/login?a=1&b=2">Log in</a>', {
      askLinks: true,
    });
    expect(html).toContain(
      `href="https://mail.test/open-link?url=${encodeURIComponent('https://bank.test/login?a=1&b=2')}"`,
    );
  });

  it('loads remote pictures through the server once allowed', () => {
    const { html, blocked } = prepared('<img src="https://pictures.test/a.png" srcset="b 2x">', {
      remote: true,
    });
    expect(blocked).toBe(0);
    expect(html).toContain('src="https://mail.test/image?url=https://pictures.test/a.png"');
    expect(html).not.toContain('srcset');
  });

  // What the frame may load: the sender's CSS and attributes are bound by this alone.
  const loadable = (html: string) => /img-src ([^;]*);/.exec(html)?.[1];

  it('lets its styles and attributes load nothing of the app, remote pictures held back', () => {
    const { html } = prepared(
      '<head><style>body{background:url(/image?url=https://tracker.test/a)}</style></head><table background="/image?url=https://tracker.test/b"><tr><td style="background:image-set(\'/image?url=https://tracker.test/c\' 1x)">x</td></tr></table>',
    );
    expect(loadable(html)).toBe('data: blob:');
  });

  it('lets load exactly what it wrote: its own pictures, and the proxy once allowed', () => {
    const source = '<img src="cid:logo"><img src="https://pictures.test/a.png">';

    expect(loadable(prepared(source).html)).toBe('data: blob: https://mail.test/logo');
    expect(loadable(prepared(source, { remote: true }).html)).toBe(
      'data: blob: https://mail.test/logo https://mail.test/image',
    );
  });

  it('shows a text as text', () => {
    const html = textDocument('<img src=x> https://example.com');
    expect(html).toContain('&lt;img src=x&gt;');
    expect(html).toContain('<a href="https://example.com"');
  });
});
