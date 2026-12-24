/**
 * jsdom, with quick answers to plain selectors.
 *
 *   import { JSDOM } from './lib/jsdom.mjs';
 *
 * Half of recipe-sheet-page's processor time, and much of every page suite's,
 * went on querySelectorAll: jsdom's engine answers `#mode option` by visiting
 * the whole document. Here a selector made only of tags, ids, classes, plain
 * attribute tests, `:scope`, `:not(...)` of those, and descendant or child
 * steps is matched directly against jsdom's own nodes, starting from the id
 * when it names one. Anything else (another pseudo-class, a sibling step, an
 * odd character, a page in quirks mode, a selector that is not valid) goes to
 * jsdom's engine untouched, errors included.
 *
 * AMBI4_SELECT_CHECK=1 asks both and throws at the first difference; page-boot
 * and every page suite were run that way when this was written, and should be
 * again when jsdom moves.
 */
import { createRequire } from 'node:module';
import { JSDOM } from 'jsdom';

export { JSDOM };

let nodesOf = () => null;
/**
 * Close a page for good, in a suite that boots many. The page's own module
 * lives as long as the process does and remembers an element or two, and any
 * one element holds the whole document through its parents: about 50 MB a boot,
 * which the garbage collector then went over again and again (a third of
 * hostile-structure's processor time). So every node is let go of its
 * neighbours. Nothing of the page can be read afterwards: read it first.
 */
export function retire(win) {
  const part = nodesOf(win.document); // close() empties the document
  win.close();
  part?.();
}

/** Attributes whose VALUES html matches in any letter case: left to jsdom, but for `type`. */
const ANY_CASE = new Set(['accept', 'align', 'charset', 'checked', 'dir', 'direction', 'disabled', 'enctype', 'lang',
  'language', 'media', 'method', 'multiple', 'readonly', 'rel', 'rev', 'scope', 'selected', 'shape', 'target', 'text']);

const IDENT = '-?[_a-zA-Z][\\w-]*';
const PIECE = new RegExp([
  `#(${IDENT})`, `\\.(${IDENT})`,
  `\\[([a-z][a-z-]*)(?:([~^$*]?=)(?:"([^"\\\\\\n]*)"|'([^'\\\\\\n]*)'|(${IDENT})))?\\]`,
  `:not\\(((?:[^()"']|"[^"]*"|'[^']*')*)\\)`, '(:scope)(?![\\w-])', '(\\*)', '([a-z][a-z0-9]*)(?![\\w-])',
].join('|'), 'y');

/** Split on commas outside quotes and brackets. */
function commaParts(text) {
  const out = [''];
  let depth = 0;
  let quote = '';
  for (const c of text) {
    if (quote) { if (c === quote) quote = ''; } else if (c === '"' || c === "'") quote = c;
    else if (c === '[' || c === '(') depth += 1;
    else if (c === ']' || c === ')') depth -= 1;
    else if (c === ',' && !depth) { out.push(''); continue; }
    out[out.length - 1] += c;
  }
  return out;
}

/** One chain, `a > b c`, as compounds left to right with the step before each; null when it is not plain. */
function parseChain(text) {
  const chain = [];
  let rest = text.trim();
  let step = '';
  if (!rest || !/^[\x20-\x7e]+$/.test(rest)) return null;
  while (rest) {
    const compound = { step, tag: null, id: null, tests: [], scope: false };
    let at = 0;
    for (;;) {
      PIECE.lastIndex = at;
      const m = PIECE.exec(rest);
      if (!m) break;
      const [whole, id, cls, attr, op, dq, sq, bare, not, scope, star, tag] = m;
      if (id !== undefined) {
        if (compound.id !== null) return null;
        compound.id = id;
      } else if (cls !== undefined) compound.tests.push({ kind: 'class', name: cls });
      else if (attr !== undefined) {
        const value = dq ?? sq ?? bare;
        if (op && ANY_CASE.has(attr)) return null;
        if (op && op !== '=' && (!value || attr === 'type')) return null; // [a^=""] matches nothing: rare enough to pass on
        compound.tests.push({ kind: 'attr', name: attr, op: op || '', value });
      } else if (not !== undefined) {
        const inner = parseList(not);
        // Within :not only single compounds, so it needs no walk of its own.
        if (!inner || inner.some((c) => c.length !== 1 || c[0].scope)) return null;
        compound.tests.push({ kind: 'not', any: inner.map((c) => c[0]) });
      } else if (scope) compound.scope = true;
      else if (at !== 0) return null; // a tag or * comes first or not at all
      else if (tag !== undefined) compound.tag = tag;
      at += whole.length;
    }
    if (!at) return null;
    chain.push(compound);
    rest = rest.slice(at);
    if (!rest) break;
    const gap = /^(?: *> *| +)(?=\S)/.exec(rest);
    if (!gap) return null;
    step = gap[0].includes('>') ? '>' : ' ';
    rest = rest.slice(gap[0].length);
  }
  return chain;
}
function parseList(text) {
  const chains = commaParts(text).map(parseChain);
  return chains.some((c) => !c) ? null : chains;
}

/** Thrown when an element turns out to need jsdom's own engine after all. */
const PASS_ON = Symbol('ask jsdom');
const attrOf = (el, name) => {
  const entry = el._attributesByNameMap.get(name);
  return entry ? entry[0]._value : null;
};
function fits(el, compound, scope) {
  if (compound.scope && el !== scope) return false;
  if (compound.tag !== null && el._localName !== compound.tag) return false;
  if (compound.id !== null && attrOf(el, 'id') !== compound.id) return false;
  for (const test of compound.tests) {
    if (test.kind === 'class') {
      const value = attrOf(el, 'class');
      if (value === null || !value.includes(test.name)) return false;
      if (value !== test.name && !value.split(/[ \t\n\f\r]+/).includes(test.name)) return false;
    } else if (test.kind === 'attr') {
      const value = attrOf(el, test.name);
      if (value === null) return false;
      if (test.op === '' || (test.op === '=' && value === test.value)) continue;
      if (test.name === 'type' && value.toLowerCase() === test.value.toLowerCase()) throw PASS_ON;
      if (test.op === '=') return false;
      if (test.op === '^=' && !value.startsWith(test.value)) return false;
      if (test.op === '$=' && !value.endsWith(test.value)) return false;
      if (test.op === '*=' && !value.includes(test.value)) return false;
      if (test.op === '~=' && !value.split(/[ \t\n\f\r]+/).includes(test.value)) return false;
    } else if (test.any.some((one) => fits(el, one, scope))) return false;
  }
  return true;
}
const up = (el) => { const p = el.parentNode; return p && p.nodeType === 1 ? p : null; };
/** Does `el` end the chain, given that compound `i` and everything left of it must fit above? */
function chainFits(el, chain, scope, i = chain.length - 1) {
  if (!fits(el, chain[i], scope)) return false;
  if (!i) return true;
  if (chain[i].step === '>') { const p = up(el); return Boolean(p) && chainFits(p, chain, scope, i - 1); }
  for (let p = up(el); p; p = up(p)) if (chainFits(p, chain, scope, i - 1)) return true;
  return false;
}
const anyFits = (el, list, scope) => list.some((chain) => chainFits(el, chain, scope));

function install() {
  // By path from jsdom's own folder: these are its insides, not its interface.
  const inside = createRequire(createRequire(import.meta.url).resolve('jsdom'));
  const { domSymbolTree: tree } = inside('./jsdom/living/helpers/internal-constants.js');
  // jsdom's engine hands back the page's side of each node, so this does too.
  const { wrapperForImpl: seen, implForWrapper } = inside('./generated/idl/utils.js');
  const NodeList = inside('./generated/idl/NodeList.js');
  const protos = ['Document', 'DocumentFragment', 'Element'].map((name) => inside(`./jsdom/living/nodes/${name}-impl.js`).implementation.prototype);
  if (!protos.every((p) => typeof p.querySelectorAll === 'function') || typeof tree.firstChild !== 'function') return;

  nodesOf = (document) => {
    const nodes = tree.treeToArray(implForWrapper(document));
    return () => { for (const node of nodes) tree.remove(node); };
  };

  const parsed = new Map();
  /** The parsed list, or null when jsdom should answer. */
  const plain = (selectors, node) => {
    const text = String(selectors);
    let list = parsed.get(text);
    if (list === undefined) parsed.set(text, list = parseList(text));
    // Asked of a document, :scope is the root element: jsdom's to answer.
    if (!list || (node.nodeType !== 1 && text.includes(':scope'))) return null;
    const doc = node._ownerDocument;
    if (doc._parsingMode !== 'html' || !doc.documentElement || doc.compatMode !== 'CSS1Compat') return null;
    return list;
  };

  const holds = (outer, el) => { for (let p = el; p; p = p.parentNode) if (p === outer) return true; return false; };
  /** Every element under `root` a chain picks, in tree order; the first alone when `one`. */
  const select = (root, list, one) => {
    const doc = root._ownerDocument;
    // Under a unique id, only what hangs from it needs looking at.
    let from = root;
    let self = false;
    if (list.length === 1 && (root === doc || root._attached)) {
      const [chain] = list;
      const i = chain.findLastIndex((c) => c.id !== null);
      if (i >= 0) {
        const known = doc._byIdCache._map.get(chain[i].id);
        if (!known) return [];
        if (known.count === 1) {
          const el = doc._byIdCache.get(chain[i].id);
          if (!el) return [];
          if (i === chain.length - 1) return el !== root && holds(root, el) && chainFits(el, chain, root) ? [el] : [];
          if (!holds(el, root)) {
            if (!holds(root, el)) return [];
            from = el;
          }
        }
      }
    }
    const out = [];
    let node = tree.firstChild(from);
    while (node) {
      if (node.nodeType === 1 && anyFits(node, list, root)) {
        out.push(node);
        if (one) return out;
      }
      let next = tree.firstChild(node);
      while (!next && node && node !== from) {
        next = tree.nextSibling(node);
        if (!next) node = tree.parent(node);
      }
      if (node === from) break;
      node = next;
    }
    return out;
  };

  const CHECK = process.env.AMBI4_SELECT_CHECK === '1';
  const tally = { quick: 0, passed: 0 };
  if (CHECK) process.on('exit', () => process.stderr.write(`selectors: ${tally.quick} quick, all as jsdom answers; ${tally.passed} passed on\n`));
  /** Wrap one method: `quick(list, node)` where the selector is plain, jsdom's own otherwise. */
  const wrap = (proto, name, quick, list) => {
    const own = proto[name];
    proto[name] = function answered(selectors) {
      const chains = plain(selectors, this);
      let answer;
      if (chains) {
        try { answer = quick(this, chains); } catch (err) { if (err !== PASS_ON) throw err; answer = undefined; }
      }
      if (answer === undefined) { if (CHECK) tally.passed += 1; return own.call(this, selectors); }
      if (CHECK) {
        tally.quick += 1;
        const theirs = own.call(this, selectors);
        // One fault of jsdom's own is not copied: a.querySelector('div #x') can
        // hand back an #x that is not inside a.
        const outside = name === 'querySelector' && theirs && !holds(this, implForWrapper(theirs));
        const same = outside || (list ? theirs.length === answer.length && answer.every((el, i) => theirs.item(i) === el) : theirs === answer);
        if (!same) {
          process.stderr.write(`lib/jsdom.mjs and jsdom disagree on ${name}(${JSON.stringify(selectors)})\n`);
          process.exit(9);
        }
      }
      return list ? NodeList.createImpl(this._globalObject, [], { nodes: answer }) : answer;
    };
  };
  for (const proto of protos) {
    wrap(proto, 'querySelectorAll', (node, chains) => select(node, chains, false).map(seen), true);
    wrap(proto, 'querySelector', (node, chains) => select(node, chains, true).map(seen)[0] ?? null);
  }
  const element = protos[2];
  wrap(element, 'matches', (node, chains) => anyFits(node, chains, node));
  wrap(element, 'closest', (node, chains) => {
    for (let el = node; el; el = up(el)) if (anyFits(el, chains, node)) return seen(el);
    return null;
  });
}
try { install(); } catch (err) {
  // A newer jsdom, arranged differently inside: slower, not wrong.
  process.stderr.write(`lib/jsdom.mjs: jsdom's own selectors only (${err.message})\n`);
}
