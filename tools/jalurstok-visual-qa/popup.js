const allowedHosts = new Set(["jalurstok.my.id", "www.jalurstok.my.id", "localhost", "127.0.0.1"]);
const captureButton = document.querySelector("#capture");
const clearButton = document.querySelector("#clear");
const labelInput = document.querySelector("#page-label");
const findingInput = document.querySelector("#finding");
const statusNode = document.querySelector("#status");
const targetNode = document.querySelector("#target");
const preview = document.querySelector("#preview");
const recordsNode = document.querySelector("#records");
const emptyNode = document.querySelector("#empty");
const storageKey = "jalurstokVisualQaRecords";

function setStatus(message, isError = false) {
  statusNode.textContent = message;
  statusNode.classList.toggle("error", isError);
}

function safeName(value) {
  return value.normalize("NFKD").replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "halaman";
}

function formatTime(value) {
  return new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !tab.url) throw new Error("Tab aktif tidak dapat diakses.");
  const url = new URL(tab.url);
  const isLocalhost = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if (!allowedHosts.has(url.hostname) || (isLocalhost ? !["https:", "http:"].includes(url.protocol) : url.protocol !== "https:")) {
    throw new Error("Buka JalurStok melalui HTTPS atau gunakan localhost untuk pengujian lokal.");
  }
  return { tab, url };
}

async function loadRecords() {
  const stored = await chrome.storage.local.get(storageKey);
  const records = Array.isArray(stored[storageKey]) ? stored[storageKey] : [];
  renderRecords(records);
}

function renderRecords(records) {
  recordsNode.replaceChildren();
  emptyNode.hidden = records.length > 0;
  for (const record of records.slice(0, 8)) {
    const item = document.createElement("li");
    item.className = "record";
    const title = document.createElement("strong");
    title.textContent = record.label;
    const time = document.createElement("time");
    time.dateTime = record.createdAt;
    time.textContent = formatTime(record.createdAt);
    item.append(title, time);
    if (record.finding) {
      const note = document.createElement("p");
      note.textContent = record.finding;
      item.append(note);
    }
    recordsNode.append(item);
  }
}

async function captureScreen() {
  captureButton.disabled = true;
  preview.hidden = true;
  setStatus("Mengambil screenshot...");
  try {
    const { tab, url } = await getActiveTab();
    const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "png" });
    const label = labelInput.value.trim() || tab.title || "JalurStok";
    const finding = findingInput.value.trim();
    const createdAt = new Date().toISOString();
    const filename = "JalurStok-QA/" + safeName(label) + "-" + createdAt.replace(/[:.]/g, "-") + ".png";
    await chrome.downloads.download({ url: dataUrl, filename, saveAs: true });
    preview.src = dataUrl;
    preview.hidden = false;

    const stored = await chrome.storage.local.get(storageKey);
    const previous = Array.isArray(stored[storageKey]) ? stored[storageKey] : [];
    const record = {
      id: crypto.randomUUID(),
      label: label.slice(0, 60),
      finding: finding.slice(0, 500),
      page: url.origin + url.pathname,
      createdAt
    };
    await chrome.storage.local.set({ [storageKey]: [record, ...previous].slice(0, 50) });
    await loadRecords();
    setStatus("Screenshot diunduh. Catatan tersimpan di Chrome.");
  } catch (error) {
    setStatus(error instanceof Error ? error.message : "Screenshot gagal diambil.", true);
  } finally {
    captureButton.disabled = false;
  }
}

captureButton.addEventListener("click", () => void captureScreen());
clearButton.addEventListener("click", async () => {
  await chrome.storage.local.remove(storageKey);
  await loadRecords();
  setStatus("Catatan lokal dihapus. File screenshot yang sudah diunduh tidak ikut dihapus.");
});

void getActiveTab().then(({ url }) => {
  targetNode.textContent = "Tab aktif: " + url.hostname + url.pathname;
}).catch(error => {
  targetNode.textContent = error instanceof Error ? error.message : "Tab aktif tidak didukung.";
});
void loadRecords();
