var global = window;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if ((from && typeof from === "object") || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, {
          get: () => from[key],
          enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable,
        });
  }
  return to;
};
var __toCommonJS = (mod) =>
  __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// main.ts
var main_exports = {};
__export(main_exports, {
  default: () => GDriveUploader,
});
module.exports = __toCommonJS(main_exports);
var import_obsidian = require("obsidian");
var DEFAULT_SETTINGS = {
  clientId: "",
  clientSecret: "",
  refreshToken: "",
  folderId: "",
  temporaryAttachmentFolder: "assets",
  imageFormat: "image/webp",
  imageQuality: 0.8,
  purgeLogic: "Always Ask",
  mappings: {}, // FileHash -> GDriveID
  autoUpload: false,
};
var GDriveUploader = class extends import_obsidian.Plugin {
  settings;
  statusBarItem;
  processingFiles = /* @__PURE__ */ new Set();

  debounce(func, wait) {
    let timeout;
    return function (...args) {
      const context = this;
      clearTimeout(timeout);
      timeout = setTimeout(() => func.apply(context, args), wait);
    };
  }
  async onload() {
    await this.loadSettings();
    this.addSettingTab(new GDriveSettingTab(this.app, this));
    this.statusBarItem = this.addStatusBarItem();
    this.statusBarItem.setText("");
    this.addCommand({
      id: "upload-vault-assets",
      name: "Upload Asset Files for All Vault",
      callback: async () => {
        const modal = new BatchUploadModal(this.app, async () => {
          await this.uploadAllVaultAssets();
        });
        modal.open();
      },
    });
    this.addCommand({
      id: "remove-unused-local-assets",
      name: "Remove Unused Images in Assets",
      callback: async () => {
        await this.removeUnusedAssets();
      },
    });

    this.registerEvent(
      this.app.workspace.on("file-menu", (menu, file) => {
        if (file instanceof import_obsidian.TFolder) {
          menu.addItem((item) => {
            item
              .setTitle("\u{1F4C2} Upload Folder (Includes Canvas)")
              .setIcon("cloud")
              .onClick(async () => await this.processFolderUpload(file));
          });
        }
      }),
    );
    // --- NEW: Watch for editor changes (Debounced Usage-Based Upload) ---
    this.registerEvent(
      this.app.workspace.on(
        "editor-change",
        this.debounce((editor, view) => {
          this.uploadAllFilesInNote(editor, view);
        }, 2000),
      ),
    );
    this.addCommand({
      id: "upload-all-local-files",
      name: "Upload Asset Files for Current Note",
      editorCallback: (editor, view) => this.uploadAllFilesInNote(editor, view),
    });
    this.addCommand({
      id: "restore-assets-to-local",
      name: "Restore Assets to Local Vault",
      callback: () => this.restoreAssetsToLocal(),
    });
    this.addRibbonIcon("upload-cloud", "Upload Current Note Files", () => {
      const view = this.app.workspace.getActiveViewOfType(
        import_obsidian.MarkdownView,
      );
      if (view) this.uploadAllFilesInNote(view.editor, view);
      else new import_obsidian.Notice("\u26A0\uFE0F Open a note first!");
    });
  }
  // --- HELPER: Recursively get files ---
  getAllFiles(folder) {
    let files = [];
    for (const child of folder.children) {
      if (child instanceof import_obsidian.TFolder)
        files = files.concat(this.getAllFiles(child));
      else if (child instanceof import_obsidian.TFile) files.push(child);
    }
    return files;
  }
  shouldProcess(file) {
    if (this.processingFiles.has(file.path)) return false;
    this.processingFiles.add(file.path);
    return true;
  }
  finishProcess(file) {
    this.processingFiles.delete(file.path);
  }
  // --- BATCH PROCESS (Folder) ---
  async processFolderUpload(folder) {
    const allFiles = this.getAllFiles(folder);
    // Allow manual upload of ANY folder context, just check file types
    const targets = allFiles.filter((f) => this.isSupportedAsset(f));
    if (targets.length === 0) {
      new import_obsidian.Notice("No supported files found in this folder.");
      return;
    }
    const isValid = await this.validateFolderId();
    if (!isValid) return;
    new import_obsidian.Notice(
      `\u{1F680} Starting Folder Sync (${targets.length} assets)...`,
    );
    let success = 0,
      fail = 0;
    for (let i = 0; i < targets.length; i++) {
      const file = targets[i];
      if (!this.shouldProcess(file)) continue;
      this.statusBarItem.setText(
        `\u2601\uFE0F ${i + 1}/${targets.length} (\u2705${success} \u274C${fail})`,
      );
      try {
        const result = await this.uploadFileAndGetLink(file);
        if (result) {
          await this.updateLinkInAllNotes(file, result);
          await this.updateLinkInCanvasFiles(file, result.markdownLink);
          await this.app.vault.delete(file);
          success++;
        } else {
          fail++;
          new import_obsidian.Notice(`\u274C Failed to upload: ${file.name}`);
        }
      } catch (error) {
        fail++;
        console.error(`Upload error for ${file.path}:`, error);
        new import_obsidian.Notice(
          `\u274C Error [${file.name}]: ${error.message || error}`,
        );
      } finally {
        this.finishProcess(file);
      }
    }
    this.statusBarItem.setText("");
    new import_obsidian.Notice(`Folder Sync: ${success} Done, ${fail} Failed`);
  }
  // --- NEW: CANVAS UPDATER LOGIC ---
  async updateLinkInCanvasFiles(file, newLink) {
    const canvasFiles = this.app.vault
      .getFiles()
      .filter((f) => f.extension === "canvas");
    for (const canvasFile of canvasFiles) {
      try {
        const content = await this.app.vault.read(canvasFile);
        const canvasData = JSON.parse(content);
        let modified = false;
        if (canvasData.nodes && Array.isArray(canvasData.nodes)) {
          for (const node of canvasData.nodes) {
            if (node.type === "text" && node.text) {
              const escapeName = file.name.replace(
                /[.*+?^${}()|[\]\\]/g,
                "\\$&",
              );
              const linkRegex = new RegExp(
                `!?\\[\\[.*?${escapeName}.*?\\]\\]`,
                "g",
              );
              if (node.text.match(linkRegex)) {
                node.text = node.text.replace(linkRegex, newLink);
                modified = true;
              }
            }
            if (node.type === "file" && node.file === file.path) {
              node.type = "text";
              node.text = newLink;
              delete node.file;
              if (newLink.includes("<iframe")) {
                node.width = Math.max(node.width, 400);
                node.height = Math.max(node.height, 400);
              }
              modified = true;
            }
          }
        }
        if (modified) {
          await this.app.vault.modify(
            canvasFile,
            JSON.stringify(canvasData, null, 4),
          );
          console.log(`Updated Canvas: ${canvasFile.path}`);
        }
      } catch (e) {
        console.error(`Error updating canvas ${canvasFile.path}`, e);
      }
    }
  }
  // --- CURRENT NOTE PROCESS ---
  // --- CURRENT NOTE PROCESS ---
  async uploadAllFilesInNote(editor, view) {
    if (!this.settings.autoUpload) return; // Respect global setting
    const content = editor.getValue();
    // Regex for both wikilinks ![[...]] and markdown links ![]()
    const regex = /(!?\[\[(.*?)\]\])|(!?\[.*?\]\((.*?)\))/g;
    let match;
    const matches = [];
    while ((match = regex.exec(content)) !== null) {
      const fullMatch = match[0];
      // Group 2 is wikilink content, Group 4 is markdown link path
      let linkPath = match[2] || match[4];
      if (linkPath) {
        // Decode URL for markdown links if they are encoded
        if (match[4]) linkPath = decodeURI(linkPath);
        matches.push({ fullMatch, fileName: linkPath });
      }
    }
    if (matches.length === 0) {
      // Silent return for auto-checks
      return;
    }
    const isValid = await this.validateFolderId();
    if (!isValid) return;
    let success = 0,
      fail = 0;
    for (let i = 0; i < matches.length; i++) {
      const m = matches[i];
      const cleanName = m.fileName.split("|")[0]; // Handle aliases
      const file = this.app.metadataCache.getFirstLinkpathDest(
        cleanName,
        view.file.path,
      );
      if (
        file instanceof import_obsidian.TFile &&
        this.isAssetInTempFolder(file)
      ) {
        if (!this.shouldProcess(file)) continue;
        this.statusBarItem.setText(
          `\u2601\uFE0F Note: ${i + 1}/${matches.length}`,
        );
        try {
          const result = await this.uploadFileAndGetLink(file);
          if (result) {
            const currentText = editor.getValue();
            // Use global replace for this specific string to handle duplicates if needed,
            // though iterating matches is safer contextually.
            // Given the loop updates content, we must be careful.
            // Best to re-read or replace specific instance.
            // For simplicity in this logical flow (since we have fullMatch), standard replace works
            // but if multiple identical links exist, they all get replaced (which is usually desired).
            editor.setValue(
              currentText.split(m.fullMatch).join(result.markdownLink),
            );
            await this.updateLinkInCanvasFiles(file, result.markdownLink);
            await this.app.vault.delete(file);
            success++;
          } else fail++;
        } catch (e) {
          fail++;
        } finally {
          this.finishProcess(file);
        }
      }
    }
    this.statusBarItem.setText("");
    // Only show notice if something actually happened or failed, to avoid noise on every keystroke
    if (success > 0 || fail > 0) {
      new import_obsidian.Notice(`Note Sync: ${success} Done, ${fail} Failed`);
    }
  }
  // --- WATCHER PROCESS ---
  // --- WATCHER PROCESS ---
  async processNewLocalFile(file) {
    // 1. Check if auto-upload is enabled
    if (!this.settings.autoUpload) return;

    // 2. Initial validation
    if (!(file instanceof import_obsidian.TFile)) return;
    if (!this.isAssetInTempFolder(file)) return;

    // 3. Debounce/Wait for file to be fully written/indexed
    await new Promise((resolve) => setTimeout(resolve, 500));

    // 4. Ensure file still exists
    if (!this.app.vault.getAbstractFileByPath(file.path)) return;

    // 5. Prevent duplicate processing
    if (!this.shouldProcess(file)) return;

    this.statusBarItem.setText(`\u2601\uFE0F Auto-Uploading ${file.name}...`);

    try {
      const result = await this.uploadFileAndGetLink(file);
      if (result) {
        // 6. Try to update link in the ACTIVE editor immediately
        const view = this.app.workspace.getActiveViewOfType(
          import_obsidian.MarkdownView,
        );
        if (view) {
          const editor = view.editor;
          const content = editor.getValue();
          const updatedContent = this.getUpdatedContent(content, file, result);
          if (content !== updatedContent) {
            editor.setValue(updatedContent);
            new import_obsidian.Notice(
              `\u2705 Auto-Uploaded & Linked: ${file.name}`,
            );
          }
        }

        await this.updateLinkInCanvasFiles(file, result.markdownLink);
        // Also update other notes in background just in case
        await this.updateLinkInAllNotes(file, result);

        await this.app.vault.delete(file);
      }
    } catch (error) {
      console.error(error);
      new import_obsidian.Notice(`\u274C Auto-Upload Error: ${error.message}`);
    } finally {
      this.finishProcess(file);
      this.statusBarItem.setText("");
    }
  }
  // --- SHARED HELPERS ---
  async getFileHash(file) {
    const data = await this.app.vault.readBinary(file);
    const hashBuffer = await crypto.subtle.digest("SHA-256", data);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    return hashArray.map((b) => b.toString(16).padStart(2, "0")).join("");
  }
  async updateLinkInAllNotes(file, result) {
    const { markdownLink: newLink } = result;
    const markdownFiles = this.app.vault.getMarkdownFiles();
    const escapeName = file.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const encodedName = encodeURIComponent(file.name).replace(
      /[.*+?^${}()|[\]\\]/g,
      "\\$&",
    );

    // Corrected Regex to be more inclusive and precise
    const wikilinkRegex = new RegExp(
      `(!?)\\[\\[(?:.*\\/)?${escapeName}(?:\\|.*?)?(?:#.*?)?\\]\\]`,
      "g",
    );
    const mdLinkRegex = new RegExp(
      `(!?)\\[(.*?)\\]\\((?:.*\\/)?(?:${escapeName}|${encodedName})(?:\\s+".*?")?\\)`,
      "g",
    );

    for (const note of markdownFiles) {
      const content = await this.app.vault.read(note);
      const newContent = this.getUpdatedContent(content, file, result);
      if (content !== newContent) {
        await this.app.vault.modify(note, newContent);
      }
    }
  }

  getUpdatedContent(content, file, result) {
    const { markdownLink: newLink } = result;
    const escapeName = file.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const encodedName = encodeURIComponent(file.name).replace(
      /[.*+?^${}()|[\]\\]/g,
      "\\$&",
    );

    // Corrected Regex to be more inclusive and precise
    const wikilinkRegex = new RegExp(
      `(!?)\\[\\[(?:.*\\/)?${escapeName}(?:\\|.*?)?(?:#.*?)?\\]\\]`,
      "g",
    );
    const mdLinkRegex = new RegExp(
      `(!?)\\[(.*?)\\]\\((?:.*\\/)?(?:${escapeName}|${encodedName})(?:\\s+".*?")?\\)`,
      "g",
    );

    const performReplacement = (original, isEmbedPrefix, altTextOrAlias) => {
      // If it's an iframe (PDF/Audio preview), just replace it entirely
      if (newLink.startsWith("<iframe")) return newLink;

      // If it's an image ![name](url)
      if (newLink.startsWith("![")) {
        const urlMatch = newLink.match(/\((.*?)\)/);
        const url = urlMatch ? urlMatch[1] : "";

        // Preserve the ! embed prefix
        const prefix = isEmbedPrefix === "!" ? "!" : "";
        // Use original alias/alt text if present, otherwise file name
        const display = altTextOrAlias || file.name;

        return `${prefix}[${display}](${url})`;
      }

      return newLink;
    };

    let newContent = content.replace(wikilinkRegex, (match, p1) => {
      const aliasMatch = match.match(/\|(.*?)]]/);
      const alias = aliasMatch ? aliasMatch[1] : "";
      return performReplacement(match, p1, alias);
    });

    newContent = newContent.replace(mdLinkRegex, (match, p1, p2) => {
      // p1 is !, p2 is altitude text
      return performReplacement(match, p1, p2);
    });

    return newContent;
  }
  // --- CORE LOGIC ---
  async uploadFileAndGetLink(file) {
    const isValid = await this.validateFolderId();
    if (!isValid) return null;
    const hash = await this.getFileHash(file);
    if (this.settings.mappings[hash]) {
      const fileId2 = this.settings.mappings[hash];
      return this.generateMarkdownLink(file, fileId2);
    }
    const arrayBuffer = await this.app.vault.readBinary(file);
    let mimeType = "";
    const ext = file.extension.toLowerCase();

    // (Relative path calculation removed here, done later)

    const imageExtensions = [
      "png",
      "jpg",
      "jpeg",
      "gif",
      "bmp",
      "svg",
      "webp",
      "avif",
    ];
    const audioExtensions = ["m4a", "mp3", "wav"];

    let category = "other";
    if (ext === "pdf") {
      mimeType = "application/pdf";
      category = "pdf";
    } else if (audioExtensions.includes(ext)) {
      mimeType = ext === "m4a" ? "audio/mp4" : `audio/${ext}`;
      category = "audio";
    } else if (imageExtensions.includes(ext)) {
      mimeType = ext === "avif" ? "image/avif" : `image/${ext}`;
      category = "images";
    }

    const fileBlob = new Blob([arrayBuffer], { type: mimeType });
    const fileObj = new File([fileBlob], file.name, { type: mimeType });
    const processedFile = await this.convertImageIfNeeded(fileObj);
    const accessToken = await this.getAccessToken();

    // Calculate relative directory from the original file path
    const relativePath = this.getRelativePath(file);
    const pathParts = relativePath.split("/");
    pathParts.pop(); // Remove filename
    const relativeDir = pathParts.join("/");

    const fileId = await this.uploadToGDrive(
      processedFile,
      relativeDir,
      accessToken,
    );
    if (!fileId) return null;
    this.settings.mappings[hash] = fileId;
    await this.saveSettings();
    return this.generateMarkdownLink(file, fileId);
  }
  generateMarkdownLink(file, fileId) {
    const ext = file.extension.toLowerCase();
    const imageExtensions = [
      "png",
      "jpg",
      "jpeg",
      "gif",
      "bmp",
      "svg",
      "webp",
      "avif",
    ];
    const audioExtensions = ["m4a", "mp3", "wav"];
    const isImage = imageExtensions.includes(ext);
    const isPDF = ext === "pdf";

    if (isImage) {
      return {
        markdownLink: `![${file.name}](https://lh3.googleusercontent.com/d/${fileId})`,
      };
    } else if (isPDF) {
      return {
        markdownLink: `<iframe src="https://drive.google.com/file/d/${fileId}/preview" width="100%" height="500" style="border-radius: 8px;"></iframe>`,
      };
    } else if (audioExtensions.includes(ext)) {
      return {
        markdownLink: `<iframe src="https://drive.google.com/file/d/${fileId}/preview" width="100%" height="100"></iframe>`,
      };
    } else {
      return {
        markdownLink: `<iframe src="https://drive.google.com/file/d/${fileId}/preview" width="100%" height="600"></iframe>`,
      };
    }
  }
  getRelativePath(file) {
    const rootPath = this.settings.temporaryAttachmentFolder.toLowerCase();
    let relativePath = file.path;
    if (relativePath.toLowerCase().startsWith(rootPath)) {
      relativePath = relativePath.slice(rootPath.length);
    }
    if (relativePath.startsWith("/")) relativePath = relativePath.slice(1);
    return relativePath;
  }

  isSupportedAsset(file) {
    const ext = file.extension.toLowerCase();
    const isImage = [
      "png",
      "jpg",
      "jpeg",
      "gif",
      "bmp",
      "svg",
      "webp",
      "avif",
      "heic",
      "heif",
      "tiff",
    ].includes(ext);
    const isOther = ["pdf", "m4a", "mp3", "wav", "mp4", "mov"].includes(ext);
    return isImage || isOther;
  }

  isAssetInTempFolder(file) {
    if (!this.isSupportedAsset(file)) return false;

    const path = file.path.toLowerCase();

    // 1. Explicitly include any file in a folder named 'archive' anywhere in the path
    const parts = path.split("/");
    if (parts.some((p) => p === "archive")) return true;

    // 2. Check if file is inside the configured assets folder (recursively)
    const tempFolder = (this.settings.temporaryAttachmentFolder || "assets")
      .toLowerCase()
      .replace(/\/$/, "");
    if (
      tempFolder &&
      (path === tempFolder || path.startsWith(tempFolder + "/"))
    ) {
      return true;
    }

    return false;
  }
  async convertImageIfNeeded(file) {
    if (!file.type.startsWith("image/")) return file;
    if (file.type === "image/avif" && this.settings.imageFormat === "original")
      return file;
    if (
      this.settings.imageFormat === "original" ||
      file.type === this.settings.imageFormat
    )
      return file;
    return new Promise(async (resolve) => {
      try {
        const bitmap = await createImageBitmap(file);
        const canvas = document.createElement("canvas");
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(bitmap, 0, 0);
        let newExt = "png";
        if (this.settings.imageFormat === "image/jpeg") newExt = "jpg";
        if (this.settings.imageFormat === "image/webp") newExt = "webp";
        canvas.toBlob(
          (blob) => {
            if (!blob) return resolve(file);
            const newName = file.name.replace(/\.[^/.]+$/, "") + "." + newExt;
            resolve(
              new File([blob], newName, { type: this.settings.imageFormat }),
            );
          },
          this.settings.imageFormat,
          this.settings.imageQuality,
        );
      } catch (e) {
        resolve(file);
      }
    });
  }
  async getAccessToken() {
    if (!this.settings.refreshToken) throw new Error("No Refresh Token");
    try {
      const response = await (0, import_obsidian.requestUrl)({
        url: "https://oauth2.googleapis.com/token",
        method: "POST",
        contentType: "application/x-www-form-urlencoded",
        body: new URLSearchParams({
          client_id: this.settings.clientId,
          client_secret: this.settings.clientSecret,
          refresh_token: this.settings.refreshToken,
          grant_type: "refresh_token",
        }).toString(),
      });
      if (response.json.access_token) {
        return response.json.access_token;
      }
      throw new Error("No access_token in response.");
    } catch (e) {
      const status = e.status || "Unknown";
      const errorMsg =
        e.json?.error_description ||
        e.json?.error ||
        e.message ||
        "Unknown error";
      throw new Error(`Auth Failed (Status: ${status}): ${errorMsg}`);
    }
  }
  async getAuthenticatedEmail(accessToken) {
    try {
      const response = await (0, import_obsidian.requestUrl)({
        url: "https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)",
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      return response.json.user?.emailAddress || "Unknown Email";
    } catch (e) {
      return "Could not retrieve email";
    }
  }
  async uploadToGDrive(file, relativeDir, accessToken) {
    const parentId = this.settings.folderId;
    let fileName = file.name;

    // Ensure parent folders exist recursively
    let effectiveParentId = this.settings.folderId;
    if (relativeDir && relativeDir.length > 0) {
      effectiveParentId = await this.getOrCreateRecursiveFolder(
        relativeDir,
        accessToken,
      );
    }

    // Check for duplicate file in the target folder
    const query = `name='${fileName}' and '${effectiveParentId}' in parents and trashed=false`;
    const checkResponse = await (0, import_obsidian.requestUrl)({
      url: `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(query)}&fields=files(id)&supportsAllDrives=true&includeItemsFromAllDrives=true`,
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (checkResponse.json.files?.length > 0) {
      const extMatch = fileName.match(/\.([^.]+)$/);
      const ext2 = extMatch ? `.${extMatch[1]}` : "";
      const baseName = fileName.replace(/\.[^.]+$/, "");
      fileName = `${baseName} (${Date.now()})${ext2}`;
    }
    const metadata = { name: fileName, parents: [effectiveParentId] };
    const form = new FormData();
    form.append(
      "metadata",
      new Blob([JSON.stringify(metadata)], { type: "application/json" }),
    );
    form.append("file", file);
    const response = await fetch(
      "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id&supportsAllDrives=true",
      {
        method: "POST",
        headers: { Authorization: `Bearer ${accessToken}` },
        body: form,
      },
    );
    const json = await response.json();
    return json.id;
  }
  async getOrCreateFolder(name, parentId, accessToken) {
    const query = `name='${name}' and '${parentId}' in parents and mimeType='application/vnd.google-apps.folder' and trashed=false`;
    const searchResponse = await (0, import_obsidian.requestUrl)({
      url: `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(query)}&fields=files(id)&supportsAllDrives=true&includeItemsFromAllDrives=true`,
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (searchResponse.json.files?.length > 0) {
      return searchResponse.json.files[0].id;
    }
    const createResponse = await (0, import_obsidian.requestUrl)({
      url: "https://www.googleapis.com/drive/v3/files?supportsAllDrives=true",
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        name,
        parents: [parentId],
        mimeType: "application/vnd.google-apps.folder",
      }),
    });
    return createResponse.json.id;
  }

  // --- NEW: Recursive Folder Creation ---
  async getOrCreateRecursiveFolder(path, accessToken) {
    const parts = path.split("/").filter((p) => p.length > 0);
    let currentParentId = this.settings.folderId;

    for (const part of parts) {
      currentParentId = await this.getOrCreateFolder(
        part,
        currentParentId,
        accessToken,
      );
      if (!currentParentId) throw new Error(`Could not create folder: ${part}`);
    }
    return currentParentId;
  }
  async uploadAllVaultAssets() {
    const allFiles = this.app.vault.getFiles();
    const targets = allFiles.filter((f) => this.isAssetInTempFolder(f));
    if (targets.length === 0) {
      new import_obsidian.Notice("No assets found in temporary folder.");
      return;
    }
    const isValid = await this.validateFolderId();
    if (!isValid) return;
    new import_obsidian.Notice(
      `Starting upload of ${targets.length} assets...`,
    );
    let success = 0;
    for (let i = 0; i < targets.length; i++) {
      const file = targets[i];
      if (!this.shouldProcess(file)) continue;
      this.statusBarItem.setText(
        `\u2601\uFE0F Uploading: ${i + 1}/${targets.length}`,
      );
      try {
        const result = await this.uploadFileAndGetLink(file);
        if (result) {
          await this.updateLinkInAllNotes(file, result);
          await this.updateLinkInCanvasFiles(file, result.markdownLink);
          await this.app.vault.delete(file);
          success++;
        } else {
          new import_obsidian.Notice(`\u274C Failed to upload: ${file.name}`);
        }
      } catch (e) {
        console.error(`Batch upload failed for ${file.path}`, e);
        new import_obsidian.Notice(
          `\u274C Error [${file.name}]: ${e.message || e}`,
        );
      } finally {
        this.finishProcess(file);
      }
    }
    this.statusBarItem.setText("");
    new import_obsidian.Notice(
      `Batch Upload Complete: ${success}/${targets.length} successful.`,
    );
  }
  async validateFolderId() {
    let rawId = this.settings.folderId?.trim();
    if (!rawId) {
      new import_obsidian.Notice("\u274C Error: GDrive Folder ID is missing.");
      return null;
    }
    const idMatch = rawId.match(/[-\w]{25,}/);
    if (idMatch) {
      rawId = idMatch[0];
    }
    this.settings.folderId = rawId;

    let accessToken;
    try {
      accessToken = await this.getAccessToken();
    } catch (authError) {
      new import_obsidian.Notice(
        `\u274C Credential Error: ${authError.message}`,
      );
      return null;
    }

    const authEmail = await this.getAuthenticatedEmail(accessToken);
    console.log(`Authenticated as: ${authEmail}`);

    try {
      const response = await (0, import_obsidian.requestUrl)({
        url: `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(rawId)}?fields=id,name&supportsAllDrives=true`,
        headers: { Authorization: `Bearer ${accessToken}` },
        method: "GET",
      });
      if (response.status === 200) {
        return response.json.name;
      }
    } catch (e) {
      const status = e.status || "Unknown";
      let msg = `\u274C GDrive Error (Status: ${status})`;
      if (status === 404) {
        msg = `\u274C Folder not found for account: ${authEmail}. Ensure this email has access to the folder!`;
      } else if (status === 403) {
        msg = `\u274C Access Denied for account: ${authEmail}. Ensure this email is a Manager/Editor of the folder.`;
      } else if (status === 400) {
        msg = `\u274C Bad Request (400): Ensure the ID is valid and has no special characters.`;
      }
      new import_obsidian.Notice(msg, 10000);
      console.error("Validation failed", e);
    }
    return null;
  }
  async testConnection() {
    new import_obsidian.Notice("\u{1F50D} Testing connection...");
    try {
      const accessToken = await this.getAccessToken();
      if (!accessToken) throw new Error("Could not retrieve access token.");
      const folderName = await this.validateFolderId();
      if (folderName) {
        new import_obsidian.Notice(
          `\u2705 Connection Successful!\nFound Folder: "${folderName}"`,
        );
        return true;
      } else {
        new import_obsidian.Notice(
          "\u274C Credentials OK, but Folder ID not found or inaccessible.",
        );
      }
    } catch (e) {
      new import_obsidian.Notice(`\u274C Connection Failed: ${e.message}`);
    }
    return false;
  }
  // --- UNUSED ASSET CLEANUP ---
  async removeUnusedAssets() {
    const allFiles = this.app.vault.getFiles();
    // 1. Identification: Find all "Asset" files
    const assetFiles = allFiles.filter((f) => this.isAssetInTempFolder(f));

    if (assetFiles.length === 0) {
      new import_obsidian.Notice("No assets found to check.");
      return;
    }

    new import_obsidian.Notice(
      `Scanning ${assetFiles.length} assets for usage...`,
    );

    // 2. Usage Scan: Build a set of all used paths
    const usedPaths = new Set();
    const markdownFiles = this.app.vault.getMarkdownFiles();
    const canvasFiles = allFiles.filter((f) => f.extension === "canvas");

    const processContent = (content, sourcePath) => {
      // Match wikilinks [[...]] and standard links [...] (...)
      const regex = /(!?\[\[(.*?)\]\])|(!?\[.*?\]\((.*?)\))/g;
      let match;
      while ((match = regex.exec(content)) !== null) {
        let linkPath = match[2] || match[4];
        if (linkPath) {
          // Clean alias
          linkPath = linkPath.split("|")[0].split("#")[0];
          // Resolve absolute path
          const resolvedFile = this.app.metadataCache.getFirstLinkpathDest(
            linkPath,
            sourcePath,
          );
          if (resolvedFile) {
            usedPaths.add(resolvedFile.path);
          }
        }
      }
    };

    // Scan Markdown
    for (const file of markdownFiles) {
      const cache = this.app.metadataCache.getFileCache(file);
      // Optimization: Use cache links/embeds if available, but fallback to regex for safety
      if (cache?.links) {
        cache.links.forEach((l) => {
          const resolved = this.app.metadataCache.getFirstLinkpathDest(
            l.link,
            file.path,
          );
          if (resolved) usedPaths.add(resolved.path);
        });
      }
      if (cache?.embeds) {
        cache.embeds.forEach((e) => {
          const resolved = this.app.metadataCache.getFirstLinkpathDest(
            e.link,
            file.path,
          );
          if (resolved) usedPaths.add(resolved.path);
        });
      }
      // Also scan raw content for verification (optional but safer for edge cases)
    }

    // Scan Canvas
    for (const file of canvasFiles) {
      const content = await this.app.vault.read(file);
      // Canvas files are JSON, but we can crudely regex them or parse them.
      // Parsing is safer.
      try {
        const data = JSON.parse(content);
        if (data.nodes) {
          for (const node of data.nodes) {
            if (node.type === "file" && node.file) {
              usedPaths.add(node.file);
            }
            if (node.type === "text" && node.text) {
              processContent(node.text, file.path);
            }
          }
        }
      } catch (e) {
        console.error("Error parsing canvas", file, e);
      }
    }

    // 3. Comparison
    const unusedFiles = assetFiles.filter((f) => !usedPaths.has(f.path));

    if (unusedFiles.length === 0) {
      new import_obsidian.Notice("No unused assets found! Good job.");
      return;
    }

    // 4. Confirmation
    const modal = new ConfirmDeleteModal(this.app, unusedFiles, async () => {
      let deletedCount = 0;
      for (const file of unusedFiles) {
        try {
          await this.app.vault.trash(file, true); // True = system trash, False = local .trash
          deletedCount++;
        } catch (e) {
          console.error("Failed to delete", file, e);
        }
      }
      new import_obsidian.Notice(`Deleted ${deletedCount} unused assets.`);
    });
    modal.open();
  }

  // --- RESTORE TO LOCAL LOGIC ---
  async restoreAssetsToLocal() {
    const markdownFiles = this.app.vault.getMarkdownFiles();
    const assetFolder = this.settings.temporaryAttachmentFolder || "assets";
    const accessToken = await this.getAccessToken();

    new import_obsidian.Notice(
      "\u{1F50D} Scanning for GDrive links to restore...",
    );

    const driveLinkRegex =
      /(!?\[.*?\]\(https:\/\/lh3\.googleusercontent\.com\/d\/([a-zA-Z0-9_-]+)\))|(<iframe src="https:\/\/drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)\/preview".*?><\/iframe>)/g;

    let totalRestored = 0;
    const downloadedMap = new Map(); // FileId -> FileName

    for (const file of markdownFiles) {
      let content = await this.app.vault.read(file);
      let newContent = content;
      let match;
      let hasChanges = false;

      // Reset regex state for each file
      driveLinkRegex.lastIndex = 0;

      while ((match = driveLinkRegex.exec(content)) !== null) {
        const fullMatch = match[0];
        const fileId = match[2] || match[4];

        if (!fileId) continue;

        try {
          let fileName = downloadedMap.get(fileId);
          if (!fileName) {
            fileName = await this.downloadFileFromGDrive(
              fileId,
              assetFolder,
              accessToken,
            );
            if (fileName) {
              downloadedMap.set(fileId, fileName);
            }
          }

          if (fileName) {
            const isEmbed =
              fullMatch.startsWith("!") || fullMatch.startsWith("<iframe");
            const newLink = isEmbed ? `![[${fileName}]]` : `[[${fileName}]]`;
            newContent = newContent.replace(fullMatch, newLink);
            hasChanges = true;
            totalRestored++;
          }
        } catch (e) {
          console.error(`Failed to restore ${fileId}`, e);
        }
      }

      if (hasChanges) {
        await this.app.vault.modify(file, newContent);
      }
    }

    new import_obsidian.Notice(
      `\u2705 Restoration Complete: ${totalRestored} links restored.`,
    );
  }

  async downloadFileFromGDrive(fileId, targetFolder, accessToken) {
    // 1. Get Metadata (to find the filename)
    const metaResponse = await (0, import_obsidian.requestUrl)({
      url: `https://www.googleapis.com/drive/v3/files/${fileId}?fields=name`,
      headers: { Authorization: `Bearer ${accessToken}` },
    });

    if (metaResponse.status !== 200) {
      throw new Error(`GDrive Metadata error: ${metaResponse.status}`);
    }

    const fileName = metaResponse.json.name;
    const targetPath = `${targetFolder}/${fileName}`;

    // 2. Check if already exists local
    const existingFile = this.app.vault.getAbstractFileByPath(targetPath);
    if (existingFile) {
      return fileName; // Already exists, just return name to fix link
    }

    // 3. Download Binary
    const downloadResponse = await (0, import_obsidian.requestUrl)({
      url: `https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`,
      headers: { Authorization: `Bearer ${accessToken}` },
    });

    if (downloadResponse.status !== 200) {
      throw new Error(`GDrive Download error: ${downloadResponse.status}`);
    }

    // Ensure folder exists
    await this.ensureFolderExists(targetFolder);

    // 4. Save to Vault
    await this.app.vault.createBinary(targetPath, downloadResponse.arrayBuffer);
    console.log(`Restored: ${targetPath}`);
    return fileName;
  }

  async ensureFolderExists(path) {
    const folder = this.app.vault.getAbstractFileByPath(path);
    if (!folder) {
      await this.app.vault.createFolder(path);
    }
  }

  async deleteFromGDrive(fileId, accessToken) {
    const response = await (0, import_obsidian.requestUrl)({
      url: `https://www.googleapis.com/drive/v3/files/${fileId}`,
      method: "DELETE",
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    return response.status === 204;
  }
  async loadSettings() {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
    if (!this.settings.mappings) this.settings.mappings = {};
  }
  async saveSettings() {
    await this.saveData(this.settings);
  }
};
var GDriveSettingTab = class extends import_obsidian.PluginSettingTab {
  plugin;
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }
  display() {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.createEl("h2", { text: "Google Drive Configuration" });
    const createCodeBlock = (parent, text) => {
      parent.createEl("code", {
        text,
        attr: {
          style:
            "display: block; background-color: var(--background-secondary); padding: 10px; border-radius: 5px; margin: 5px 0; user-select: all; cursor: copy; font-family: monospace; border: 1px solid var(--background-modifier-border);",
        },
      });
    };
    const clientIdDesc = document.createDocumentFragment();
    clientIdDesc.append('1. Create "Web Application" in Cloud Console.');
    clientIdDesc.createEl("br");
    clientIdDesc.append("2. Add Redirect URI:");
    createCodeBlock(
      clientIdDesc,
      "https://developers.google.com/oauthplayground",
    );
    new import_obsidian.Setting(containerEl)
      .setName("Client ID")
      .setDesc(clientIdDesc)
      .addText((text) =>
        text
          .setPlaceholder("ID")
          .setValue(this.plugin.settings.clientId)
          .onChange(async (v) => {
            this.plugin.settings.clientId = v;
          }),
      );
    new import_obsidian.Setting(containerEl)
      .setName("Client Secret")
      .setDesc("From Cloud Console.")
      .addText((text) =>
        text
          .setPlaceholder("Secret")
          .setValue(this.plugin.settings.clientSecret)
          .onChange(async (v) => {
            this.plugin.settings.clientSecret = v;
          }),
      );
    const tokenDesc = document.createDocumentFragment();
    tokenDesc.append(
      "1. Go to OAuth Playground > Settings > Use own credentials.",
    );
    tokenDesc.createEl("br");
    tokenDesc.append("2. Authorize Scope:");
    createCodeBlock(tokenDesc, "https://www.googleapis.com/auth/drive.file");
    new import_obsidian.Setting(containerEl)
      .setName("Refresh Token")
      .setDesc(tokenDesc)
      .addText((text) =>
        text
          .setPlaceholder("1//...")
          .setValue(this.plugin.settings.refreshToken)
          .onChange(async (v) => {
            this.plugin.settings.refreshToken = v;
          }),
      );
    new import_obsidian.Setting(containerEl)
      .setName("Folder ID")
      .setDesc("The Google Drive Folder where ALL assets will be uploaded.")
      .addText((text) =>
        text
          .setPlaceholder("ID")
          .setValue(this.plugin.settings.folderId)
          .onChange(async (v) => {
            this.plugin.settings.folderId = v;
          }),
      );
    new import_obsidian.Setting(containerEl)
      .setName("Auto-Upload New Assets")
      .setDesc(
        "Automatically upload new files added to the assets folder (and subfolders).",
      )
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.autoUpload)
          .onChange(async (value) => {
            this.plugin.settings.autoUpload = value;
            await this.plugin.saveSettings();
          }),
      );
    new import_obsidian.Setting(containerEl)
      .setName("Temporary Attachment Folder")
      .setDesc("Folder where assets are stored before GDrive upload.")
      .addSearch((search) => {
        new FolderSuggester(this.app, search.inputEl);
        search
          .setPlaceholder("assets")
          .setValue(this.plugin.settings.temporaryAttachmentFolder)
          .onChange(async (v) => {
            this.plugin.settings.temporaryAttachmentFolder = v;
          });
      });
    new import_obsidian.Setting(containerEl)
      .setName("Purge Logic")
      .setDesc("How to handle file deletion from GDrive when purging orphans.")
      .addDropdown((d) =>
        d
          .addOption("Always Ask", "Always Ask")
          .addOption("Instant Delete", "Instant Delete")
          .setValue(this.plugin.settings.purgeLogic)
          .onChange(async (v) => {
            this.plugin.settings.purgeLogic = v;
          }),
      );
    containerEl.createEl("h3", { text: "Image Optimization" });
    new import_obsidian.Setting(containerEl)
      .setName("Upload Format")
      .setDesc("Auto-convert Images/AVIF (Audio/PDF skipped).")
      .addDropdown((d) =>
        d
          .addOption("original", "Original")
          .addOption("image/webp", "WebP (Recommended)")
          .addOption("image/jpeg", "JPEG")
          .addOption("image/png", "PNG")
          .setValue(this.plugin.settings.imageFormat)
          .onChange(async (v) => {
            this.plugin.settings.imageFormat = v;
          }),
      );
    new import_obsidian.Setting(containerEl).addButton((b) =>
      b
        .setButtonText("\u{1F4BE} Save Settings")
        .setCta()
        .onClick(async () => {
          const folderName = await this.plugin.validateFolderId();
          await this.plugin.saveSettings();
          if (folderName) {
            new import_obsidian.Notice(
              `\u2705 Settings Saved & Verified: "${folderName}"`,
            );
          } else {
            new import_obsidian.Notice(
              "\u26A0\uFE0F Settings Saved but Folder ID is INVALID.",
            );
          }
        }),
    );
    new import_obsidian.Setting(containerEl).addButton((b) =>
      b.setButtonText("\u{1F50C} Test Connection").onClick(async () => {
        await this.plugin.testConnection();
      }),
    );
  }
};
var FolderSuggester = class extends import_obsidian.AbstractInputSuggest {
  content;
  constructor(app, inputEl) {
    super(app, inputEl);
    this.content = inputEl;
  }
  getSuggestions(query) {
    const abstractFiles = this.app.vault.getAllLoadedFiles();
    const folders = [];
    const lowerCaseQuery = query.toLowerCase();
    abstractFiles.forEach((file) => {
      if (
        file instanceof import_obsidian.TFolder &&
        file.path.toLowerCase().contains(lowerCaseQuery)
      ) {
        folders.push(file.path);
      }
    });
    return folders;
  }
  renderSuggestion(value, el) {
    el.setText(value);
  }
  selectSuggestion(value) {
    this.content.value = value;
    this.content.trigger("input");
    this.close();
  }
};
var BatchUploadModal = class extends import_obsidian.Modal {
  onConfirm;
  constructor(app, onConfirm) {
    super(app);
    this.onConfirm = onConfirm;
  }
  onOpen() {
    const { contentEl } = this;
    contentEl.createEl("h2", { text: "Batch Upload Assets" });
    contentEl.createEl("p", {
      text: "This will upload all supported files in the designated temporary folder to Google Drive and replace their links in your vault.",
    });
    const btnCont = contentEl.createDiv();
    const confirmBtn = btnCont.createEl("button", {
      text: "Start Upload",
      cls: "mod-cta",
    });
    const cancelBtn = btnCont.createEl("button", { text: "Cancel" });
    confirmBtn.onclick = () => {
      this.onConfirm();
      this.close();
    };
    cancelBtn.onclick = () => {
      this.close();
    };
  }
};
