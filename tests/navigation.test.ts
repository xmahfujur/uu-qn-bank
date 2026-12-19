import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import PaperSearch from '../src/components/PaperSearch';
import { PaperShiftButtons } from '../src/components/PaperShiftControls';

test('paper search offers a mobile search key, course directory and clear action', () => {
  const render = (value: string) => renderToStaticMarkup(createElement(PaperSearch, { value, onChange() {} }));
  const empty = render('');
  assert.match(empty, /role="search"/);
  assert.match(empty, /enterKeyHint="search"/i);
  assert.match(empty, /href="\/papers"/);
  assert.match(empty, /Course<\/a>/);
  assert.doesNotMatch(empty, /aria-label="Clear search"/);
  const query = render('CSE & Math');
  assert.match(query, /value="CSE &amp; Math"/);
  assert.match(query, /aria-label="Clear search"/);
});

test('shift buttons expose one selection at a time', () => {
  for (const value of ['All', 'Day', 'Evening'] as const) {
    const html = renderToStaticMarkup(createElement(PaperShiftButtons, { id: 'test', value, onChange() {} }));
    assert.match(html, /aria-label="Filter by shift"/);
    assert.equal(html.match(/<button /g)?.length, 3);
    const selected = html.split('</button>').filter(button => button.includes('aria-pressed="true"'));
    assert.equal(selected.length, 1);
    assert.ok(selected[0].includes('<span>' + value + '</span>'));
  }
});
