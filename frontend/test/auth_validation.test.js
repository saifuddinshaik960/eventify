import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { createServer } from 'vite';
import {
  validateEmail,
  validateHumanText,
  validatePhone,
  validateStrongPassword,
} from '../src/lib/validation.js';

const FRONTEND_ROOT = path.resolve(import.meta.dirname, '..');

test('Frontend auth validation helpers mirror server rules for email, human names, phones, and passwords', () => {
  assert.equal(validateEmail('  User@College.EDU ').email, 'user@college.edu');
  assert.equal(validateEmail('junk@mailinator.com').valid, false);
  assert.equal(validateEmail('a..b@college.edu').valid, false);

  assert.equal(validateHumanText('  Narayana   College  ', 'College name').value, 'Narayana College');
  assert.equal(validateHumanText('a', 'Full name').valid, false);
  assert.equal(validateHumanText('1234', 'Full name').valid, false);

  assert.equal(validatePhone('98480 22338').phone, '9848022338');
  assert.equal(validatePhone('+1 (415) 555-2671').phone, '+14155552671');
  assert.equal(validatePhone('0000000000').valid, false);
  assert.equal(validatePhone('1234567890').valid, false);
  assert.equal(validatePhone('').valid, true);

  assert.equal(validateStrongPassword('seven77').valid, false);
  assert.equal(validateStrongPassword('eight888').valid, true);
});

test('Login page renders Forgot password action, aria-live region, and single primary CTA', async () => {
  const vite = await createServer({
    root: FRONTEND_ROOT,
    server: { middlewareMode: true, watch: null },
    appType: 'custom',
    optimizeDeps: { noDiscovery: true },
  });

  try {
    const { AuthProvider } = await vite.ssrLoadModule('/src/context/AuthContext.jsx');
    const { default: Login } = await vite.ssrLoadModule('/src/pages/Login.jsx');

    const html = renderToStaticMarkup(
      React.createElement(
        AuthProvider,
        null,
        React.createElement(MemoryRouter, null, React.createElement(Login))
      )
    );

    assert.ok(html.includes('Forgot password?'), 'Forgot password trigger visible on Login');
    assert.ok(html.includes('aria-live="polite"'), 'aria-live region included on Login');
    const primaryCount = (html.match(/btn-primary/g) || []).length;
    assert.ok(primaryCount <= 1, `Expected <= 1 primary CTA on Login, found ${primaryCount}`);
  } finally {
    await vite.close();
  }
});
