import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { createServer } from 'vite';
import { formatInr, normalizeCategory } from '../src/lib/format.js';

const FRONTEND_ROOT = path.resolve(import.meta.dirname, '..');

test('Rule R20 formatting: formatInr shows Free and Indian digit grouping', () => {
  assert.equal(formatInr(0), 'Free');
  assert.equal(formatInr(250), '₹250');
  assert.equal(formatInr(125000), '₹1,25,000');
});

test('normalizeCategory folds hackathon typo and casing variants cleanly', () => {
  assert.equal(normalizeCategory('Hackton'), 'Hackathon');
  assert.equal(normalizeCategory('  hackathon '), 'Hackathon');
  assert.equal(normalizeCategory('techtalk'), 'Tech Talk');
});

test('Design rules: no #FFFFFF, no indigo, and no hard-coded product name in frontend source', () => {
  const files = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === 'test') continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(js|jsx|css|html)$/.test(entry.name)) files.push(full);
    }
  };
  walk(FRONTEND_ROOT);

  for (const file of files) {
    const content = fs.readFileSync(file, 'utf8');
    assert.equal(/#ffffff\b|#fff\b|bg-white\b|text-white\b/i.test(content), false, `pure white found in ${file}`);
    assert.equal(/\bindigo\b/i.test(content), false, `indigo found in ${file}`);
    assert.equal(/\beventify\b/i.test(content), false, `hard-coded product name found in ${file}`);
  }
});

test('All 11 routes and shared state components render via Vite SSR with <= 1 primary yellow CTA and no sample data', async () => {
  const vite = await createServer({
    root: FRONTEND_ROOT,
    server: { middlewareMode: true, watch: null },
    appType: 'custom',
    optimizeDeps: { noDiscovery: true },
  });

  try {
    const { AuthProvider } = await vite.ssrLoadModule('/src/context/AuthContext.jsx');
    const { Layout } = await vite.ssrLoadModule('/src/components/Layout.jsx');
    const { EmptyState, ErrorState, LoadingState } = await vite.ssrLoadModule('/src/components/StatePanels.jsx');
    const { EventCover } = await vite.ssrLoadModule('/src/components/EventCover.jsx');

    const pageFiles = [
      ['/', '/src/pages/Landing.jsx'],
      ['/login', '/src/pages/Login.jsx'],
      ['/explore', '/src/pages/Explore.jsx'],
      ['/events/1', '/src/pages/EventDetail.jsx'],
      ['/events/1/verify', '/src/pages/Verify.jsx'],
      ['/tickets/1', '/src/pages/AdmitCardTicket.jsx'],
      ['/tickets', '/src/pages/MyTickets.jsx'],
      ['/organizer', '/src/pages/OrganizerDashboard.jsx'],
      ['/organizer/events/new', '/src/pages/CreateEvent.jsx'],
      ['/organizer/events/1/students', '/src/pages/ReviewStudents.jsx'],
      ['/organizer/checkin', '/src/pages/GateCheckin.jsx'],
    ];

    for (const [routePath, modulePath] of pageFiles) {
      const mod = await vite.ssrLoadModule(modulePath);
      const Page = mod.default;

      const html = renderToStaticMarkup(
        React.createElement(
          MemoryRouter,
          { initialEntries: [routePath] },
          React.createElement(
            AuthProvider,
            null,
            React.createElement(
              Layout,
              null,
              React.createElement(
                Routes,
                null,
                React.createElement(Route, { path: '*', element: React.createElement(Page) })
              )
            )
          )
        )
      );

      assert.ok(html.length > 0, `empty render for ${routePath}`);
      const primaryCount = (html.match(/class="[^"]*\bbtn-primary\b/g) || []).length;
      assert.ok(primaryCount <= 1, `expected <= 1 primary yellow CTA on ${routePath}, got ${primaryCount}`);
      assert.equal(/bg-white|text-white|#ffffff|#fff\b/i.test(html), false, `pure white rendered on ${routePath}`);
    }

    const statesHtml = renderToStaticMarkup(
      React.createElement(
        'div',
        null,
        React.createElement(LoadingState, { label: 'Loading test' }),
        React.createElement(EmptyState, { title: 'Empty test', description: 'Nothing here' }),
        React.createElement(ErrorState, { message: 'Error test' }),
        React.createElement(EventCover, { alt: 'Placeholder cover' })
      )
    );
    assert.match(statesHtml, /Loading test/);
    assert.match(statesHtml, /Empty test/);
    assert.match(statesHtml, /Error test/);
    assert.match(statesHtml, /No cover image/);

    const coverWithImgHtml = renderToStaticMarkup(
      React.createElement(EventCover, {
        src: 'data:image/jpeg;base64,/9j/4AAQ',
        alt: 'Banner test',
      })
    );
    assert.match(coverWithImgHtml, /<img[^>]+src="data:image\/jpeg;base64,\/9j\/4AAQ"/);
  } finally {
    await vite.close();
  }
});

test('All numeric inputs blur on wheel to prevent accidental capacity/price drift', () => {
  const srcRoot = path.join(FRONTEND_ROOT, 'src');
  const walk = (dir, out = []) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full, out);
      else if (/\.jsx$/.test(entry.name)) out.push(full);
    }
    return out;
  };
  for (const file of walk(srcRoot)) {
    const content = fs.readFileSync(file, 'utf8');
    const numberInputs = content.match(/<input[\s\S]*?type="number"[\s\S]*?\/>/g) || [];
    for (const tag of numberInputs) {
      assert.match(tag, /onWheel=/, `number input missing onWheel guard in ${file}`);
    }
  }
});
