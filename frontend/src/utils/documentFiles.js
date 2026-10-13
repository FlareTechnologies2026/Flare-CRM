import toast from 'react-hot-toast';

export const DEFAULT_MAX_PDF_BYTES = 1024 * 1024;

export const formatFileSize = (bytes) => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

// Same rules and wording as the server. Returns an error message or null.
export const pdfProblem = (file, maxBytes = DEFAULT_MAX_PDF_BYTES) => {
  if (!file) return 'Choose a PDF file to upload';
  if (file.type !== 'application/pdf' && !/\.pdf$/i.test(file.name)) return 'Only PDF files can be uploaded';
  if (file.size === 0) return 'The file is empty';
  if (file.size > maxBytes) return `The PDF must be ${formatFileSize(maxBytes)} or smaller`;
  return null;
};

// The API needs the Authorization header, so files are fetched as blobs and shown from an object URL.
// fetchFile(inline) must return the axios promise (responseType: 'blob').
export const viewDocumentFile = async (fetchFile) => {
  // Open the tab straight away (inside the click) so popup blockers allow it.
  const tab = window.open('about:blank', '_blank');
  try {
    const res = await fetchFile(true);
    const url = URL.createObjectURL(res.data);
    if (tab) tab.location.href = url;
    else window.location.href = url;
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  } catch (e) {
    if (tab) tab.close();
    toast.error('Could not open the file');
  }
};

export const downloadDocumentFile = async (fetchFile, filename) => {
  try {
    const res = await fetchFile(false);
    const url = URL.createObjectURL(res.data);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  } catch (e) {
    toast.error('Could not download the file');
  }
};
