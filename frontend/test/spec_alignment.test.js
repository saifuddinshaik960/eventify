import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DECLARATION_POINTS, DECLARATION_VERSION } from '../src/lib/declaration.js';

const FRONTEND_SRC = path.resolve(import.meta.dirname, '..', 'src');

function readAllSrc() {
  const chunks = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(js|jsx|css)$/.test(entry.name)) {
        chunks.push(fs.readFileSync(full, 'utf8'));
      }
    }
  };
  walk(FRONTEND_SRC);
  return chunks.join('\n');
}

test('Section 10 fixed texts and v1 declaration points exist verbatim in frontend', () => {
  assert.equal(DECLARATION_VERSION, 'v1');
  assert.equal(DECLARATION_POINTS.length, 5);

  const allText = readAllSrc();
  const requiredFixedTexts = [
    'Stop hunting for college events in WhatsApp groups.',
    'Search every college’s events in one place. Verify once, pay by UPI, walk in with a QR ticket.',
    'Search by college, city or event',
    'Find events',
    'Verify your student ID',
    'Pay securely',
    'Show your QR ticket',
    'Still counting UPI screenshots and Google Form rows?',
    'Collect payments, check student IDs and manage entry in one dashboard.',
    'Register your college',
    'Verify your ID, pay, then get your QR ticket.',
    'The organizer will take a quick look. This page updates by itself.',
    'You’re verified. Carry your original college ID to the event.',
    'Carry your original college ID. Entry can be refused without it.',
    'Compare with the original ID card.',
    'I have read and agree to the declaration',
  ];

  for (const text of requiredFixedTexts) {
    assert.ok(allText.includes(text), `Missing Section 10 fixed text: "${text}"`);
  }

  for (const point of DECLARATION_POINTS) {
    assert.ok(allText.includes(point));
  }
});

test('Accessibility & motion rules exist in frontend source', () => {
  const allText = readAllSrc();
  assert.match(allText, /prefers-reduced-motion:\s*reduce/);
  assert.match(allText, /:focus-visible/);
  assert.match(allText, /aria-live="polite"/);
  assert.match(allText, /Skip to main content/);
});
