type DirectoryPickerWindow = Window & {
  showDirectoryPicker?: (options: { id: string; mode: "readwrite" }) => Promise<FileSystemDirectoryHandle>;
};

export async function chooseDocumentFolder() {
  const picker = (window as DirectoryPickerWindow).showDirectoryPicker;
  if (!picker) return undefined;
  try {
    return await picker.call(window, { id: "minasfalto-licitacoes", mode: "readwrite" });
  } catch (error) {
    if (error instanceof DOMException) {
      if (error.name === "AbortError") return null;
      if (error.name === "SecurityError" || error.name === "NotAllowedError") return undefined;
    }
    throw error;
  }
}

export function emptyDirectoryZip(name: string) {
  // ZIP archive with one empty directory entry. All integers are little-endian.
  const path = new TextEncoder().encode(`${name}/`);
  const centralOffset = 30 + path.length;
  const centralLength = 46 + path.length;
  const endOffset = centralOffset + centralLength;
  const archive = new Uint8Array(endOffset + 22);
  const view = new DataView(archive.buffer);
  const short = (offset: number, value: number) => view.setUint16(offset, value, true);
  const long = (offset: number, value: number) => view.setUint32(offset, value, true);

  long(0, 0x04034b50);
  short(4, 20);
  short(6, 0x0800); // UTF-8
  short(12, 0x21); // DOS date 1980-01-01
  short(26, path.length);
  archive.set(path, 30);

  long(centralOffset, 0x02014b50);
  short(centralOffset + 4, 20);
  short(centralOffset + 6, 20);
  short(centralOffset + 8, 0x0800);
  short(centralOffset + 14, 0x21);
  short(centralOffset + 28, path.length);
  long(centralOffset + 38, 0x10); // DOS directory attribute
  archive.set(path, centralOffset + 46);

  long(endOffset, 0x06054b50);
  short(endOffset + 8, 1);
  short(endOffset + 10, 1);
  long(endOffset + 12, centralLength);
  long(endOffset + 16, centralOffset);
  return archive;
}

export async function createLocalDocumentFolder(path: string, parent: FileSystemDirectoryHandle | undefined) {
  const name = path.split(/[\\/]/).filter(Boolean).pop()?.trim();
  if (!name || /[<>:"|?*\u0000-\u001f]/.test(name) || /[. ]$/.test(name)
    || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)) {
    throw new Error("O nome da pasta de documentos é inválido.");
  }
  if (parent) {
    try {
      await parent.getDirectoryHandle(name, { create: true });
      return { created: true, name };
    } catch (error) {
      if (!(error instanceof DOMException) || !["NotAllowedError", "SecurityError"].includes(error.name)) throw error;
    }
  }

  const link = document.createElement("a");
  const url = URL.createObjectURL(new Blob([emptyDirectoryZip(name)], { type: "application/zip" }));
  link.href = url;
  link.download = `${name}.zip`;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return { created: false, name };
}
