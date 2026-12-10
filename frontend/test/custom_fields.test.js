import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import {
  parseCustomFieldOptions,
  validateCustomFieldsInput,
  validateCustomResponsesInput,
} from '../src/lib/validation.js';

const FRONTEND_ROOT = path.resolve(import.meta.dirname, '..');

test('Frontend custom fields & responses validation enforces field types and constraints', () => {
  assert.deepEqual(parseCustomFieldOptions(' S, M , S, L '), ['S', 'M', 'L']);

  const badFields = validateCustomFieldsInput([
    { label: 'Track', type: 'select', optionsText: '  ' },
  ]);
  assert.equal(badFields.valid, false);

  const okFields = validateCustomFieldsInput([
    { label: 'Track', type: 'select', required: true, optionsText: 'AI, Web3' },
    { label: 'Portfolio', type: 'url', required: false },
  ]);
  assert.equal(okFields.valid, true);
  assert.deepEqual(okFields.fields[0].options, ['AI', 'Web3']);

  const schema = [
    { id: 'track', label: 'Track', type: 'select', required: true, options: ['AI', 'Web3'] },
    { id: 'portfolio', label: 'Portfolio', type: 'url', required: false },
    { id: 'age', label: 'Team size', type: 'number', required: true },
    { id: 'agree', label: 'Code of conduct', type: 'checkbox', required: true },
  ];

  assert.equal(
    validateCustomResponsesInput({ track: 'Other', age: '2', agree: true }, schema).valid,
    false
  );
  assert.equal(
    validateCustomResponsesInput(
      { track: 'AI', portfolio: 'javascript:alert(1)', age: '2', agree: true },
      schema
    ).valid,
    false
  );

  const goodResp = validateCustomResponsesInput(
    { track: 'AI', portfolio: 'https://example.edu/me', age: '3', agree: true },
    schema
  );
  assert.equal(goodResp.valid, true);
  assert.equal(goodResp.responses.age, 3);
});

test('CustomFieldsBuilder renders configured fields cleanly via Vite SSR', async () => {
  const vite = await createServer({
    root: FRONTEND_ROOT,
    server: { middlewareMode: true, watch: null },
    appType: 'custom',
    optimizeDeps: { noDiscovery: true },
  });

  try {
    const { CustomFieldsBuilder } = await vite.ssrLoadModule('/src/components/CustomFieldsBuilder.jsx');
    const html = renderToStaticMarkup(
      React.createElement(CustomFieldsBuilder, {
        fields: [
          {
            id: 'team_name',
            label: 'Team Name',
            type: 'text',
            required: true,
            placeholder: 'Alpha',
            optionsText: '',
          },
        ],
        onChange: () => {},
        idPrefix: 'test-cf',
      })
    );
    assert.ok(html.includes('Team Name'));
    assert.ok(html.includes('Custom Registration Fields (1/15)'));
  } finally {
    await vite.close();
  }
});
