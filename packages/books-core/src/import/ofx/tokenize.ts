/**
 * One tolerant tokenizer for OFX bodies: SGML 1.x (leaves left unclosed) and XML 2.x (every element closed). It gives
 * a small element tree and nothing else; `read.ts` decides what the tree means.
 *
 * Untrusted input stays cheap: one pass over the body, nesting capped at 32 aggregates, at most 200,000 elements, and
 * a leaf's text cut at 4,096 characters.
 */

export interface OfxElement {
  name: string;
  text: string | null;
  children: OfxElement[];
}

/** The body can't be read as OFX (too deep, too many elements, or no `<OFX>`). */
export class OfxSyntaxError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OfxSyntaxError";
  }
}

const MAX_DEPTH = 32;
const MAX_ELEMENTS = 200_000;
/** The tokenizer's own cap on a leaf's text; not the CSV reader's `MAX_CELL_LENGTH`. */
const MAX_TEXT = 4096;

/** Elements that hold other elements (the ofx-format findings §2). Any other empty tag is a tentative empty leaf. */
const AGGREGATES = new Set([
  "OFX",
  "SIGNONMSGSRSV1",
  "SONRS",
  "STATUS",
  "BANKMSGSRSV1",
  "STMTTRNRS",
  "STMTRS",
  "CREDITCARDMSGSRSV1",
  "CCSTMTTRNRS",
  "CCSTMTRS",
  "BANKACCTFROM",
  "CCACCTFROM",
  "BANKTRANLIST",
  "BANKTRANLISTP",
  "STMTTRN",
  "STMTTRNP",
  "PAYEE",
  "LEDGERBAL",
  "AVAILBAL",
  "BALLIST",
  "BAL",
  "CURRENCY",
  "ORIGCURRENCY",
  "BANKACCTTO",
  "CCACCTTO",
  "FI",
  "INVSTMTMSGSRSV1",
  "INVSTMTTRNRS",
  "INVSTMTRS",
]);

const NAMED_ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const ENTITY = /&(#x[0-9a-f]+|#\d+|[a-z]+);/gi;

/** Entities decoded once; an unknown name or an impossible code point stays as written. */
function decodeEntities(text: string): string {
  if (!text.includes("&")) return text;
  return text.replace(ENTITY, (match, body: string) => {
    if (body[0] !== "#") return NAMED_ENTITIES[body.toLowerCase()] ?? match;
    const code = body[1] === "x" || body[1] === "X" ? Number.parseInt(body.slice(2), 16) : Number(body.slice(1));
    const valid = Number.isInteger(code) && code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff);
    return valid ? String.fromCodePoint(code) : match;
  });
}

const TAG_NAME = /[A-Za-z_][\w.:-]*/y;
/** One greedy run of whitespace. Alone it never backtracks, so skipping by hand stays linear on long runs. */
const SPACE = /\s*/y;
const CLOSE_TAG = /<\/\s*([A-Za-z_][\w.:-]*)\s*>/y;

function skipSpace(src: string, at: number): number {
  SPACE.lastIndex = at;
  SPACE.exec(src);
  return SPACE.lastIndex;
}

type Tag = { kind: "open" | "self" | "close"; name: string };

interface Frame {
  el: OfxElement;
  /**
   * The latest tentative empty leaf of each name, still among this aggregate's children. Known limit: an unknown
   * wrapper nested in another of the same name (`<X><A>1</A><X><B>2</B></X></X>`) is misread, since the inner `<X>`
   * replaces the outer one here.
   */
  tentative: Map<string, OfxElement>;
  /** The greatest height among this aggregate's children (a leaf is 0). */
  childHeight: number;
}

class Tokenizer {
  private pos = 0;
  private count = 0;
  private readonly stack: Frame[];
  /** Each closed aggregate's height: 1 for one holding only leaves. Kept off the elements themselves. */
  private readonly heights = new WeakMap<OfxElement, number>();

  private readonly src: string;

  constructor(src: string) {
    this.src = src;
    this.stack = [{ el: { name: "", text: null, children: [] }, tentative: new Map(), childHeight: 0 }];
  }

  run(): OfxElement {
    const src = this.src;
    while (this.pos < src.length) {
      const lt = src.indexOf("<", this.pos);
      if (lt === -1) break;
      this.pos = lt;
      if (this.skipMarkup()) continue;
      const tag = this.readTag();
      if (tag === null) continue;
      if (tag.kind === "close") this.close(tag.name);
      else if (tag.kind === "self") this.add({ name: tag.name, text: "", children: [] });
      else this.open(tag.name);
    }
    const root = this.stack[0]?.el.children.find((el) => el.name === "OFX");
    if (!root) throw new OfxSyntaxError("This file has no statement in it.");
    return root;
  }

  /** Skips a comment, processing instruction, CDATA or declaration at `pos`; false if there is none. */
  private skipMarkup(): boolean {
    const src = this.src;
    const at = this.pos;
    const skipPast = (end: string): true => {
      const found = src.indexOf(end, at + 2);
      this.pos = found === -1 ? src.length : found + end.length;
      return true;
    };
    if (src.startsWith("<!--", at)) return skipPast("-->");
    if (src.startsWith("<![CDATA[", at)) return skipPast("]]>");
    if (src.startsWith("<?", at)) return skipPast("?>");
    if (src.startsWith("<!", at)) return skipPast(">");
    return false;
  }

  /** Reads the tag at `pos`. A `<` that starts no tag is stepped over (null). */
  private readTag(): Tag | null {
    const src = this.src;
    const closing = src[this.pos + 1] === "/";
    let at = this.pos + (closing ? 2 : 1);
    if (closing) at = skipSpace(src, at);
    TAG_NAME.lastIndex = at;
    const name = TAG_NAME.exec(src)?.[0];
    if (name === undefined) {
      this.pos += 1;
      return null;
    }
    at += name.length;
    // `>` or `/>`, with whitespace allowed around the slash.
    let end = skipSpace(src, at);
    const slash = src[end] === "/";
    if (slash) end = skipSpace(src, end + 1);
    if (src[end] === ">") {
      this.pos = end + 1;
      const kind = closing ? "close" : slash ? "self" : "open";
      return { kind, name: name.toUpperCase() };
    }
    // Something else before `>` (an attribute, say): accept the tag only if its `>` comes before the next `<`.
    const nextLt = src.indexOf("<", at);
    const gt = src.slice(at, nextLt === -1 ? src.length : nextLt).indexOf(">");
    if (gt === -1) {
      this.pos += 1;
      return null;
    }
    this.pos = at + gt + 1;
    const self = !closing && src[at + gt - 1] === "/";
    return { kind: closing ? "close" : self ? "self" : "open", name: name.toUpperCase() };
  }

  private open(name: string): void {
    const text = this.leafText();
    if (text !== null) {
      this.add({ name, text, children: [] });
      CLOSE_TAG.lastIndex = this.pos;
      const close = CLOSE_TAG.exec(this.src);
      if (close?.[1]?.toUpperCase() === name) this.pos = CLOSE_TAG.lastIndex;
      return;
    }
    const el: OfxElement = { name, text: null, children: [] };
    if (AGGREGATES.has(name)) {
      if (this.stack.length > MAX_DEPTH) throw new OfxSyntaxError("This file is nested too deeply to read.");
      this.add(el);
      this.stack.push({ el, tentative: new Map(), childHeight: 0 });
      return;
    }
    el.text = "";
    this.add(el);
    this.top().tentative.set(name, el);
  }

  /** The text right after an open tag (entities decoded, CDATA verbatim), or null when it is blank. */
  private leafText(): string | null {
    const src = this.src;
    const parts: string[] = [];
    let cdata = false;
    while (this.pos < src.length) {
      const lt = src.indexOf("<", this.pos);
      const end = lt === -1 ? src.length : lt;
      if (end > this.pos) parts.push(decodeEntities(src.slice(this.pos, end)));
      this.pos = end;
      if (lt === -1) break;
      if (src.startsWith("<![CDATA[", lt)) {
        const close = src.indexOf("]]>", lt + 9);
        parts.push(src.slice(lt + 9, close === -1 ? src.length : close));
        this.pos = close === -1 ? src.length : close + 3;
        cdata = true;
      } else if (src.startsWith("<!--", lt) || src.startsWith("<?", lt)) {
        this.skipMarkup();
      } else if (/[A-Za-z_/!]/.test(src[lt + 1] ?? "")) {
        break;
      } else {
        parts.push("<");
        this.pos = lt + 1;
      }
    }
    const text = parts.join("").trim();
    if (text === "" && !cdata) return null;
    return text.length > MAX_TEXT ? text.slice(0, MAX_TEXT) : text;
  }

  private close(name: string): void {
    for (let i = this.stack.length - 1; i >= 1; i--) {
      if (this.stack[i]?.el.name !== name) continue;
      while (this.stack.length > i) this.pop();
      return;
    }
    const frame = this.top();
    const tentative = frame.tentative.get(name);
    if (!tentative) return;
    frame.tentative.delete(name);
    const kids = frame.el.children;
    if (kids[kids.length - 1] === tentative) return; // `<MEMO></MEMO>`: an empty leaf
    this.promote(frame, tentative);
  }

  /** A tentative empty leaf closed after later siblings is an aggregate holding them (an unknown 2.x wrapper). */
  private promote(frame: Frame, el: OfxElement): void {
    const kids = frame.el.children;
    const moved = kids.splice(kids.lastIndexOf(el) + 1);
    let height = 1;
    for (const m of moved) {
      height = Math.max(height, this.heightOf(m) + 1);
      if (frame.tentative.get(m.name) === m) frame.tentative.delete(m.name);
    }
    if (this.stack.length - 1 + height > MAX_DEPTH) {
      throw new OfxSyntaxError("This file is nested too deeply to read.");
    }
    el.text = null;
    el.children = moved;
    this.heights.set(el, height);
    frame.childHeight = Math.max(frame.childHeight, height);
  }

  private pop(): void {
    const frame = this.stack.pop();
    if (!frame) return;
    const height = frame.childHeight + 1;
    this.heights.set(frame.el, height);
    const parent = this.top();
    parent.childHeight = Math.max(parent.childHeight, height);
  }

  private heightOf(el: OfxElement): number {
    return el.text === null ? (this.heights.get(el) ?? 1) : 0;
  }

  private add(el: OfxElement): void {
    this.count += 1;
    if (this.count > MAX_ELEMENTS) throw new OfxSyntaxError("This file is too large to read.");
    this.top().el.children.push(el);
  }

  private top(): Frame {
    const frame = this.stack[this.stack.length - 1];
    if (!frame) throw new OfxSyntaxError("This file can't be read.");
    return frame;
  }
}

/**
 * Tag names upper-cased. Leaves have `text` (possibly ""), aggregates have children. Throws OfxSyntaxError on caps
 * (depth, element count) and when the body has no `<OFX>` element.
 */
export function parseOfxBody(body: string): OfxElement {
  return new Tokenizer(body).run();
}

/** The first child with this name (case-insensitive), if any. */
export function child(el: OfxElement, name: string): OfxElement | undefined {
  const wanted = name.toUpperCase();
  return el.children.find((c) => c.name === wanted);
}

/** Every child with this name (case-insensitive), in order. */
export function children(el: OfxElement, name: string): OfxElement[] {
  const wanted = name.toUpperCase();
  return el.children.filter((c) => c.name === wanted);
}

/** The text of the first child leaf with this name, or null when there is none (or it is an aggregate). */
export function leaf(el: OfxElement, name: string): string | null {
  return child(el, name)?.text ?? null;
}
