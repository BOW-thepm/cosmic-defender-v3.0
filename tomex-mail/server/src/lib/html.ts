import sanitizeHtml from 'sanitize-html';

const color = [/^#[0-9a-f]{3,8}$/i, /^rgba?\([\d\s.,%/]+\)$/i, /^[a-z]{3,20}$/i];
const length = [/^-?[\d.]+(px|em|rem|%|pt)?( -?[\d.]+(px|em|rem|%|pt)?){0,3}$/, /^auto$/, /^0 auto$/];
const styles = {
  color, 'background-color': color, background: color,
  'text-align': [/^(left|right|center|justify)$/],
  'text-decoration': [/^(underline|line-through|none)$/],
  'font-weight': [/^(bold|normal|[1-9]00)$/], 'font-style': [/^(italic|normal)$/],
  'font-size': length, 'line-height': length, 'font-family': [/^[\w\s,'"-]+$/],
  padding: length, 'padding-top': length, 'padding-right': length, 'padding-bottom': length, 'padding-left': length,
  margin: length, 'margin-top': length, 'margin-right': length, 'margin-bottom': length, 'margin-left': length,
  width: length, 'max-width': length, height: length, 'border-radius': length,
  border: [/^[\w\s#().,]+$/], 'border-top': [/^[\w\s#().,]+$/], 'border-bottom': [/^[\w\s#().,]+$/], 'border-left': [/^[\w\s#().,]+$/],
  'border-collapse': [/^collapse$/], 'vertical-align': [/^\w+$/], display: [/^(block|inline-block|inline|table|table-cell)$/],
};

/** Allow-list sanitiser for everything that enters a mailbox: received mail, drafts and signatures. */
export function cleanHtml(html: string): string {
  return sanitizeHtml(html, {
    allowedTags: [
      'p', 'div', 'span', 'br', 'hr', 'a', 'b', 'strong', 'i', 'em', 'u', 's', 'strike', 'del', 'sub', 'sup', 'small', 'font', 'center',
      'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'blockquote', 'pre', 'code', 'img',
      'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th', 'caption',
    ],
    allowedAttributes: {
      a: ['href', 'title', 'target', 'rel'],
      img: ['src', 'alt', 'width', 'height'],
      font: ['color', 'size'],
      ol: ['start'],
      '*': ['style', 'align', 'valign', 'bgcolor', 'width', 'height', 'cellpadding', 'cellspacing', 'border', 'colspan', 'rowspan', 'dir', 'lang'],
    },
    allowedStyles: { '*': styles },
    allowedSchemes: ['http', 'https', 'mailto', 'tel'],
    allowedSchemesByTag: { img: ['http', 'https', 'cid'] },
    allowProtocolRelative: false,
    nestingLimit: 100,
    transformTags: { a: sanitizeHtml.simpleTransform('a', { target: '_blank', rel: 'noopener noreferrer nofollow' }) },
  });
}

const ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&nbsp;': ' ' };

export function htmlToText(html: string): string {
  const broken = html
    .replace(/<(br|hr)\b[^>]*>/gi, '\n')
    .replace(/<li\b[^>]*>/gi, '\n• ')
    .replace(/<\/(p|div|h[1-6]|blockquote|tr|table|ul|ol|pre)>/gi, '\n');
  return sanitizeHtml(broken, { allowedTags: [], allowedAttributes: {}, nestingLimit: 100 })
    .replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (m) => ENTITIES[m]!)
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export const escapeHtml = (text: string) =>
  text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

export const textToHtml = (text: string) =>
  text.split(/\r?\n\r?\n/).map((p) => `<p>${escapeHtml(p).replace(/\r?\n/g, '<br>')}</p>`).join('');

export const previewOf = (text: string) => text.replace(/\s+/g, ' ').trim().slice(0, 180);
