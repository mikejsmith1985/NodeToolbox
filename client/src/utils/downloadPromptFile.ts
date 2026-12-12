// downloadPromptFile.ts — Hands a built prompt file to the browser's own download, so it lands in Downloads.
//
// Shared by Toolbox's AiPromptParts panel and the SNow Wizard's prompt sender, so "Save prompt to file" behaves the
// same everywhere.

// How long the browser keeps the download's temporary URL alive before it is released.
const DOWNLOAD_URL_RELEASE_MS = 10_000;

/** One built file, as utils/aiPromptParts' buildAssistantPromptFile returns it. */
export interface PromptFile {
  fileName: string;
  blob: Blob;
}

/** Downloads the file through a temporary link, then releases the link's URL once the browser has it. */
export function downloadPromptFile(promptFile: PromptFile): void {
  const objectUrl = URL.createObjectURL(promptFile.blob);
  const downloadLink = document.createElement('a');
  downloadLink.href = objectUrl;
  downloadLink.download = promptFile.fileName;
  document.body.append(downloadLink);
  downloadLink.click();
  downloadLink.remove();
  setTimeout(() => URL.revokeObjectURL(objectUrl), DOWNLOAD_URL_RELEASE_MS);
}
