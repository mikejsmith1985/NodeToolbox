// bundledTemplateLibrary.test.ts — Proves the bundled default template set is a file the Wizard's own importer accepts.

import { describe, expect, it } from 'vitest';

import { decodeTemplateLibraryShare } from '../../../snowWizard/change/templateLibraryShare.ts';
import { BUNDLED_TEMPLATE_LIBRARY } from './bundledTemplateLibrary.ts';

describe('BUNDLED_TEMPLATE_LIBRARY', () => {
  it('decodes as a valid "export all templates" file', () => {
    const decodeResult = decodeTemplateLibraryShare(JSON.stringify(BUNDLED_TEMPLATE_LIBRARY));

    expect(decodeResult.isValid).toBe(true);
  });
});
