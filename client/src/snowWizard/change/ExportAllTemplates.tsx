// ExportAllTemplates.tsx — "Download all templates": every change template and task template in this Wizard as one
// file, the same "export all" file Toolbox makes, so it can be imported anywhere or bundled as the defaults for every install.

import { useState } from 'react';

import { downloadShareFile } from '../../views/SnowHub/ctaskTemplateShare.ts';
import styles from './ChangeWizard.module.css';
import { prepareTemplateLibraryExport } from './templateLibraryShare.ts';
import type { TemplateLibrary } from './useTemplateLibrary.ts';

const countOf = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`;

/** One button and a plain line saying what went; hidden when there is nothing to export. */
export default function ExportAllTemplates({ library }: { library: Pick<TemplateLibrary, 'templates' | 'ctaskTemplates'> }) {
  const [downloadedSummary, setDownloadedSummary] = useState<string | null>(null);
  const [leftOutNames, setLeftOutNames] = useState<string[]>([]);
  if (library.templates.length === 0 && library.ctaskTemplates.length === 0) return null;

  function downloadAll(): void {
    const exported = prepareTemplateLibraryExport(library.templates, library.ctaskTemplates);
    downloadShareFile(exported.file);
    setLeftOutNames(exported.leftOutNames);
    setDownloadedSummary(`Downloaded ${exported.file.fileName} with ${countOf(exported.templateCount, 'change template')} and ${countOf(exported.taskCount, 'task template')}.`);
  }

  return (
    <div className={styles.card}>
      <h3 className={styles.cardTitle}>Export all your templates</h3>
      <p className={styles.hint}>Every change template and task template here, links included, in one file. Add it to another Wizard or Toolbox, or send it to be bundled as everyone’s defaults.</p>
      <div className={styles.buttonRow}>
        <button type="button" className={styles.secondaryButton} onClick={downloadAll}>Download all templates</button>
      </div>
      {downloadedSummary ? <p className={styles.successText} role="status">{downloadedSummary}</p> : null}
      {leftOutNames.length > 0 ? <p className={styles.errorText} role="alert">{`Left out because they are damaged: ${leftOutNames.join(', ')}. Re-save them, then export again.`}</p> : null}
    </div>
  );
}
