// ---
// name: paint-order.test.mjs
// description: Script paint-order.test.mjs for hihi-slides.
// version: "1.0.0"
// updated: "2026.12.30"
// ---
import assert from 'node:assert/strict';
import test from 'node:test';
import { draw } from '../app/engine.mjs';

class SVGNode {
  constructor(tagName) { Object.assign(this, { tagName, children: [], dataset: {}, style: {}, moves: 0 }); }
  get firstChild() { return this.children[0] || null; }
  get nextSibling() { return this.parentNode?.children[this.parentNode.children.indexOf(this) + 1] || null; }
  setAttribute() {}
  removeAttribute() {}
  insertBefore(node, child) {
    node.remove();
    this.children.splice(child === null ? this.children.length : this.children.indexOf(child), 0, node);
    node.parentNode = this;
    this.moves++;
  }
  appendChild(node) { this.insertBefore(node, null); }
  remove() {
    if (!this.parentNode) return;
    this.parentNode.children.splice(this.parentNode.children.indexOf(this), 1);
    this.parentNode = null;
  }
}

test('unchanged long scenes do not move SVG nodes, while changed z-order is honored', () => {
  globalThis.document = { createElementNS: (_ns, tag) => new SVGNode(tag) };
  const svg = new SVGNode('svg');
  const items = Array.from({length: 500}, (_, i) => ({kind: 'rect', id: `r${i}`, x: i, y: i, w: 6, h: 5}));
  draw(svg, items, {});
  const before = svg.moves;
  draw(svg, items, {});
  assert.equal(svg.moves - before, 0);
  draw(svg, [...items.slice(1), items[0]], {});
  assert.deepEqual(svg.children.slice(1).map(node => node.dataset.nodeId), [...items.slice(1), items[0]].map(node => node.id));
});