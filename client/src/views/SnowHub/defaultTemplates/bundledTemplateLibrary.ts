// bundledTemplateLibrary.ts — The CHG and CTASK templates every Toolbox and SNow Wizard install starts with.
//
// To change the set: in SNow Hub → Create CHG → Templates & Defaults, press "Download all templates", then paste the
// whole downloaded all-templates.snow-library.json as the value below. Installs pick up templates they have never been
// offered on their next start (see seedBundledTemplates.ts); nothing a user already has is changed.

/** An "export all templates" file, exactly as downloaded. Empty until the owner's own set is pasted in. */
export const BUNDLED_TEMPLATE_LIBRARY: unknown = {
  version: 1,
  kind: 'templateLibrary',
  templates: [],
  ctaskTemplates: [],
};
