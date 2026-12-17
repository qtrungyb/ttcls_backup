/* =========================================================
   BACKGROUND — Quét CLS + Gộp ngầm HIS + Alt+Q + Chèn HIS
   ========================================================= */
importScripts('shared_cls.js');

const CLS = globalThis.CLSShared;
const {
  ABBR_ENDPOINT,
  SHARED_SETTINGS_KEY,
  MERGE_SESSION_KEY,
  ABBR_CACHE_KEY,
  CAPTURE_PAUSED_KEY,
  DEFAULT_ABBR
} = CLS;

const HIS_HOST_ALLOWLIST = ['172.16.0.7'];

function isScannableUrl(url) {
  if (typeof url !== 'string') return false;
  if (!/^https?:\/\//i.test(url)) return false;
  if (/^https?:\/\/qtrungyb\.github\.io\b/i.test(url)) return false;
  return true;
}

function isHisUrl(url) {
  if (!isScannableUrl(url)) return false;
  try {
    const u = new URL(url);
    return HIS_HOST_ALLOWLIST.includes(u.hostname.toLowerCase());
  } catch {
    return false;
  }
}
function withTimeout(promise, ms, msg) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(msg)), ms))
  ]);
}

async function ensureDefaultSettings() {
  try {
    const data = await chrome.storage.local.get(SHARED_SETTINGS_KEY);
    const cur = data?.[SHARED_SETTINGS_KEY] || {};
    if (
      typeof cur.mergeEnabled !== 'boolean' ||
      !cur.mergeFilter ||
      typeof cur.darkMode !== 'boolean' ||
      typeof cur.compactUrine !== 'boolean'
    ) {
      await chrome.storage.local.set({
        [SHARED_SETTINGS_KEY]: {
          showUnit: false,
          showAbbr: true,
          compactUrine: true,
          copyFormat: 'comma',
          darkMode: true,
          themeMode: 'dark',
          ...cur,
          mergeEnabled: typeof cur.mergeEnabled === 'boolean' ? cur.mergeEnabled : true,
          mergeFilter: cur.mergeFilter || 'main',
          compactUrine: typeof cur.compactUrine === 'boolean' ? cur.compactUrine : true,
          darkMode: typeof cur.darkMode === 'boolean' ? cur.darkMode : true,
          themeMode: cur.themeMode || 'dark'
        }
      });
    }
  } catch {}
}

async function refreshMergeBadge() {
  try {
    const data = await chrome.storage.local.get([SHARED_SETTINGS_KEY, MERGE_SESSION_KEY, CAPTURE_PAUSED_KEY]);
    const mergeOn = data?.[SHARED_SETTINGS_KEY]?.mergeEnabled !== false;
    const paused = Boolean(data?.[CAPTURE_PAUSED_KEY]);
    const count = Array.isArray(data?.[MERGE_SESSION_KEY]?.sheets)
      ? data[MERGE_SESSION_KEY].sheets.length
      : 0;

    if (mergeOn && paused) {
      await chrome.action.setBadgeText({ text: '||' });
      await chrome.action.setBadgeBackgroundColor({ color: '#d97706' });
    } else if (mergeOn && count > 0) {
      await chrome.action.setBadgeText({ text: String(count) });
      await chrome.action.setBadgeBackgroundColor({ color: '#0d9488' });
    } else if (mergeOn) {
      await chrome.action.setBadgeText({ text: '+' });
      await chrome.action.setBadgeBackgroundColor({ color: '#0d9488' });
    } else {
      await chrome.action.setBadgeText({ text: '' });
    }
  } catch {}
}

async function ensureWatcherInOpenTabs() {
  try {
    const tabs = await chrome.tabs.query({});
    for (const t of tabs) {
      if (!t.id || t.discarded || !isHisUrl(t.url)) continue;
      chrome.scripting.executeScript({
        target: { tabId: t.id, allFrames: true },
        files: ['his_xhr_hook.js'],
        world: 'MAIN'
      }).catch(() => {});
      chrome.scripting.executeScript({
        target: { tabId: t.id, allFrames: true },
        files: ['his_watcher.js']
      }).catch(() => {});
    }
  } catch {}
}

chrome.runtime.onInstalled.addListener(() => {
  ensureDefaultSettings().then(() => {
    refreshMergeBadge();
    ensureWatcherInOpenTabs();
  });
});
chrome.runtime.onStartup.addListener(() => {
  ensureDefaultSettings().then(() => {
    refreshMergeBadge();
    ensureWatcherInOpenTabs();
  });
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (changes[SHARED_SETTINGS_KEY] || changes[MERGE_SESSION_KEY] || changes[CAPTURE_PAUSED_KEY]) {
    refreshMergeBadge();
  }
  if (
    changes[SHARED_SETTINGS_KEY]?.newValue?.mergeEnabled !== false &&
    changes[SHARED_SETTINGS_KEY]?.oldValue?.mergeEnabled === false
  ) {
    ensureWatcherInOpenTabs();
  }
});
ensureDefaultSettings().then(() => {
  refreshMergeBadge();
});

async function findTargetTabForScan(senderTabId) {
  try {
    const win = await chrome.windows.getLastFocused({ populate: true, windowTypes: ['normal'] });
    const activeHis = win?.tabs?.find(
      (t) => t.active && !t.discarded && t.id !== senderTabId && isHisUrl(t.url)
    );
    if (activeHis) return activeHis;

    const anyWinHis = win?.tabs
      ?.filter((t) => t.id && !t.discarded && t.id !== senderTabId && isHisUrl(t.url))
      .sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0));
    if (anyWinHis?.length) return anyWinHis[0];
  } catch {}

  try {
    const allTabs = await chrome.tabs.query({});
    const validHis = allTabs
      .filter((t) => t.id && !t.discarded && t.id !== senderTabId && isHisUrl(t.url))
      .sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0));
    if (validHis.length) return validHis[0];

    const activeTabs = await chrome.tabs.query({ active: true });
    const validActive = activeTabs
      .filter((t) => t.id && !t.discarded && t.id !== senderTabId && isScannableUrl(t.url))
      .sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0));
    if (validActive.length) return validActive[0];

    const validAll = allTabs
      .filter((t) => t.id && !t.discarded && t.id !== senderTabId && isScannableUrl(t.url))
      .sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0));
    if (validAll.length) return validAll[0];
  } catch {}

  return null;
}

  async function extractDataFromHIS() {
  const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();

  function isVisible(node) {
    if (!node || !node.getBoundingClientRect) return false;
    const style = window.getComputedStyle(node);
    if (style.display === 'none' || style.visibility === 'hidden' || parseFloat(style.opacity) === 0) {
      return false;
    }
    const rect = node.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function getCellText(cell) {
    if (!cell) return '';
    const field = cell.querySelector('input:not([type="checkbox"]):not([type="radio"]), textarea, select');
    if (field) {
      if (field.tagName === 'SELECT') {
        return clean(field.options[field.selectedIndex]?.text || '');
      }
      return clean(field.value);
    }
    return clean(cell.innerText || cell.textContent);
  }

  // Nếu cửa sổ nổi "Lịch sử KCB" đang mở -> khoanh vùng quét bên trong popup, tránh quét nhầm bảng nền phía sau
  function findHistoryModalRoot() {
    const tabNodes = Array.from(document.querySelectorAll('a, button, li, div, span')).filter((n) => {
      if (!isVisible(n) || n.childElementCount > 2) return false;
      return /^Lịch sử\s+(XN|CĐHA|TDCN)/i.test(clean(n.textContent));
    });
    if (!tabNodes.length) return null;

    let cur = tabNodes[0].parentElement;
    for (let depth = 0; depth < 10 && cur && cur !== document.body; depth++) {
      const txt = cur.textContent || '';
      if (
        cur.querySelector('table, textarea') &&
        /Lịch sử\s+XN/i.test(txt) &&
        /Lịch sử\s+CĐHA/i.test(txt) &&
        /Người bệnh\s*:/i.test(txt)
      ) {
        return cur;
      }
      cur = cur.parentElement;
    }
    return null;
  }

  const modalRoot = findHistoryModalRoot();
  const scanRoot = modalRoot || document;

  function extractHISMetadata() {
    let patientName = '';
    let patientId = '';

    function readPatientFrom(root) {
      const headerNodes = Array.from(root.querySelectorAll('div, span, header, h1, h2, h3, h4, p, td'));
      let bestHeaderText = '';
      for (const node of headerNodes) {
        if (!isVisible(node)) continue;
        const txt = clean(node.innerText || node.textContent);
        if (txt.length < 15 || txt.length > 350) continue;
        if (/người bệnh\s*:/i.test(txt) && /mã\s*:/i.test(txt)) {
          if (!bestHeaderText || txt.length < bestHeaderText.length) {
            bestHeaderText = txt;
          }
        }
      }

      if (bestHeaderText) {
        const mName = bestHeaderText.match(/người bệnh\s*:\s*([^|\n\r]+)/i);
        const mId = bestHeaderText.match(/mã(?:\s*(?:bn|bệnh nhân|người bệnh))?\s*:\s*([^\s|\n\r]+)/i);
        if (mName) patientName = clean(mName[1]);
        if (mId) patientId = clean(mId[1]);
      }

      // Dự phòng trang Hồ sơ điều trị ngoại trú: "TÊN BN (Nam/Nữ-XX tuổi)" + "Mã: XXXXX"
      if (!patientId) {
        let bestCardText = '';
        const ageRe = /(?:^|[\s(|])(?:nam|nữ)\s*[-–/]\s*\d+\s*tuổi/i;
        const codeRe = /(?:^|[\s|])(?:mã(?:\s*(?:bn|bệnh nhân|người bệnh|yt|y tế))?|id)\s*:\s*([A-Za-z0-9_-]{4,20})/i;
        for (const node of headerNodes) {
          if (!isVisible(node)) continue;
          const txt = clean(node.innerText || node.textContent);
          if (txt.length < 10 || txt.length > 260) continue;
          if (ageRe.test(txt) && codeRe.test(txt)) {
            if (!bestCardText || txt.length < bestCardText.length) {
              bestCardText = txt;
            }
          }
        }
        if (bestCardText) {
          const mId = bestCardText.match(codeRe);
          const mName = bestCardText.match(/^([^(\n\r|:]{2,60})\s*\(\s*(?:nam|nữ)\s*[-–/]\s*\d+\s*tuổi/i);
          if (mId) patientId = clean(mId[1]);
          if (mName && !patientName) patientName = clean(mName[1]);
        }
      }
    }

    readPatientFrom(scanRoot);
    if (!patientId && scanRoot !== document) readPatientFrom(document);

    function findFieldByLabel(patterns) {
      const ignoredLabels = [
        'loại dịch vụ', 'loại xét nghiệm', 'nhóm dịch vụ', 'tên dịch vụ',
        'thời gian trả kết quả', 'ngày trả kết quả', 'tg trả kết quả',
        'thời gian thực hiện', 'người thực hiện', 'nơi thực hiện', 'danh sách chỉ số',
        'người chỉ định', 'bác sĩ chỉ định', 'bác sĩ đọc', 'kỹ thuật viên',
        'nơi chỉ định', 'khoa chỉ định', 'đồng bộ diễn biến', 'dịch vụ', 'kết quả', 'kết luận', 'mô tả', 'stt',
        'trạng thái', 'tình trạng', 'ghi chú', 'đã duyệt', 'đã trả kết quả', 'đã thực hiện',
        'tác vụ', 'thao tác', 'hành động', 'chức năng', 'chi tiết'
      ];

      function isAnotherLabel(val) {
        const low = val.toLowerCase().replace(/:$/, '').trim();
        return ignoredLabels.includes(low);
      }

      const nodes = Array.from(scanRoot.querySelectorAll('label, div, span, td, p'));
      for (const node of nodes) {
        if (!isVisible(node)) continue;
        if (node.closest('thead')) continue;
        if (node.querySelector('input, textarea, select')) continue;
        const txt = clean(node.innerText || node.textContent).toLowerCase().replace(/:$/, '').trim();
        if (!txt || txt.length > 40) continue;
        if (!patterns.some((p) => txt === p)) continue;

        const candidates = [
          node.nextElementSibling,
          node.parentElement,
          node.parentElement?.nextElementSibling
        ].filter(Boolean);

        for (const box of candidates) {
          const field = box.matches?.('input, textarea, select')
            ? box
            : box.querySelector?.('input:not([type="checkbox"]):not([type="radio"]):not([type="hidden"]), textarea, select');
          if (field && isVisible(field)) {
            const val = field.tagName === 'SELECT'
              ? clean(field.options[field.selectedIndex]?.text || '')
              : clean(field.value);
            if (val) return val;
          }
        }

        // Bỏ qua ô tiêu đề của bảng danh sách nhiều cột (VD: <tr><td>STT</td><td>...</td><td>Loại xét nghiệm</td><td>Trạng thái</td></tr>)
        const tr = node.closest('tr');
        if (tr && (tr.cells?.length || 0) >= 4) continue;

        const next = node.nextElementSibling;
        if (next && isVisible(next) && next.tagName !== 'TH' && !next.closest('thead')) {
          const val = clean(next.innerText || next.textContent);
          if (val && val.length <= 120 && !isAnotherLabel(val)) return val;
        }

        const parent = node.parentElement;
        if (parent && !['TR', 'THEAD', 'TBODY', 'TABLE'].includes(parent.tagName)) {
          const parentText = clean(parent.innerText || parent.textContent);
          if (parentText.toLowerCase().replace(/:$/, '').trim() === txt) {
            const pNext = parent.nextElementSibling;
            if (pNext && isVisible(pNext) && pNext.tagName !== 'TH' && !pNext.closest('thead')) {
              const val = clean(pNext.innerText || pNext.textContent);
              if (val && val.length <= 120 && !isAnotherLabel(val)) return val;
            }
          } else if (
            parentText.length > txt.length &&
            parentText.length <= 140 &&
            parentText.toLowerCase().startsWith(txt)
          ) {
            const stripped = clean(parentText.replace(new RegExp('^' + txt.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*:?\\s*', 'i'), ''));
            if (stripped && stripped.length <= 100 && !isAnotherLabel(stripped)) return stripped;
          }
        }
      }
      return '';
    }

    const serviceName = findFieldByLabel([
      'loại dịch vụ', 'loại xét nghiệm', 'nhóm dịch vụ',
      'tên dịch vụ', 'tên kỹ thuật', 'tên cđha', 'tên tdcn'
    ]);
    const resultTime = findFieldByLabel([
      'thời gian trả kết quả',
      'ngày trả kết quả',
      'tg trả kết quả',
      'thời gian thực hiện'
    ]);

    return { patientName, patientId, serviceName, resultTime };
  }

  function mapHeaderRow(row) {
    const map = { stt: -1, name: -1, value: -1, ref: -1, unit: -1 };
    const cells = Array.from(row.cells || []);

    cells.forEach((cell, idx) => {
      const h = getCellText(cell).toLowerCase();
      if (!h) return;

      if (map.stt === -1 && /^(stt|tt|#)$/.test(h)) {
        map.stt = idx;
      } else if (
        map.name === -1 &&
        !h.includes('loại xét nghiệm') &&
        (h === 'chỉ số' || h.includes('chỉ số') || h.includes('tên xét nghiệm') ||
         h.includes('tên xn') || h.includes('thông số'))
      ) {
        map.name = idx;
      } else if (
        map.value === -1 &&
        !h.includes('tiền sử') && !h.includes('cũ') && !h.includes('trước') &&
        (h === 'kết quả' || h.includes('kết quả') || h === 'kq' || h === 'giá trị' || h === 'result')
      ) {
        map.value = idx;
      } else if (
        map.ref === -1 &&
        (h.includes('tham chiếu') || h.includes('trị số') || h.includes('bình thường') ||
         h.includes('csbt') || h.includes('ngưỡng') || h.includes('reference'))
      ) {
        map.ref = idx;
      } else if (
        map.unit === -1 &&
        (h.includes('đơn vị') || h === 'đv' || h === 'unit')
      ) {
        map.unit = idx;
      }
    });

    let score = 0;
    if (map.name !== -1) score += 3;
    if (map.value !== -1) score += 3;
    if (map.ref !== -1) score += 2;
    if (map.unit !== -1) score += 1;
    if (map.stt !== -1) score += 1;

    return { map, score, colCount: cells.length };
  }

  function findPairedBodyTable(headerTable, expectedCols) {
    let container = headerTable.parentElement;
    for (let depth = 0; depth < 3 && container && container !== document.body; depth++) {
      const candidates = Array.from(container.querySelectorAll('table')).filter((t) => {
        if (t === headerTable || !isVisible(t)) return false;
        if (!(headerTable.compareDocumentPosition(t) & Node.DOCUMENT_POSITION_FOLLOWING)) return false;
        const rows = t.tBodies.length ? Array.from(t.tBodies[0].rows) : Array.from(t.rows);
        return rows.length > 0;
      });

      if (candidates.length) {
        const exact = candidates.find((t) => {
          const firstRow = (t.tBodies[0]?.rows[0]) || t.rows[0];
          return firstRow && firstRow.cells.length === expectedCols;
        });
        return exact || candidates[0];
      }
      container = container.parentElement;
    }
    return null;
  }

  const meta = extractHISMetadata();

  const selection = window.getSelection()?.toString() || '';
  if (selection.trim() && /[\t\n]/.test(selection) && /\d/.test(selection)) {
    return { type: 'selection', text: selection.trim(), meta };
  }

  const visibleTables = Array.from(scanRoot.querySelectorAll('table')).filter(isVisible);
  let bestCls = null;

  for (const table of visibleTables) {
    const headerCandidates = table.tHead
      ? Array.from(table.tHead.rows)
      : Array.from(table.rows).slice(0, 2);

    let bestHeader = null;
    let headerRowRef = null;
    for (const hRow of headerCandidates) {
      const res = mapHeaderRow(hRow);
      if (!bestHeader || res.score > bestHeader.score) {
        bestHeader = res;
        headerRowRef = hRow;
      }
    }

    if (!bestHeader || bestHeader.map.name === -1 || bestHeader.map.value === -1) continue;

    let dataRows = [];
    if (table.tBodies && table.tBodies.length) {
      for (const tb of table.tBodies) dataRows.push(...Array.from(tb.rows));
    } else {
      dataRows = Array.from(table.rows);
    }
    dataRows = dataRows.filter((r) => r !== headerRowRef && isVisible(r));

    if (!dataRows.length) {
      const bodyTable = findPairedBodyTable(table, bestHeader.colCount);
      if (bodyTable) {
        const bodyRows = bodyTable.tBodies?.length
          ? Array.from(bodyTable.tBodies[0].rows)
          : Array.from(bodyTable.rows);
        dataRows = bodyRows.filter(isVisible);
      }
    }

    const { map } = bestHeader;
    const lines = [];
    let autoStt = 1;

    for (const row of dataRows) {
      const cells = Array.from(row.cells || []);
      if (cells.length <= Math.max(map.name, map.value)) continue;

      const name = getCellText(cells[map.name]);
      const value = getCellText(cells[map.value]);
      if (!name || !value) continue;

      const nameLower = name.toLowerCase();
      if (nameLower === 'chỉ số' || nameLower === 'tên xét nghiệm') continue;

      let stt = map.stt !== -1 && cells[map.stt] ? getCellText(cells[map.stt]) : '';
      if (!/^\d+$/.test(stt)) stt = String(autoStt);
      autoStt++;

      const ref = map.ref !== -1 && cells[map.ref] ? getCellText(cells[map.ref]) : '';
      const unit = map.unit !== -1 && cells[map.unit] ? getCellText(cells[map.unit]) : '';

      lines.push([stt, name, value, ref || '—', unit].join('\t'));
    }

    if (lines.length > 0) {
      const candidate = {
        type: 'cls_table',
        score: bestHeader.score,
        rowCount: lines.length,
        text: lines.join('\n'),
        meta
      };
      if (
        !bestCls ||
        candidate.score > bestCls.score ||
        (candidate.score === bestCls.score && candidate.rowCount > bestCls.rowCount)
      ) {
        bestCls = candidate;
      }
    }
  }

  if (bestCls) return bestCls;

  // --- Mở rộng: Đọc ô "Kết luận" ở tab Lịch sử CĐHA / Lịch sử TDCN-Khác ---
  function extractConclusionFromHIS() {
    const ignoredVals = new Set([
      'kết luận', 'mô tả', 'lời dặn', 'đề nghị', 'ghi chú',
      'người thực hiện', 'người chỉ định', 'bác sĩ chỉ định', 'bác sĩ đọc',
      'kỹ thuật viên', 'nơi thực hiện', 'thời gian trả kết quả', 'thời gian thực hiện',
      'đồng bộ diễn biến', 'dịch vụ', 'kết quả', 'stt', 'xem',
      'tác vụ', 'thao tác', 'hành động', 'chức năng', 'chi tiết',
      'trạng thái', 'tình trạng', 'loại dịch vụ', 'loại xét nghiệm', 'tên dịch vụ',
      'người tạo', 'ngày tạo', 'in', 'sửa', 'xóa'
    ]);

    function isBadServiceName(val) {
      const low = clean(val).toLowerCase().replace(/:$/, '').trim();
      if (!low || low.length < 3 || /^\d+$/.test(low)) return true;
      if (/^\d{1,2}:\d{2}\b/.test(low) || /^\d{1,2}\/\d{1,2}\/\d{2,4}/.test(low)) return true;
      if (/^stt\b.*trạng thái/i.test(low)) return true;
      return /^(người chỉ định|bác sĩ chỉ định|người thực hiện|bác sĩ đọc|kỹ thuật viên|nơi thực hiện|nơi chỉ định|khoa phòng|khoa chỉ định|thời gian|ngày|mô tả|kết luận|kết quả|dịch vụ|stt|đồng bộ|xem|tìm kiếm|trong ngày|cđha|cdha|tdcn|chẩn đoán hình ảnh|thăm dò chức năng|khác|tác vụ|thao tác)$/.test(low);
    }

    function cleanConclusionText(raw) {
      if (!raw) return '';
      let s = String(raw).replace(/\r/g, '');
      s = s.replace(/^\s*kết luận(?:\s+(?:cđha|tdcn|chung))?\s*:?\s*/i, '');
      const parts = s
        .split('\n')
        .map((line) => line.replace(/^\s*[-•+*]\s*/, '').replace(/\s+/g, ' ').trim())
        .filter((line) => line && !/^[-–—.]+$/.test(line));
      return parts.join('; ').replace(/\s*;\s*;\s*/g, '; ').trim();
    }

    function cleanServiceTitle(raw) {
      if (!raw) return '';
      let s = clean(raw).replace(/^\s*(?:\([^)]+\)|\[[^\]]+\])\s*/, '');
      s = s.replace(/\s*\([^)]*\)?/g, '').replace(/\s*\[[^\]]*\]?/g, '');
      s = s.replace(/[\s,.;:-]+$/, '').trim();
      if (isBadServiceName(s)) return '';
      return s.slice(0, 75);
    }

    function classifyTabText(txt) {
      if (txt.includes('tdcn') || txt.includes('thăm dò')) return 'TDCN';
      if (txt.includes('cđha') || txt.includes('cdha') || txt.includes('chẩn đoán hình ảnh')) return 'CĐHA';
      if (/^lịch sử\s+(kcb|xn|pt-tt|thuốc|vật tư)|^biểu đồ\s+xn/.test(txt)) return 'NON_IMG';
      return '';
    }

    function detectActiveTabState() {
      const tabs = Array.from(scanRoot.querySelectorAll(
        '[role="tab"], .nav-link, .tab, .ant-tabs-tab, .k-item, .el-tabs__item, li, button, a'
      ));
      const borderedHistoryTabs = [];

      for (const node of tabs) {
        if (!isVisible(node) || node.childElementCount > 2) continue;
        const txt = clean(node.innerText || node.textContent).toLowerCase();
        if (!txt || txt.length > 45) continue;

        const isActive =
          node.getAttribute('aria-selected') === 'true' ||
          /\b(active|selected|current|is-active|ant-tabs-tab-active|k-state-active)\b/i.test(node.className || '');
        if (isActive) {
          const cat = classifyTabText(txt);
          if (cat) return cat;
        }

        if (/^lịch sử\s+|^biểu đồ\s+xn/.test(txt)) {
          const st = window.getComputedStyle(node);
          const hasBox =
            st.borderTopStyle !== 'none' &&
            st.borderBottomStyle !== 'none' &&
            st.borderLeftStyle !== 'none' &&
            st.borderRightStyle !== 'none' &&
            parseFloat(st.borderTopWidth) >= 1;
          if (hasBox) borderedHistoryTabs.push(txt);
        }
      }

      // Chỉ dùng nhận diện khung viền khi đúng 1 tab đang có khung chọn
      if (borderedHistoryTabs.length === 1) {
        return classifyTabText(borderedHistoryTabs[0]);
      }
      return '';
    }

    function hasImagingPageContext() {
      const rawText = scanRoot === document ? (document.body?.innerText || '') : (scanRoot.innerText || '');
      const sample = rawText.slice(0, 6000).toLowerCase();
      // Không dùng "lịch sử cđha / lịch sử tdcn" vì tên tab luôn hiển thị trên mọi tab khác
      return /mô tả|bác sĩ đọc|kỹ thuật viên|nơi thực hiện|thời gian trả kết quả|thời gian thực hiện|đồng bộ diễn biến|chẩn đoán hình ảnh|thăm dò chức năng/.test(sample);
    }

    function readFieldValue(box) {
      if (!box) return { text: '', isEditableInput: false };
      if (box.tagName === 'TH' || box.closest?.('thead')) {
        return { text: '', isEditableInput: false };
      }

      const field = box.matches?.('textarea, input:not([type="checkbox"]):not([type="radio"]):not([type="hidden"]), [contenteditable="true"]')
        ? box
        : box.querySelector?.('textarea, input:not([type="checkbox"]):not([type="radio"]):not([type="hidden"]), [contenteditable="true"]');

      if (field && isVisible(field)) {
        if (field === document.activeElement && !field.readOnly && !field.disabled) {
          return { text: '', isEditableInput: true };
        }
        const isEditableInput = !field.readOnly && !field.disabled;
        const raw = field.isContentEditable ? (field.innerText || field.textContent) : field.value;
        const cleaned = cleanConclusionText(raw);
        if (cleaned && !ignoredVals.has(cleaned.toLowerCase())) {
          return { text: cleaned, isEditableInput };
        }
        return { text: '', isEditableInput };
      }

      if (isVisible(box)) {
        const raw = cleanConclusionText(box.innerText || box.textContent);
        if (raw && raw.length <= 1200 && !ignoredVals.has(raw.toLowerCase())) {
          return { text: raw, isEditableInput: false };
        }
      }
      return { text: '', isEditableInput: false };
    }

    const activeTabState = detectActiveTabState();
    // Đang đứng ở tab Lịch sử KCB / Lịch sử XN / Thuốc / Vật tư... -> không bao giờ quét CĐHA
    if (activeTabState === 'NON_IMG') return null;

    const activeTabCat = (activeTabState === 'CĐHA' || activeTabState === 'TDCN') ? activeTabState : '';
    const pageHasContext = Boolean(activeTabCat) || hasImagingPageContext();
    if (!pageHasContext) return null;

    // 1. Tìm ô / khối văn bản "Kết luận"
    let bestConclusion = '';
    const labelNodes = Array.from(scanRoot.querySelectorAll('label, div, span, td, p, h3, h4, h5, strong, b, legend'));
    for (const node of labelNodes) {
      if (!isVisible(node)) continue;
      if (node.closest('thead')) continue;
      if (node.querySelector('textarea, input, select')) continue;
      const lbl = clean(node.innerText || node.textContent).toLowerCase().replace(/:$/, '').trim();
      if (!lbl || lbl.length > 35) continue;
      if (!/^kết luận(?:\s+(?:cđha|tdcn|siêu âm|x-?quang|điện tim|nội soi|chung))?$/.test(lbl)) continue;

      const candidates = [];
      const forId = node.getAttribute?.('for');
      if (forId) candidates.push(document.getElementById(forId));
      candidates.push(
        node.nextElementSibling,
        node.parentElement,
        node.parentElement?.nextElementSibling,
        node.closest?.('tr')?.nextElementSibling
      );

      // Bỏ qua dòng tiêu đề của bảng lưới nhiều cột (VD: ... | Kết luận | Tác vụ)
      const ownerRow = node.closest('tr');
      const isWideGridRow = Boolean(ownerRow && (ownerRow.cells?.length || 0) >= 4);

      for (const box of candidates.filter(Boolean)) {
        const hasInput = Boolean(box.matches?.('textarea, input, [contenteditable="true"]') || box.querySelector?.('textarea, input, [contenteditable="true"]'));
        if (isWideGridRow && !hasInput) continue;

        if (box === node.parentElement && !hasInput) {
          if (['TR', 'THEAD', 'TBODY', 'TABLE'].includes(box.tagName)) continue;
          const pTxt = clean(box.innerText || box.textContent);
          if (pTxt.length > lbl.length + 2 && pTxt.length <= 1200 && pTxt.toLowerCase().startsWith(lbl)) {
            const stripped = cleanConclusionText(pTxt);
            if (stripped && !ignoredVals.has(stripped.toLowerCase())) {
              bestConclusion = stripped;
              break;
            }
          }
          continue;
        }
        const res = readFieldValue(box);
        if (res.text) {
          bestConclusion = res.text;
          break;
        }
      }
      if (bestConclusion) break;
    }

    if (!bestConclusion) {
      const tas = Array.from(scanRoot.querySelectorAll('textarea')).filter(isVisible);
      for (const ta of tas) {
        if (ta === document.activeElement && !ta.readOnly && !ta.disabled) continue;
        const hint = `${ta.placeholder || ''} ${ta.name || ''} ${ta.id || ''}`.toLowerCase();
        if (/kết luận|ketluan|ket_luan|conclusion/.test(hint)) {
          const val = cleanConclusionText(ta.value);
          if (val && !ignoredVals.has(val.toLowerCase())) { bestConclusion = val; break; }
        }
      }
    }

    if (!bestConclusion) return null;

    // 2. Lấy chuẩn Tên dịch vụ:
    let examName = '';
    let tableTime = '';

    function extractFromDetailServiceTable(tbl) {
      if (!tbl || !isVisible(tbl)) return '';
      const headerRow = tbl.tHead?.rows?.[0] || tbl.rows?.[0];
      const rows = (tbl.tBodies?.length ? Array.from(tbl.tBodies[0].rows) : Array.from(tbl.rows))
        .filter((r) => r !== headerRow && isVisible(r));
      for (const r of rows) {
        const cells = Array.from(r.cells || []);
        for (const c of cells) {
          const cleaned = cleanServiceTitle(getCellText(c));
          if (cleaned) return cleaned;
        }
      }
      return '';
    }

    for (const node of labelNodes) {
      if (!isVisible(node)) continue;
      if (node.querySelector('table, input, textarea, select')) continue;
      const lbl = clean(node.innerText || node.textContent).toLowerCase().replace(/:$/, '').trim();
      if (lbl !== 'dịch vụ' && lbl !== 'tên dịch vụ' && lbl !== 'danh sách dịch vụ') continue;

      const containers = [
        node.nextElementSibling,
        node.parentElement,
        node.parentElement?.nextElementSibling
      ].filter(Boolean);

      for (const box of containers) {
        const tbl = box.matches?.('table') ? box : box.querySelector?.('table');
        const found = extractFromDetailServiceTable(tbl);
        if (found) {
          examName = found;
          break;
        }
      }
      if (examName) break;
    }

    if (!examName) {
      for (const tbl of visibleTables) {
        const headerRow = tbl.tHead?.rows?.[0] || tbl.rows?.[0];
        if (!headerRow) continue;
        const hCells = Array.from(headerRow.cells || []);
        const hTexts = hCells.map((c) => getCellText(c).toLowerCase());

        let svcColIdx = hTexts.findIndex((h) =>
          !h.includes('loại xét nghiệm') && !h.includes('chỉ số') &&
          (h.includes('tên dịch vụ') || h === 'dịch vụ' || h.includes('tên kỹ thuật') ||
           h.includes('kỹ thuật') || h.includes('tên cđha') || h.includes('tên tdcn') || h.includes('loại dịch vụ'))
        );
        const timeColIdx = hTexts.findIndex((h) => h.includes('thời gian') || h.includes('ngày'));

        if (svcColIdx === -1 && timeColIdx !== -1 && hCells.length > timeColIdx + 1) {
          svcColIdx = timeColIdx + 1;
        }
        if (svcColIdx === -1) continue;

        let bodyRows = (tbl.tBodies?.length ? Array.from(tbl.tBodies[0].rows) : Array.from(tbl.rows).slice(1))
          .filter((r) => r !== headerRow && isVisible(r) && r.cells && r.cells.length > svcColIdx);

        if (!bodyRows.length) {
          const paired = findPairedBodyTable(tbl, hCells.length);
          if (paired) {
            bodyRows = (paired.tBodies?.length ? Array.from(paired.tBodies[0].rows) : Array.from(paired.rows))
              .filter((r) => isVisible(r) && r.cells && r.cells.length > svcColIdx);
          }
        }
        if (!bodyRows.length) continue;

        let selRow = bodyRows.find((r) =>
          r.getAttribute('aria-selected') === 'true' ||
          /\b(active|selected|current|highlight|checked|k-state-selected|ant-table-row-selected|el-table__row--current)\b/i.test(r.className || '') ||
          r.querySelector('input[type="radio"]:checked, input[type="checkbox"]:checked')
        );

        if (!selRow) {
          const boldRows = bodyRows.filter((r) => {
            const cell = r.cells[svcColIdx];
            if (!cell) return false;
            if (cell.querySelector('b, strong')) return true;
            const fw = window.getComputedStyle(cell).fontWeight;
            const numFw = parseInt(fw, 10);
            return fw === 'bold' || (!isNaN(numFw) && numFw >= 600);
          });
          if (boldRows.length === 1) selRow = boldRows[0];
        }

        if (!selRow && bodyRows.length === 1) selRow = bodyRows[0];

        if (selRow) {
          const found = cleanServiceTitle(getCellText(selRow.cells[svcColIdx]));
          if (found) {
            examName = found;
            if (timeColIdx !== -1 && selRow.cells[timeColIdx]) {
              tableTime = getCellText(selRow.cells[timeColIdx]);
            }
            break;
          }
        }
      }
    }

    if (!examName) {
      examName = cleanServiceTitle(meta.serviceName);
    }

    const probe = `${examName} ${bestConclusion}`.toLowerCase();
    let category = activeTabCat;

    if (!examName) {
      if (/nhịp xoang|block nhánh|điện tâm đồ|\becg\b|sóng t|đoạn st|trục trung gian|ck\/ph/.test(probe)) {
        examName = 'Điện tim';
      } else if (/nội soi|niêm mạc dạ dày|hang vị|thực quản|tá tràng|đại tràng|màng nhĩ|cuốn mũi/.test(probe)) {
        examName = 'Nội soi';
      } else if (/cắt lớp|\bct\b|tỷ trọng/.test(probe)) {
        examName = 'Chụp cắt lớp vi tính';
      } else if (/cộng hưởng từ|\bmri\b|đĩa đệm/.test(probe)) {
        examName = 'Chụp MRI';
      } else if (/x-?quang|phế trường|góc sườn hoành|bóng tim|cung động mạch chủ/.test(probe)) {
        examName = 'Chụp X-quang';
      } else if (/siêu âm|nhu mô gan|túi mật|lách|thận|bàng quang|tuyến giáp|ổ bụng|tâm thu|van ba lá|thất phải/.test(probe)) {
        examName = 'Siêu âm';
      } else if (/điện não|\beeg\b/.test(probe)) {
        examName = 'Điện não';
      } else {
        examName = activeTabCat || 'CĐHA';
      }
    }

    if (!category) {
      if (/điện tim|đtđ|\becg\b|nội soi|điện não|\beeg\b|điện cơ|hô hấp ký|chức năng hô hấp|thăm dò|tdcn|holter|loãng xương/.test(probe)) {
        category = 'TDCN';
      } else {
        category = 'CĐHA';
      }
    }

    return {
      type: 'cls_conclusion',
      score: 10,
      rowCount: 1,
      text: ['1', examName, bestConclusion, category, ''].join('\t'),
      meta: {
        ...meta,
        serviceName: examName,
        resultTime: meta.resultTime || tableTime
      }
    };
  }

  const conclusionHit = extractConclusionFromHIS();
  if (conclusionHit) return conclusionHit;
  // --- Mở rộng HSBA: Quét Phiếu khám chuyên khoa khám bệnh (XML / PDF) ---
  async function extractSpecialtyConsultFromHSBA() {
    function getViewerElement() {
      const viewers = Array.from(document.querySelectorAll('iframe, embed, object'))
        .filter((el) => {
          if (!isVisible(el)) return false;
          const r = el.getBoundingClientRect();
          return r.width >= 260 && r.height >= 200;
        })
        .sort((a, b) => {
          const ra = a.getBoundingClientRect();
          const rb = b.getBoundingClientRect();
          return (rb.width * rb.height) - (ra.width * ra.height);
        });
      return viewers[0] || null;
    }

    function findSpecialtyHeaderAbove(viewer) {
      const vr = viewer.getBoundingClientRect();
      const nodes = Array.from(document.querySelectorAll('div, span, p, h1, h2, h3, h4, h5, label, b, strong, td'));
      let best = '';
      for (const n of nodes) {
        if (!isVisible(n) || n.childElementCount > 3) continue;
        const txt = clean(n.innerText || n.textContent);
        if (!txt || txt.length > 160 || !/phiếu\s+khám\s+chuyên\s+khoa/i.test(txt)) continue;
        const r = n.getBoundingClientRect();
        const alignedRight = r.left >= vr.left - 120;
        const aboveViewer = r.bottom <= vr.top + 120 && r.top >= vr.top - 220;
        if (alignedRight && aboveViewer) {
          if (!best || txt.length < best.length) best = txt;
        }
      }
      if (best) return best;

      const activeTreeNodes = Array.from(document.querySelectorAll(
        '.active, .selected, .current, .k-state-selected, .jstree-clicked, [aria-selected="true"], a, span, li'
      ));
      for (const n of activeTreeNodes) {
        if (!isVisible(n) || n.childElementCount > 2) continue;
        const txt = clean(n.innerText || n.textContent);
        if (!txt || txt.length > 140 || !/phiếu\s+khám\s+chuyên\s+khoa/i.test(txt)) continue;
        const cls = String(n.className || '');
        const st = window.getComputedStyle(n);
        const isHighlighted =
          n.getAttribute('aria-selected') === 'true' ||
          /\b(active|selected|current|clicked|focus)\b/i.test(cls) ||
          (st.backgroundColor && st.backgroundColor !== 'rgba(0, 0, 0, 0)' && st.backgroundColor !== 'transparent');
        if (isHighlighted) return txt;
      }
      return '';
    }

    function resolvePdfSource(el, depth = 0) {
      if (!el || depth > 3) return { url: '', inlineText: '' };
      const isValidUrl = (u) => Boolean(u && !/^about:blank(?:[?#].*)?$/i.test(String(u).trim()));

      if (el.tagName === 'IFRAME') {
        const ownUrl = el.src || el.getAttribute('src') || '';
        let frameHref = '';
        try {
          frameHref = el.contentWindow?.location?.href || '';
          const doc = el.contentDocument;
          if (doc && doc.body) {
            const innerViewer = doc.querySelector('embed[src], object[data], iframe[src]');
            if (innerViewer) {
              const nested = resolvePdfSource(innerViewer, depth + 1);
              if (nested.inlineText || isValidUrl(nested.url)) return nested;
            }
            const bodyTxt = doc.body.innerText || '';
            if (/kết\s*quả\s*khám\s*chuyên\s*khoa/i.test(bodyTxt)) {
              return { url: '', inlineText: bodyTxt };
            }
          }
        } catch {}
        return { url: isValidUrl(frameHref) ? frameHref : (isValidUrl(ownUrl) ? ownUrl : ''), inlineText: '' };
      }
      if (el.tagName === 'EMBED') {
        const u = el.src || el.getAttribute('src') || '';
        return { url: isValidUrl(u) ? u : '', inlineText: '' };
      }
      if (el.tagName === 'OBJECT') {
        const u = el.data || el.getAttribute('data') || '';
        return { url: isValidUrl(u) ? u : '', inlineText: '' };
      }
      return { url: '', inlineText: '' };
    }

    const viewer = getViewerElement();
    if (!viewer) {
      const directTxt = document.body?.innerText || '';
      if (/phiếu\s+khám\s+chuyên\s+khoa/i.test(directTxt) && /kết\s*quả\s*khám\s*chuyên\s*khoa/i.test(directTxt)) {
        return {
          type: 'cls_pdf_specialty',
          inlineText: directTxt,
          pdfSig: 'inline|' + directTxt.slice(0, 120),
          headerTitle: '',
          meta
        };
      }
      return null;
    }

    const headerTitle = findSpecialtyHeaderAbove(viewer);
    if (!headerTitle) return null;

    const { url, inlineText } = resolvePdfSource(viewer);
    const specMeta = {
      ...meta,
      resultTime: ''
    };

    if (inlineText) {
      return {
        type: 'cls_pdf_specialty',
        inlineText,
        pdfSig: `${headerTitle}|inline`,
        headerTitle,
        meta: specMeta
      };
    }

    if (!url || /^about:blank$/i.test(url)) return null;

    if (/^data:application\/pdf[^,]*;base64,/i.test(url)) {
      const b64 = url.slice(url.indexOf(',') + 1).replace(/#.*$/, '').replace(/\s+/g, '');
      return {
        type: 'cls_pdf_specialty',
        pdfBase64: b64,
        pdfSig: `${headerTitle}|data:${b64.length}`,
        headerTitle,
        meta: specMeta
      };
    }

    let absUrl = url;
    try { absUrl = new URL(url, window.location.href).href; } catch {}

    try {
		const resp = await fetch(absUrl, { credentials: 'include', cache: 'force-cache' });
		if (resp.ok) {
        const buf = await resp.arrayBuffer();
        if (buf && buf.byteLength >= 100 && buf.byteLength <= 8 * 1024 * 1024) {
          const bytes = new Uint8Array(buf);
          const isPdf = bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46;
          if (!isPdf) {
            const textFallback = new TextDecoder('utf-8').decode(bytes);
            if (/kết\s*quả\s*khám\s*chuyên\s*khoa/i.test(textFallback)) {
              return {
                type: 'cls_pdf_specialty',
                inlineText: textFallback.replace(/<[^>]+>/g, '\n'),
                pdfSig: `${headerTitle}|${absUrl}`,
                headerTitle,
                meta: specMeta
              };
            }
          } else {
            let bin = '';
            const chunkSize = 0x8000;
            for (let i = 0; i < bytes.length; i += chunkSize) {
              bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
            }
            return {
              type: 'cls_pdf_specialty',
              pdfBase64: btoa(bin),
              pdfSig: `${headerTitle}|${absUrl}`,
              headerTitle,
              meta: specMeta
            };
          }
        }
      }
    } catch {}

    // Nếu fetch trong trang bị chặn CORS -> chuyển URL về Background tự tải
    if (/^https?:\/\//i.test(absUrl)) {
      return {
        type: 'cls_pdf_specialty',
        pdfUrl: absUrl,
        pdfSig: `${headerTitle}|${absUrl}`,
        headerTitle,
        meta: specMeta
      };
    }
    return null;
  }

  const specialtyHit = await extractSpecialtyConsultFromHSBA();
  if (specialtyHit) return specialtyHit;
  if (visibleTables.length > 0) {
    let bestTable = visibleTables[0];
    for (const t of visibleTables) {
      if ((t.innerText || '').length > (bestTable.innerText || '').length) {
        bestTable = t;
      }
    }
    let resultText = '';
    for (const row of bestTable.rows) {
      if (!isVisible(row)) continue;
      resultText += Array.from(row.cells).map(getCellText).join('\t') + '\n';
    }
    return { type: 'table', text: resultText.trim(), meta };
  }

  if (meta.patientId || meta.patientName || meta.serviceName) {
    return { type: 'meta_only', text: '', meta };
  }

  return null;
}
function pickBestResult(results, mode = 'manual') {
  const validResults = (results || []).map((r) => r.result).filter(Boolean);
  const clsTableHit = validResults
    .filter((r) => r.type === 'cls_table' && r.text.trim())
    .sort((a, b) => (b.score - a.score) || (b.rowCount - a.rowCount))[0];

  const conclusionHit = validResults
    .filter((r) => r.type === 'cls_conclusion' && r.text.trim())
    .sort((a, b) => (b.score - a.score) || (b.text.length - a.text.length))[0];

  const pdfSpecialtyHit = validResults.find(
    (r) => r.type === 'cls_pdf_specialty' && (r.pdfBase64 || r.inlineText || r.pdfUrl)
  );

  if (mode === 'auto') {
    return clsTableHit || conclusionHit || pdfSpecialtyHit || null;
  }

  const selectionHit = validResults.find((r) => r.type === 'selection' && r.text.trim());
  const fallbackTableHit = validResults
    .filter((r) => r.type === 'table' && r.text.trim())
    .sort((a, b) => b.text.length - a.text.length)[0];

  return selectionHit || clsTableHit || conclusionHit || pdfSpecialtyHit || fallbackTableHit || null;
}

const pdfParseCache = new Map();

function parseSpecialtyConsultText(fullText, headerTitle = '') {
  const cleanLine = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  const normalized = String(fullText || '').replace(/\r/g, '');
  const mStart = normalized.match(/kết\s*quả\s*khám\s*chuyên\s*khoa\s*:?/i);
  if (!mStart) return null;

  const after = normalized.slice(mStart.index + mStart[0].length);

  // Chặn mọi dòng ngày tháng kiểu hành chính (kể cả có địa danh phía trước: "Nghĩa Lộ, ngày 30 tháng 11 năm 2026" hoặc "Ngày ... tháng ... năm ...")
  const vnDateFooterRe = /(?:^|[\s,])ngày\s*(?:\d{1,2}|\.{2,}|_+)?\s*tháng\s*(?:\d{1,2}|\.{2,}|_+)?\s*năm(?:\s*(?:\d{2,4}|\.{2,}|_+))?/i;

  // Chặn dòng chữ ký, số trang, hoặc dòng chỉ chứa ngày giờ
  const stopStartRe = /^(?:(?:bác\s*sĩ|bs\.?)\s*(?:khám|chuyên\s*khoa|điều\s*trị|thực\s*hiện)|họ\s*(?:và|&)?\s*tên\s*:|chữ\s*ký|người\s*(?:thực\s*hiện|ký)|\(?\s*ký(?:\s*tên|\s*bởi|,)|ngày\s*ký|thời\s*gian\s*ký|đã\s*ký|xác\s*nhận|trưởng\s*khoa|trang\s+\d+|(?:ngày\s*:?\s*)?\d{1,2}[/-]\d{1,2}[/-]\d{2,4}(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?\s*$|\d{1,2}:\d{2}(?::\d{2})?\s*(?:ngày\s*)?\d{1,2}[/-]\d{1,2}[/-]\d{2,4}\s*$|\d+\s*\/\s*\d+\s*$)/i;

  const bodyLines = [];
  for (const rawLine of after.split('\n')) {
    let line = cleanLine(rawLine);
    if (!line) continue;
    if (stopStartRe.test(line)) break;

    const mDate = line.match(vnDateFooterRe);
    if (mDate) {
      const before = line.slice(0, mDate.index).trim();
      // Nếu phía trước chỉ là địa danh/giờ (VD: "Nghĩa Lộ,", "Hồi 08 giờ 30,") thì dừng luôn; nếu dính cuối câu kết quả thì cắt bỏ phần ngày
      if (before && before.length > 40 && !/,\s*$|giờ|phút/i.test(before)) {
        line = before;
      } else {
        break;
      }
    }

    // Bỏ ký hiệu đầu dòng (*, -, •, font Wingdings) và ngày giờ đầu dòng nếu HIS tự chèn
    line = line
      .replace(/^[\s\-–—•+*▪▫►●○✓✔\u2022\u25AA-\u25FF\uF000-\uF8FF]+/, '')
      .replace(/^[FfVvQq]\s+(?=khám\b)/, '')
      .replace(/^(?:ngày\s*)?\d{1,2}[/-]\d{1,2}[/-]\d{2,4}(?:\s*,?\s*\d{1,2}:\d{2}(?::\d{2})?)?\s*[:\-–—]?\s*/i, '')
      .replace(/^\d{1,2}:\d{2}(?::\d{2})?\s*(?:ngày\s*)?\d{1,2}[/-]\d{1,2}[/-]\d{2,4}\s*[:\-–—]?\s*/i, '')
      .trim();

    if (!line || /^[-–—._]+$/.test(line)) continue;
    bodyLines.push(line);
    if (mDate) break;
  }

  if (!bodyLines.length) return { emptySection: true };

  let mergedBody = '';
  for (const line of bodyLines) {
    if (!mergedBody) {
      mergedBody = line;
    } else if (/[.;:!?]$/.test(mergedBody)) {
      mergedBody += ' ' + line;
    } else if (/^(?:chẩn\s*đoán|kết\s*luận|đề\s*nghị|xử\s*trí|lời\s*dặn|hẹn\s*khám)\s*:/i.test(line)) {
      mergedBody += '. ' + line;
    } else {
      mergedBody += '; ' + line;
    }
  }

  // Xóa ngày tháng dính ở cuối đoạn (không đụng đến thị lực 2/10, 6/10...)
  mergedBody = mergedBody
    .replace(/\t+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/(?:[.;,\s]+)(?:ngày\s*)?\d{1,2}[/-]\d{1,2}[/-]\d{2,4}(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?\s*$/i, '')
    .replace(/(?:[.;,\s]+)\d{1,2}:\d{2}(?::\d{2})?\s*(?:ngày\s*)?\d{1,2}[/-]\d{1,2}[/-]\d{2,4}\s*$/i, '')
    .trim();

  if (!mergedBody) return { emptySection: true };

  let examName = '';
  let resultBody = mergedBody;
  const leadMatch = mergedBody.match(/^(Khám(?:\s+chuyên\s+khoa)?\s+[^:]{2,45})\s*:\s*(.+)$/i);
  if (leadMatch) {
    examName = cleanLine(leadMatch[1]);
    resultBody = cleanLine(leadMatch[2]);
  }

  if (!examName) {
    const reqMatch = normalized.match(/yêu\s*cầu\s*khám\s*chuyên\s*khoa\s*\n\s*([^\n]{3,60})/i);
    if (reqMatch) {
      const req = cleanLine(reqMatch[1]).replace(/^[-–—•+*F]\s+/, '');
      if (req && !stopStartRe.test(req)) examName = req;
    }
  }
  if (!examName) {
    const sendMatch = normalized.match(/kính\s*gửi\s*:\s*([^\n]{3,60})/i);
    if (sendMatch) {
      const dept = cleanLine(sendMatch[1]).replace(/\s*\([^)]*\)\s*$/, '').replace(/^phòng\s*khám\s*/i, '');
      if (dept) examName = `Khám chuyên khoa ${dept}`;
    }
  }
  if (!examName) examName = 'Khám chuyên khoa';

  let pdfPatientName = '';
  const pMatch = normalized.match(/họ\s*(?:và\s*)?tên\s*người\s*bệnh\s*:\s*([^\n]+)/i);
  if (pMatch) {
    pdfPatientName = cleanLine(pMatch[1].replace(/\s+(?:tuổi|năm\s*sinh|giới\s*tính)\s*:.*$/i, ''));
  }

  return {
    examName: examName.slice(0, 75),
    resultBody,
    patientName: pdfPatientName,
    resultTime: ''
  };
}

function joinPdfItems(items) {
  const sorted = [...(items || [])].sort((a, b) => a.x - b.x);
  let out = '';
  let prev = null;
  for (const cur of sorted) {
    const s = String(cur.str || '');
    if (!s.trim()) continue;
    if (!prev) {
      out = s;
    } else {
      const gap = cur.x - (prev.x + prev.w);
      const needSpace = !out.endsWith(' ') && !s.startsWith(' ') && !(prev.w > 0 && gap < 1.5);
      out += (needSpace ? ' ' : '') + s;
    }
    prev = cur;
  }
  return out.replace(/\s+/g, ' ').trim();
}

function parseLabPdfLines(lines, fullText, headerTitle = '') {
  const cleanLine = (s) => String(s || '').normalize('NFC').replace(/\s+/g, ' ').trim();
  const normalized = String(fullText || '').normalize('NFC').replace(/\r/g, '');
  const labLines = Array.isArray(lines) ? lines : [];

  let patientName = '';
  const mName = normalized.match(/họ\s*(?:và\s*)?tên(?:\s*người\s*bệnh)?\s*:\s*([^\n]+)/i);
  if (mName) {
    patientName = cleanLine(mName[1].replace(/\s+(?:tuổi|năm\s*sinh|giới\s*tính)\s*:.*$/i, ''));
  }
  let patientId = '';
  const mPid = normalized.match(/(?:pid|mã\s*bn)\s*:\s*([A-Za-z0-9_-]{4,20})/i);
  if (mPid) patientId = cleanLine(mPid[1]);
  let pdfResultTime = '';
	const mTime = normalized.match(/thời\s*gian\s*trả\s*(?:kq|kết\s*quả)\s*:\s*([^\n]+)/i);
	if (mTime) {
	  const mt = cleanLine(mTime[1]).match(/(?:\d{1,2}:\d{2}\s+\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|\d{1,2}[/-]\d{1,2}[/-]\d{2,4}(?:\s+\d{1,2}:\d{2})?)/);
	  if (mt) pdfResultTime = mt[0];
	}
  // Gom các dòng theo từng trang để bỏ sạch phần hành chính lặp lại ở đầu trang 2, 3...
  const pageMap = new Map();
  for (const ln of labLines) {
    const p = ln?.page || 1;
    if (!pageMap.has(p)) pageMap.set(p, []);
    pageMap.get(p).push(ln);
  }
  const pageNums = Array.from(pageMap.keys()).sort((a, b) => a - b);

  const PAGE_STOP_RE = /^(?:kết\s*quả\s*chỉ\s*có\s*giá\s*trị|trang\s+\d+\s*(?:\/|của)\s*\d+|ngày\s*(?:\d{1,2}|\.{2,}|_+)?\s*tháng\s*(?:\d{1,2}|\.{2,}|_+)?\s*năm|trưởng\s*khoa|khoa\s*xét\s*nghiệm|người\s*ký|(?:bác\s*sĩ|bs\.?)\s*(?:đọc|xét\s*nghiệm|điều\s*trị)|(?:cn|ktv|ksv)\.\s*\S|signature\s*valid|ký\s*bởi|đã\s*ký|ghi\s*chú\s*:)/i;
  const META_LINE_RE = /^(?:ctcp\b|bệnh\s*viện\b|phiếu\s*kết\s*quả|họ\s*(?:và\s*)?tên|địa\s*chỉ\s*:|khoa\s*\/?\s*phòng\s*:|chẩn\s*đoán\s*:|người\s*(?:lấy|nhận|thực\s*hiện)|giờ\s*(?:lấy|nhận)|thời\s*gian\s*trả|tình\s*trạng\s*mẫu|bác\s*sĩ\s*cđ|đối\s*tượng\s*:|pid\s*:|sid\s*:|x?\s*xn\s*(?:thường|cấp\s*cứu))/i;
  const SECTION_RE = /^(?:xét\s*nghiệm\s+\S+|tổng\s*phân\s*tích\s*nước\s*tiểu|huyết\s*học|hóa\s*sinh|sinh\s*hóa|đông\s*máu|miễn\s*dịch|điện\s*giải|vi\s*sinh|khí\s*máu|nước\s*tiểu)/i;
  const HEADER_FRAG_RE = /^(?:stt|tt|#|tên\s*xét\s*nghiệm|tên\s*xn|chỉ\s*số|kết\s*quả|kq|khoảng\s*tham\s*chiếu|khoảng\s*tham|khoảng|tham\s*chiếu|chiếu|trị\s*số|bình\s*thường|csbt|đơn\s*vị|đv|\s)+$/i;

  function buildHeaderChunks(pLines, idx, y) {
    const chunks = [];
    for (let j = Math.max(0, idx - 2); j <= Math.min(pLines.length - 1, idx + 2); j++) {
      const ln = pLines[j];
      if (Math.abs(ln.y - y) > 18) continue;
      const lnText = cleanLine(joinPdfItems(ln.items));
      if (!lnText || META_LINE_RE.test(lnText)) continue;
      const sorted = [...(ln.items || [])].sort((a, b) => a.x - b.x);
      let cur = null;
      for (const it of sorted) {
        const s = cleanLine(it.str);
        if (!s) continue;
        const x0 = it.x;
        const x1 = it.x + (it.w || 0);
        if (!cur) {
          cur = { x0, x1, text: s };
        } else if (x0 - cur.x1 <= 12) {
          cur.text = `${cur.text} ${s}`.replace(/\s+/g, ' ').trim();
          cur.x1 = Math.max(cur.x1, x1);
        } else {
          chunks.push(cur);
          cur = { x0, x1, text: s };
        }
      }
      if (cur) chunks.push(cur);
    }
    return chunks.map((ch) => ({ ...ch, c: (ch.x0 + ch.x1) / 2 }));
  }

  function detectColsAt(pLines, idx) {
    const base = pLines[idx];
    const baseText = cleanLine(joinPdfItems(base.items));
    if (!baseText || META_LINE_RE.test(baseText)) return null;
    if (!/(?:tên\s*xét\s*nghiệm|tên\s*xn|chỉ\s*số|kết\s*quả)/i.test(baseText)) return null;

    const chunks = buildHeaderChunks(pLines, idx, base.y);
    const findSpan = (re) => chunks.find((ch) => re.test(ch.text)) || null;

    const name = findSpan(/(?:tên\s*xét\s*nghiệm|tên\s*xn|chỉ\s*số)/i);
    const val = findSpan(/(?:^kết\s*quả$|\bkết\s*quả\b|^kq$)/i);
    if (!name || !val || val.c <= name.c) return null;

    const stt = findSpan(/^(?:stt|tt|#)$/i);
    const ref = findSpan(/(?:khoảng\s*tham|tham\s*chiếu|trị\s*số|csbt|bình\s*thường)/i);
    const unit = findSpan(/(?:đơn\s*vị|^đv$)/i);

    const dVR = (ref && ref.c > val.c) ? (ref.c - val.c) : 85;
    const sttMaxX = stt ? (stt.x1 + 8) : (name ? Math.max(40, name.x0 - 20) : 65);
    const nameValSplit = Math.min(val.x0 - 10, val.c - 0.36 * dVR);
    const valRefSplit = (ref && ref.c > val.c) ? (val.c + 0.40 * dVR) : (val.x1 + 25);
    const refUnitSplit = (ref && unit && unit.c > ref.c)
      ? ((ref.c + unit.c) / 2)
      : (unit ? (unit.x0 - 14) : 9999);

    return { sttMaxX, nameValSplit, valRefSplit, refUnitSplit, headerY: base.y };
  }

  const groups = [];
  let currentGroup = { serviceName: '', rows: [] };
  let autoStt = 1;
  let cols = null;

  for (const pNum of pageNums) {
    const pLines = pageMap.get(pNum) || [];
    let pageHeaderIdx = -1;
    let pageCols = null;

    for (let i = 0; i < pLines.length; i++) {
      const c = detectColsAt(pLines, i);
      if (c) {
        pageHeaderIdx = i;
        pageCols = c;
        break;
      }
    }

    if (pageCols) cols = pageCols;
    if (!cols) continue;

    const startIdx = pageHeaderIdx !== -1 ? pageHeaderIdx + 1 : 0;

    for (let i = startIdx; i < pLines.length; i++) {
      const line = pLines[i];
      const fullLine = cleanLine(joinPdfItems(line.items));
      if (!fullLine) continue;

      if (PAGE_STOP_RE.test(fullLine)) break;
      if (META_LINE_RE.test(fullLine)) continue;
      if (HEADER_FRAG_RE.test(fullLine)) continue;

      // Bỏ phần mảnh chữ còn sót thuộc băng tiêu đề cột của chính trang đó (VD: "chiếu")
      if (pageCols && Math.abs(line.y - pageCols.headerY) <= 18) {
        if (!/^\d+\s+\S/.test(fullLine) && !SECTION_RE.test(fullLine)) continue;
      }

      const buckets = { stt: [], name: [], value: [], ref: [], unit: [] };
      for (const it of line.items) {
        const s = cleanLine(it.str);
        if (!s) continue;
        const cx = it.x + it.w / 2;
        if (cx <= cols.sttMaxX && /^\d+[.)]?$/.test(s)) {
          buckets.stt.push(it);
        } else if (cx < cols.nameValSplit) {
          buckets.name.push(it);
        } else if (cx < cols.valRefSplit) {
          buckets.value.push(it);
        } else if (cx < cols.refUnitSplit) {
          buckets.ref.push(it);
        } else {
          buckets.unit.push(it);
        }
      }

      const stt = cleanLine(joinPdfItems(buckets.stt)).replace(/[.)]$/, '');
      const name = cleanLine(joinPdfItems(buckets.name));
      const value = cleanLine(joinPdfItems(buckets.value));
      const ref = cleanLine(joinPdfItems(buckets.ref));
      const unit = cleanLine(joinPdfItems(buckets.unit));

      if (!stt && !value && !ref && !unit && SECTION_RE.test(fullLine)) {
        if (currentGroup.rows.length) groups.push(currentGroup);
        currentGroup = { serviceName: fullLine, rows: [] };
        autoStt = 1;
        continue;
      }

      if (!stt && !value && currentGroup.rows.length) {
        const prev = currentGroup.rows[currentGroup.rows.length - 1];
        if (prev.page === pNum) {
          if (
            name &&
            name.length <= 45 &&
            !PAGE_STOP_RE.test(name) &&
            !META_LINE_RE.test(name) &&
            !HEADER_FRAG_RE.test(name)
          ) {
            prev.name = `${prev.name} ${name}`.trim();
          }
          if (ref) prev.ref = `${prev.ref} ${ref}`.trim();
          if (unit) prev.unit = `${prev.unit} ${unit}`.trim();
        }
        continue;
      }

      if (!name || !value) continue;

      currentGroup.rows.push({
        page: pNum,
        stt: /^\d+$/.test(stt) ? stt : String(autoStt++),
        name,
        value,
        ref: ref || '—',
        unit
      });
    }
  }

  if (currentGroup.rows.length) groups.push(currentGroup);

  return groups
    .filter((g) => g.rows.length > 0)
    .map((g) => ({
      type: 'cls_table',
      score: 10,
      rowCount: g.rows.length,
      text: g.rows.map((r) => [r.stt, r.name, r.value, r.ref, r.unit].join('\t')).join('\n'),
      meta: {
        patientName,
        patientId,
        serviceName: g.serviceName || headerTitle || '',
        resultTime: pdfResultTime
      }
    }));
}

function isMicrobiologyPdfText(rawText, headerTitle = '') {
  const probe = `${headerTitle}\n${String(rawText || '').slice(0, 2200)}`.normalize('NFC');
  if (/kháng\s*sinh\s*đồ|mức\s*độ\s*nhạy\s*cảm|định\s*danh\s*vi\s*khuẩn|vi\s*khuẩn\s*phân\s*lập/i.test(probe)) {
    return true;
  }
  if (/nuôi\s*cấy\s*(?:vi\s*khuẩn|định\s*danh|máu|đờm|nước\s*tiểu|dịch|mủ|phân)|kết\s*quả\s*nuôi\s*cấy/i.test(probe)) {
    return !/khoảng\s*tham\s*chiếu|trị\s*số\s*bình\s*thường/i.test(probe);
  }
  return false;
}

function parseMicrobiologyPdf(lines, fullText, headerTitle = '') {
  const cleanLine = (s) => String(s || '').normalize('NFC').replace(/\s+/g, ' ').trim();
  const normalized = String(fullText || '').normalize('NFC').replace(/\r/g, '');
  const pdfLines = Array.isArray(lines) ? lines : [];

  let patientName = '';
  const mName = normalized.match(/họ\s*(?:và\s*)?tên(?:\s*người\s*bệnh)?\s*:\s*([^\n]+)/i);
  if (mName) {
    patientName = cleanLine(mName[1].replace(/\s+(?:tuổi|năm\s*sinh|giới\s*tính)\s*:.*$/i, ''));
  }
  let patientId = '';
  const mPid = normalized.match(/(?:pid|mã\s*bn)\s*:\s*([A-Za-z0-9_-]{4,20})/i);
  if (mPid) patientId = cleanLine(mPid[1]);

  // 1. Bệnh phẩm
  let specimen = '';
  const mSpec = normalized.match(/(?:loại\s*)?(?:mẫu\s*)?bệnh\s*phẩm\s*:\s*([^\n]{2,70})/i);
  if (mSpec) {
    specimen = cleanLine(
      mSpec[1]
        .replace(/\s+(?:ngày|giờ|thời\s*gian|người\s*lấy|tình\s*trạng|sid|mã\s*mẫu)\b.*$/i, '')
        .replace(/[.,;:\-]+$/, '')
    );
  }

  // 2. Vi khuẩn phân lập / kết quả nuôi cấy
  let organism = '';
  const mOrg = normalized.match(/(?:vi\s*khuẩn(?:\s*phân\s*lập|\s*định\s*danh)?|tên\s*vi\s*khuẩn|tác\s*nhân(?:\s*gây\s*bệnh)?|kết\s*quả\s*(?:nuôi\s*cấy|định\s*danh|cấy))\s*:\s*([^\n]{2,110})/i);
  if (mOrg) {
    organism = cleanLine(
      mOrg[1]
        .replace(/\s+(?:ngày|giờ|thời\s*gian|bác\s*sĩ|người\s*thực\s*hiện)\b.*$/i, '')
        .replace(/[.,;]+$/, '')
    );
  }
  if (!organism) {
    const mNeg = normalized.match(/(không\s*(?:mọc|phân\s*lập\s*được|tìm\s*thấy)\s*vi\s*khuẩn[^\n.;]{0,40}|nuôi\s*cấy\s*âm\s*tính)/i);
    if (mNeg) organism = cleanLine(mNeg[1]);
  }

  // 3. Bảng Kháng sinh đồ (nhạy S / trung gian I / kháng R)
  const sensitive = [];
  const intermediate = [];
  const resistant = [];
  const seenAb = new Set();

  function pushAb(rawName, rawSir) {
    const ab = cleanLine(rawName)
      .replace(/^\d+[.)]\s*/, '')
      .replace(/\s*\([^)]*(?:µg|ug|mcg|mg|ui|iu|đv)[^)]*\)/gi, '')
      .replace(/[\s\-–:]+$/, '')
      .trim();
    if (!ab || ab.length < 2 || ab.length > 42) return;
    if (/^(?:stt|tt|tên\s*kháng\s*sinh|kháng\s*sinh|mức\s*độ|kết\s*quả|nhạy\s*cảm|ghi\s*chú|mic|đường\s*kính)/i.test(ab)) return;

    const sirLow = cleanLine(rawSir).toLowerCase();
    let bucket = '';
    if (/^(?:s|nhạy(?:\s*cảm)?)$/.test(sirLow)) bucket = 'S';
    else if (/^(?:r|kháng)$/.test(sirLow)) bucket = 'R';
    else if (/^(?:i|trung\s*gian)$/.test(sirLow)) bucket = 'I';
    if (!bucket) return;

    const key = ab.toLowerCase();
    if (seenAb.has(key)) return;
    seenAb.add(key);

    if (bucket === 'S') sensitive.push(ab);
    else if (bucket === 'R') resistant.push(ab);
    else intermediate.push(ab);
  }

  const stopAbRe = /^(?:kết\s*quả\s*chỉ\s*có\s*giá\s*trị|ghi\s*chú\s*:|chú\s*thích\s*:|s\s*[:=]\s*nhạy|ngày\s*(?:\d{1,2}|\.{2,}|_+)?\s*tháng|trưởng\s*khoa|khoa\s*vi\s*sinh|người\s*(?:thực\s*hiện|ký)|signature\s*valid|ký\s*bởi|đã\s*ký)/i;

  // Cách 1: Tách theo tọa độ cột PDF nếu tìm thấy dòng tiêu đề "Kháng sinh"
  let abHeaderIdx = -1;
  let abSplitX = 0;
  let sirMinX = 0;
  let sirMaxX = 9999;

  for (let i = 0; i < pdfLines.length; i++) {
    const txt = cleanLine(joinPdfItems(pdfLines[i].items));
    if (/(?:tên\s*)?kháng\s*sinh/i.test(txt) && /(?:kết\s*quả|nhạy\s*cảm|mức\s*độ|s\s*\/?\s*i\s*\/?\s*r|diễn\s*giải)/i.test(txt)) {
      const sorted = [...(pdfLines[i].items || [])].sort((a, b) => a.x - b.x);
      const abItem = sorted.find((it) => /kháng\s*sinh/i.test(cleanLine(it.str)));
      const sirItem = sorted.find((it) => /(?:kết\s*quả|nhạy|mức\s*độ|s\s*\/?\s*i|diễn\s*giải)/i.test(cleanLine(it.str)));
      if (abItem && sirItem && sirItem.x > abItem.x) {
        abHeaderIdx = i;
        abSplitX = (abItem.x + abItem.w + sirItem.x) / 2;
        sirMinX = sirItem.x - 22;
        sirMaxX = sirItem.x + Math.max(sirItem.w, 60) + 45;
        break;
      }
    }
  }

  if (abHeaderIdx !== -1) {
    for (let i = abHeaderIdx + 1; i < pdfLines.length; i++) {
      const line = pdfLines[i];
      const fullLine = cleanLine(joinPdfItems(line.items));
      if (!fullLine) continue;
      if (stopAbRe.test(fullLine)) break;
      if (/(?:tên\s*)?kháng\s*sinh/i.test(fullLine)) continue;

      const leftItems = [];
      const sirItems = [];
      for (const it of line.items || []) {
        const s = cleanLine(it.str);
        if (!s) continue;
        const cx = it.x + (it.w || 0) / 2;
        if (cx < abSplitX) {
          if (cx > 52 || !/^\d+[.)]?$/.test(s)) leftItems.push(it);
        } else if (cx >= sirMinX && cx <= sirMaxX) {
          sirItems.push(it);
        }
      }
      const abName = cleanLine(joinPdfItems(leftItems));
      const sirRaw = cleanLine(joinPdfItems(sirItems));
      const sirMatch = sirRaw.match(/\b(S|I|R|Nhạy(?:\s*cảm)?|Trung\s*gian|Kháng)\b/i);
      if (abName && sirMatch) pushAb(abName, sirMatch[1]);
    }
  }

  // Cách 2 (dự phòng): Tách theo mẫu dòng văn bản
  if (!sensitive.length && !resistant.length && !intermediate.length) {
    for (const rl of normalized.split('\n')) {
      const line = cleanLine(rl);
      if (!line) continue;
      if (stopAbRe.test(line)) break;
      const mRow = line.match(/^(?:\d+[.)]?\s+)?([A-Za-z][A-Za-z0-9\s/+\-().]{2,42}?)\s+(?:(?:[<>≤≥]?\s*\d+(?:[.,]\d+)?\s*(?:mm|µg\/ml|ug\/ml|mg\/l)?)\s+)?(S|I|R|Nhạy(?:\s*cảm)?|Trung\s*gian|Kháng)\s*$/i);
      if (mRow) pushAb(mRow[1], mRow[2]);
    }
  }

  const parts = [];
  if (organism) parts.push(organism);
  if (sensitive.length) parts.push(`Nhạy (S): ${sensitive.join(', ')}`);
  if (intermediate.length && intermediate.length <= 6) parts.push(`TG (I): ${intermediate.join(', ')}`);
  if (resistant.length) parts.push(`Kháng (R): ${resistant.join(', ')}`);

  if (!parts.length) return null;

  let examName = specimen ? `Cấy ${specimen}` : '';
  if (!examName) {
    if (/kháng\s*sinh\s*đồ/i.test(normalized)) examName = 'Kháng sinh đồ';
    else if (/nuôi\s*cấy/i.test(normalized)) examName = 'Nuôi cấy VK';
    else examName = 'Vi sinh';
  }

  return {
    type: 'cls_conclusion',
    score: 10,
    rowCount: 1,
    text: ['1', examName.slice(0, 75), parts.join('; '), 'TDCN', ''].join('\t'),
    meta: {
      patientName,
      patientId,
      serviceName: examName.slice(0, 75),
      resultTime: ''
    }
  };
}

function parseImagingPdfText(fullText, headerTitle = '') {
  const cleanLine = (s) =>
    String(s || '')
      .normalize('NFC')
      .replace(/[\u200B-\u200D\uFEFF\u00AD]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  const normalized = String(fullText || '')
    .normalize('NFC')
    .replace(/[\u200B-\u200D\uFEFF\u00AD]/g, '')
    .replace(/\r/g, '');

  const stopRe = /^(?:\d+\s*\.\s*)?(?:lời\s*dặn|đề\s*nghị(?:\s*:|\s+của\s*bác\s*sĩ|\s+lâm\s*sàng|\s+tái\s*khám|$)|hẹn\s*khám|ghi\s*chú\s*:?|chú\s*ý\s*:?|hình\s*ảnh\s*(?:minh\s*họa|đính\s*kèm)\b|hình\s*ảnh\s*:?\s*$|ảnh\s*đính\s*kèm|kỹ\s*thuật\s*thực\s*hiện|máy\s*thực\s*hiện|số\s*lưu\s*trữ|ngày\s*(?:\d{1,2}|\.{2,}|_+)?\s*tháng\s*(?:\d{1,2}|\.{2,}|_+)?\s*năm|(?:bác\s*sĩ|bs\.?)\s*(?:chuyên\s*khoa|đọc|thực\s*hiện|điều\s*trị)|signature\s*valid|ký\s*bởi|đã\s*ký|người\s*thực\s*hiện|kỹ\s*thuật\s*viên)/i;
  const vnDateRe = /(?:^|[\s,])ngày\s*(?:\d{1,2}|\.{2,}|_+)?\s*tháng\s*(?:\d{1,2}|\.{2,}|_+)?\s*năm(?:\s*(?:\d{2,4}|\.{2,}|_+))?/i;

  function cleanExamName(raw) {
    const s = cleanLine(raw)
      .replace(/^\s*(?:\([^)]+\)|\[[^\]]+\])\s*/, '')
      .replace(/\s*\[[^\]]*\]/g, '')
      .replace(/\s*\([^)]*\)/g, '')
      .replace(/[\s,.;:\-–]+$/, '')
      .trim();
    return s.slice(0, 75);
  }

  function extractLinesAfter(sliceText) {
    const out = [];
    for (const rawLine of sliceText.split('\n')) {
      let line = cleanLine(rawLine);
      if (!line) continue;
      if (stopRe.test(line)) break;
      const md = line.match(vnDateRe);
      if (md) {
        const before = line.slice(0, md.index).trim();
        if (before && before.length > 20) line = before;
        else break;
      }
      line = line.replace(/^[\s\-–—•+*▪▫►●○]+/, '').trim();
      if (line && !/^[-–—._]+$/.test(line)) out.push(line);
      if (md) break;
    }
    return out.join('; ').replace(/\s+/g, ' ').trim();
  }

  let examName = '';
  const mReqInline = normalized.match(/yêu\s*cầu\s*(?:kiểm\s*tra|chiếu\s*\/?\s*chụp|siêu\s*âm|nội\s*soi|thăm\s*dò|dịch\s*vụ|xét\s*nghiệm)\s*:\s*([^\n]+(?:\n(?!(?:người\s*bệnh|chẩn\s*đoán|kết\s*quả|ngày|bác\s*sĩ|\d{1,2}:\d{2}))[^\n]+)?)/i);
  if (mReqInline) {
    examName = cleanExamName(mReqInline[1]);
  }
  if (!examName) {
    const mReqBlock = normalized.match(/yêu\s*cầu\s*(?:chiếu\s*\/?\s*chụp|kiểm\s*tra|siêu\s*âm|nội\s*soi|thăm\s*dò)\s*\n\s*([^\n]+)/i);
    if (mReqBlock && !stopRe.test(mReqBlock[1])) {
      examName = cleanExamName(mReqBlock[1]);
    }
  }
  if (!examName) {
    const mTitle = normalized.match(/phiếu\s+((?:chụp|siêu\s*âm|nội\s*soi|điện\s*(?:tim|tâm\s*đồ|não)|thăm\s*dò|giải\s*phẫu\s*bệnh|tế\s*bào\s*học)[^\n]{2,55})/i);
    if (mTitle) examName = cleanExamName(mTitle[1]);
  }
  if (!examName && headerTitle) {
    examName = cleanExamName(headerTitle.replace(/\s*:?\s*\d{1,2}:\d{2}\s+\d{1,2}\/\d{1,2}\/\d{2,4}.*$/, '').replace(/^phiếu\s+/i, ''));
  }

  let conclusion = '';

  // Ưu tiên 1: Lấy đúng nội dung sau mục "Kết luận"
  const klLineRe = /(?:^|\n)\s*(?:[-–—•+*▪▫►●○]\s*)?(?:(?:[IVX]+|\d+|[A-Za-z])\s*[.):\-–]\s*)?(?:kết\s*luận(?:\s+(?:cđha|tdcn|siêu\s*âm|x-?quang|điện\s*tim|nội\s*soi|giải\s*phẫu\s*bệnh|tế\s*bào\s*học|chung))?|chẩn\s*đoán\s*(?:giải\s*phẫu\s*bệnh|mô\s*bệnh\s*học|tế\s*bào\s*học))\s*(?::\s*|(?=\n|$))/gi;
  const klMatches = Array.from(normalized.matchAll(klLineRe));
  for (let i = klMatches.length - 1; i >= 0; i--) {
    const m = klMatches[i];
    const picked = extractLinesAfter(normalized.slice(m.index + m[0].length));
    if (picked) {
      conclusion = picked;
      break;
    }
  }

  // Dự phòng nếu "Kết luận:" nằm cùng dòng với nội dung khác trong PDF
  if (!conclusion) {
    const inlineMatches = Array.from(normalized.matchAll(/kết\s*luận\s*:\s*/gi));
    for (let i = inlineMatches.length - 1; i >= 0; i--) {
      const m = inlineMatches[i];
      const picked = extractLinesAfter(normalized.slice(m.index + m[0].length));
      if (picked) {
        conclusion = picked;
        break;
      }
    }
  }

  // Ưu tiên 2: Chỉ dùng cho phiếu không có nhãn "Kết luận" (VD: Phiếu chụp X-quang)
  if (!conclusion) {
    const mKq = normalized.match(/(?:^|\n)\s*kết\s*quả(?:\s+(?:chiếu\s*\/?\s*chụp|chụp|siêu\s*âm|nội\s*soi|điện\s*(?:tim|tâm\s*đồ|não)|thăm\s*dò|cđha|tdcn))?\s*:?\s*(?:\n|$)/i);
    if (mKq) {
      const afterKq = normalized.slice(mKq.index + mKq[0].length);
      const rawLines = [];
      for (const rl of afterKq.split('\n')) {
        const line = cleanLine(rl);
        if (!line) continue;
        if (stopRe.test(line) || vnDateRe.test(line)) break;
        if (/^(?:1\s*\.\s*)?mô\s*tả\s*:?$/i.test(line)) continue;
        rawLines.push(line);
      }

      let lastBulletIdx = -1;
      for (let i = 0; i < rawLines.length; i++) {
        if (/^[-–—•+*]\s+/.test(rawLines[i])) lastBulletIdx = i;
      }

      const trailingPlain = lastBulletIdx !== -1
        ? rawLines.slice(lastBulletIdx + 1).filter((l) => !/^[-–—•+*]\s+/.test(l))
        : [];

      const picked = trailingPlain.length
        ? trailingPlain
        : rawLines.map((l) => l.replace(/^[-–—•+*]\s+/, '').trim()).filter(Boolean);

      conclusion = picked.join('; ').replace(/\s+/g, ' ').trim();
    }
  }

  // Chốt chặn cuối: nếu vẫn còn "Kết luận:" bên trong -> cắt gọn chỉ giữ phần sau nó
  const innerKl = conclusion.match(/(?:^|.*[\s;.-])kết\s*luận\s*:\s*(.+)$/i);
  if (innerKl && innerKl[1].trim()) {
    conclusion = innerKl[1].trim();
  }

  conclusion = conclusion
    .replace(/\s*;\s*;\s*/g, '; ')
    .replace(/\s*\.\s*\.\s*/g, '. ')
    .replace(/^[;.,:\-\s]+/, '')
    .replace(/[;\s]+$/, '')
    .trim();

  if (!conclusion) {
    const looksLikeImagingForm = /(?:kết\s*luận\s*:|kết\s*quả\s*(?:chiếu\s*\/?\s*chụp|chụp|siêu\s*âm|nội\s*soi|điện)|phiếu\s*(?:chụp|siêu\s*âm|nội\s*soi|điện|kết\s*quả|giải\s*phẫu\s*bệnh))/i.test(normalized);
    return looksLikeImagingForm ? { emptySection: true } : null;
  }

  const probe = `${examName} ${conclusion}`.toLowerCase();
  const category = /điện\s*tim|đtđ|\becg\b|nội\s*soi|điện\s*não|\beeg\b|điện\s*cơ|hô\s*hấp\s*ký|chức\s*năng\s*hô\s*hấp|thăm\s*dò|tdcn|holter|loãng\s*xương|mật\s*độ\s*xương|giải\s*phẫu\s*bệnh|tế\s*bào\s*học/.test(probe)
    ? 'TDCN'
    : 'CĐHA';

  if (!examName) examName = category;

  let patientName = '';
  const mName = normalized.match(/họ\s*(?:và\s*)?tên(?:\s*người\s*bệnh)?\s*:\s*([^\n]+)/i);
  if (mName) {
    patientName = cleanLine(mName[1].replace(/\s+(?:tuổi|năm\s*sinh|giới\s*tính)\s*:.*$/i, ''));
  }
  let patientId = '';
  const mPid = normalized.match(/(?:mã\s*bn|pid)\s*:\s*([A-Za-z0-9_-]{4,20})/i);
  if (mPid) patientId = cleanLine(mPid[1]);

  return {
    type: 'cls_conclusion',
    score: 10,
    rowCount: 1,
    text: ['1', examName, conclusion, category, ''].join('\t'),
    meta: {
      patientName,
      patientId,
      serviceName: examName,
      resultTime: ''
    }
  };
}

async function resolvePdfReportToSheets(hit) {
  if (!hit) return { sheets: [], empty: false, error: '' };

  const cacheKey = hit.pdfSig || '';
  if (!hit.bypassCache && cacheKey && pdfParseCache.has(cacheKey)) {
    return pdfParseCache.get(cacheKey);
  }

  let rawText = hit.inlineText || '';
  let pdfLines = null;
  let pdfBase64 = hit.pdfBase64 || '';
  let lastError = '';

  if (!rawText && !pdfBase64 && hit.pdfUrl && /^https?:\/\//i.test(hit.pdfUrl)) {
    try {
      const resp = await withTimeout(
        fetch(hit.pdfUrl, { credentials: 'include', cache: 'force-cache' }),
        5000,
        'Tải PDF từ máy chủ HIS quá thời gian.'
      );
      if (!resp.ok) {
        lastError = `Không tải được PDF (HTTP ${resp.status}).`;
      } else {
        const buf = await resp.arrayBuffer();
        const bytes = new Uint8Array(buf);
        const isPdf = bytes.length >= 4 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46;
        if (isPdf) {
          let bin = '';
          const chunkSize = 0x8000;
          for (let i = 0; i < bytes.length; i += chunkSize) {
            bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
          }
          pdfBase64 = btoa(bin);
        } else {
          rawText = new TextDecoder('utf-8').decode(bytes).replace(/<[^>]+>/g, '\n');
        }
      }
    } catch (err) {
      lastError = 'Lỗi tải PDF: ' + (err?.message || err);
    }
  }

  if (!rawText && pdfBase64) {
    try {
      await ensureOffscreenDocument();
      const res = await withTimeout(
        chrome.runtime.sendMessage({
          target: 'offscreen',
          type: 'EXTRACT_PDF_TEXT',
          base64: pdfBase64
        }),
        10000,
        'Đọc chữ trong PDF quá thời gian.'
      );
      if (res?.ok && res.text) {
        rawText = res.text;
        pdfLines = Array.isArray(res.lines) ? res.lines : null;
      } else if (res?.error) {
        lastError = 'Lỗi đọc PDF: ' + res.error;
      }
    } catch (err) {
      lastError = 'Lỗi Offscreen PDF: ' + (err?.message || err);
    }
  }

  if (!rawText) {
    return { sheets: [], empty: false, error: lastError || 'Không trích xuất được dữ liệu từ khung PDF.' };
  }

  const baseMeta = hit.meta || {};
  let kind = hit.kind || '';
  if (/kết\s*quả\s*khám\s*chuyên\s*khoa/i.test(rawText)) {
    kind = 'ck';
  } else if (isMicrobiologyPdfText(rawText, hit.headerTitle)) {
    kind = 'micro';
  } else if (
    /phiếu\s*kết\s*quả\s*xét\s*nghiệm/i.test(rawText) ||
    (/(?:tên\s*xét\s*nghiệm|chỉ\s*số)/i.test(rawText) && /khoảng\s*tham\s*chiếu|trị\s*số\s*bình\s*thường/i.test(rawText))
  ) {
    kind = 'lab';
  } else if (!kind) {
    kind = 'img';
  }

  let sheets = [];
  let isEmpty = false;

  if (kind === 'ck') {
    const parsed = parseSpecialtyConsultText(rawText, hit.headerTitle);
    if (!parsed || parsed.emptySection) {
      return {
        sheets: [],
        empty: Boolean(parsed?.emptySection),
        error: parsed?.emptySection
          ? 'Mục "Kết quả khám chuyên khoa" trong phiếu này đang trống.'
          : 'Không khớp mục "Kết quả khám chuyên khoa".'
      };
    }
    const cleanBody = parsed.resultBody.replace(/([.;:])\s*\*\s+/g, '$1 ');
    sheets = [{
      type: 'cls_conclusion',
      score: 10,
      rowCount: 1,
      text: ['1', parsed.examName, cleanBody, 'CK', ''].join('\t'),
      meta: {
        ...baseMeta,
        patientName: baseMeta.patientName || parsed.patientName || '',
        serviceName: parsed.examName,
        resultTime: ''
      }
    }];
  } else if (kind === 'micro') {
    const microSheet = parseMicrobiologyPdf(pdfLines, rawText, hit.headerTitle);
    if (microSheet) {
      sheets = [{
        ...microSheet,
        meta: {
          ...baseMeta,
          patientName: baseMeta.patientName || microSheet.meta?.patientName || '',
          patientId: baseMeta.patientId || microSheet.meta?.patientId || '',
          serviceName: microSheet.meta?.serviceName || '',
          resultTime: ''
        }
      }];
    } else {
      // Dự phòng nếu là bảng xét nghiệm vi sinh dạng chuẩn (test nhanh, huyết thanh)
      const fallbackLab = parseLabPdfLines(pdfLines, rawText, hit.headerTitle);
      if (fallbackLab.length) {
        sheets = fallbackLab.map((s) => ({
          ...s,
          meta: {
            ...baseMeta,
            patientName: baseMeta.patientName || s.meta?.patientName || '',
            patientId: baseMeta.patientId || s.meta?.patientId || '',
            serviceName: s.meta?.serviceName || '',
            resultTime: s.meta?.resultTime || baseMeta.resultTime || ''
          }
        }));
      } else {
        isEmpty = true;
      }
    }
  } else if (kind === 'lab') {
    const labSheets = parseLabPdfLines(pdfLines, rawText, hit.headerTitle);
    if (!labSheets.length && /(?:phiếu\s*kết\s*quả\s*xét\s*nghiệm|tên\s*xét\s*nghiệm)/i.test(rawText)) {
      isEmpty = true;
    }
    sheets = labSheets.map((s) => ({
      ...s,
      meta: {
        ...baseMeta,
        patientName: baseMeta.patientName || s.meta?.patientName || '',
        patientId: baseMeta.patientId || s.meta?.patientId || '',
        serviceName: s.meta?.serviceName || '',
        resultTime: s.meta?.resultTime || baseMeta.resultTime || ''
      }
    }));
  } else {
    const imgSheet = parseImagingPdfText(rawText, hit.headerTitle);
    if (imgSheet?.emptySection) {
      isEmpty = true;
    } else if (imgSheet) {
      sheets = [{
        ...imgSheet,
        meta: {
          ...baseMeta,
          patientName: baseMeta.patientName || imgSheet.meta?.patientName || '',
          patientId: baseMeta.patientId || imgSheet.meta?.patientId || '',
          serviceName: imgSheet.meta?.serviceName || '',
          resultTime: ''
        }
      }];
    }
  }

  const out = {
    sheets,
    empty: !sheets.length && isEmpty,
    error: sheets.length ? '' : (isEmpty ? 'Phiếu chưa có kết quả.' : 'Không trích xuất được nội dung CLS từ PDF.')
  };
  if (cacheKey && sheets.length) {
    if (pdfParseCache.size > 40) pdfParseCache.clear();
    pdfParseCache.set(cacheKey, out);
  }
  return out;
}

async function resolveSpecialtyPdfHit(hit) {
  if (!hit || hit.type !== 'cls_pdf_specialty') return hit;
  const res = await resolvePdfReportToSheets(hit);
  if (res.sheets && res.sheets.length) return res.sheets[0];
  return { error: res.error || 'Không trích xuất được dữ liệu từ khung PDF.' };
}

function buildContextKeyFromTab(tab) {
  if (!tab) return '';
  const urlStr = String(tab.url || '');
  try {
    const u = new URL(urlStr);
    const params = [];

    for (const [k, v] of u.searchParams.entries()) {
      if (v) params.push([k.toLowerCase(), v.trim()]);
    }
    const rawHash = (u.hash || '').replace(/^#/, '');
    if (rawHash) {
      const hashQuery = rawHash.includes('?') ? rawHash.split('?').slice(1).join('&') : rawHash;
      for (const part of hashQuery.split('&')) {
        const eq = part.indexOf('=');
        if (eq > 0) {
          const k = decodeURIComponent(part.slice(0, eq)).toLowerCase().trim();
          const v = decodeURIComponent(part.slice(eq + 1)).trim();
          if (k && v) params.push([k, v]);
        }
      }
    }

    const ignoredKeyRe = /^(scope|lang|bpid|tab|tabid|page|menu|menuid|module|moduleid|appid|mode)$|(khoa|phong|donvi|coso|user|bacsi|nhanvien)/;
    const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

    const pParam = params.find(([k]) => !ignoredKeyRe.test(k) && /(mabenhnhan|mabn|benhnhanid|patientid|bnid|hosoid|hsbaid|hsid)/.test(k));
    if (pParam) return `url:${pParam[0]}=${pParam[1]}`;

    const encParam = params.find(([k]) => !ignoredKeyRe.test(k) && /(raod|ylenh|ngoaitru|noitru|kham|kcb|dtr|chidinh)/.test(k));
    if (encParam) return `url:${encParam[0]}=${encParam[1]}`;

    const guidParam = params.find(([k, v]) => !ignoredKeyRe.test(k) && uuidRe.test(v));
    if (guidParam) return `url:${guidParam[0]}=${guidParam[1]}`;
  } catch {}

  return tab.id ? `tab:${tab.id}` : '';
}

function attachContextKey(tab, meta) {
  const m = { ...(meta || {}) };
  if (m.patientId) {
    m.contextKey = 'pid:' + m.patientId;
  } else if (!m.contextKey) {
    m.contextKey = buildContextKeyFromTab(tab);
  }
  return m;
}

function mergeMeta(primary, fallback) {
  const a = primary || {};
  const b = fallback || {};
  return {
    patientName: a.patientName || b.patientName || '',
    patientId: a.patientId || b.patientId || '',
    serviceName: a.serviceName || b.serviceName || '',
    resultTime: a.resultTime || b.resultTime || '',
    contextKey: a.contextKey || b.contextKey || ''
  };
}

async function scanSpecificTab(tab, mode = 'manual') {
  if (!tab || !tab.id) {
    if (mode === 'auto') return { ok: true, empty: true };
    return { ok: false, error: 'Không tìm thấy tab trang bệnh án (HIS) đang mở.' };
  }

  let mainHit = null;
  let mainMeta = null;
  try {
    const mainRes = await withTimeout(
      chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: extractDataFromHIS
      }),
      mode === 'auto' ? 6000 : 8000,
      'Quét khung chính quá thời gian.'
    );
    mainMeta = mainRes?.[0]?.result?.meta || null;
    mainHit = pickBestResult(mainRes, mode);
  } catch (err) {
    if (mode === 'auto') return { ok: true, empty: true };
    return { ok: false, error: `Không đọc được tab "${tab.title || tab.url}": ${err.message}` };
  }

  const isStrongHit = (hit) =>
    hit && (hit.type === 'selection' || hit.type === 'cls_table' || hit.type === 'cls_conclusion' || hit.type === 'cls_pdf_specialty');

  if (isStrongHit(mainHit)) {
    const resolved = mainHit.type === 'cls_pdf_specialty'
      ? await resolveSpecialtyPdfHit(mainHit)
      : mainHit;
    if (resolved && resolved.text && resolved.text.trim()) {
      return {
        ok: true,
        tabId: tab.id,
        text: resolved.text,
        type: resolved.type,
        meta: attachContextKey(tab, mergeMeta(resolved.meta, mainMeta))
      };
    }
    if (mainHit.type === 'cls_pdf_specialty') {
      if (mode === 'auto') return { ok: true, empty: true };
      return { ok: false, tabId: tab.id, error: resolved?.error || 'Phiếu khám chuyên khoa chưa có mục Kết quả khám chuyên khoa.' };
    }
  }

  let frameHit = null;
  try {
    const frameRes = await withTimeout(
      chrome.scripting.executeScript({
        target: { tabId: tab.id, allFrames: true },
        func: extractDataFromHIS
      }),
      mode === 'auto' ? 6000 : 8000,
      'iframe phản hồi chậm.'
    );
    frameHit = pickBestResult(frameRes, mode);
  } catch {}

  let best = isStrongHit(frameHit) ? frameHit : (mainHit || frameHit);
  if (best && best.type === 'cls_pdf_specialty') {
    best = await resolveSpecialtyPdfHit(best);
  }

  if (best && best.text && best.text.trim()) {
    return {
      ok: true,
      tabId: tab.id,
      text: best.text,
      type: best.type,
      meta: attachContextKey(tab, mergeMeta(best.meta, mainMeta))
    };
  }

  if (mode === 'auto') return { ok: true, empty: true };
  return { ok: false, tabId: tab.id, error: best?.error || `Không thấy bảng XN, kết luận CĐHA/TDCN hoặc Kết quả khám chuyên khoa ở tab: ${tab.title || tab.url}` };
}

async function handleScanHIS(senderTabId, mode = 'manual') {
  const tab = await findTargetTabForScan(senderTabId);
  return scanSpecificTab(tab, mode);
}

function copyTextInPage(text) {
  const prevActive = document.activeElement;
  const ta = document.createElement('textarea');
  ta.id = 'cls-ext-copy-tmp';
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0;pointer-events:none;';
  document.body.appendChild(ta);
  ta.focus({ preventScroll: true });
  ta.select();
  ta.setSelectionRange(0, text.length);
  let ok = false;
  try { ok = document.execCommand('copy'); } catch {}
  ta.remove();
  try {
    if (prevActive && prevActive !== document.body && prevActive.focus) {
      prevActive.focus({ preventScroll: true });
    }
  } catch {}
  return ok;
}

function insertTextInPage(text) {
  function getDeepActiveElement(root) {
    let active = root.activeElement;
    while (active && active.shadowRoot && active.shadowRoot.activeElement) {
      active = active.shadowRoot.activeElement;
    }
    return active;
  }

  const target = getDeepActiveElement(document);
  if (!target || target === document.body || target === document.documentElement) {
    return { ok: false };
  }

  const tag = (target.tagName || '').toUpperCase();
  const isTextInput =
    tag === 'TEXTAREA' ||
    (tag === 'INPUT' && ['text', 'search', 'url', 'tel', 'email', ''].includes((target.type || 'text').toLowerCase()));
  const isEditable = Boolean(target.isContentEditable);

  if ((!isTextInput && !isEditable) || target.disabled || target.readOnly) {
    return { ok: false };
  }

  target.focus({ preventScroll: true });

  let inserted = false;
  try {
    inserted = document.execCommand('insertText', false, text);
  } catch {}

  if (!inserted && isTextInput) {
    const start = typeof target.selectionStart === 'number' ? target.selectionStart : target.value.length;
    const end = typeof target.selectionEnd === 'number' ? target.selectionEnd : target.value.length;
    const nextVal = target.value.slice(0, start) + text + target.value.slice(end);
    const proto = tag === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    if (setter) setter.call(target, nextVal);
    else target.value = nextVal;

    try {
      target.setSelectionRange(start + text.length, start + text.length);
    } catch {}
    target.dispatchEvent(new Event('input', { bubbles: true }));
    target.dispatchEvent(new Event('change', { bubbles: true }));
    inserted = true;
  } else if (!inserted && isEditable) {
    const sel = window.getSelection();
    if (sel && sel.rangeCount) {
      const range = sel.getRangeAt(0);
      range.deleteContents();
      const node = document.createTextNode(text);
      range.insertNode(node);
      range.setStartAfter(node);
      range.collapse(true);
      sel.removeAllRanges();
      sel.addRange(range);
      target.dispatchEvent(new Event('input', { bubbles: true }));
      inserted = true;
    }
  }

  return { ok: Boolean(inserted) };
}

function showPageToast(message, isError = false, isDark = false) {
  const id = 'cls-ext-page-toast';
  const old = document.getElementById(id);
  if (old) old.remove();

  const el = document.createElement('div');
  el.id = id;
  el.textContent = message;
  const bg = isError ? '#dc2626' : (isDark ? '#0f766e' : '#0d9488');
  const border = isDark ? 'rgba(255,255,255,0.14)' : 'rgba(15,23,42,0.08)';
  el.style.cssText = [
    'position:fixed',
    'bottom:64px',
    'right:24px',
    'z-index:2147483647',
    'padding:9px 15px',
    'border-radius:10px',
    'font:600 12.5px/1.4 system-ui,-apple-system,Segoe UI,sans-serif',
    'color:#ffffff',
    `background:${bg}`,
    `border:1px solid ${border}`,
    'box-shadow:0 8px 24px rgba(0,0,0,0.22)',
    'transition:opacity 220ms ease',
    'pointer-events:none'
  ].join(';');
  document.body.appendChild(el);

  setTimeout(() => { el.style.opacity = '0'; }, 2200);
  setTimeout(() => { el.remove(); }, 2500);
}

async function notifyTab(tabId, message, isError = false) {
  if (!tabId) return;
  try {
    const stored = await chrome.storage.local.get(SHARED_SETTINGS_KEY);
    const isDark = stored?.[SHARED_SETTINGS_KEY]?.darkMode !== false;
    await chrome.scripting.executeScript({
      target: { tabId },
      func: showPageToast,
      args: [message, isError, isDark]
    });
  } catch {}
}

let creatingOffscreen = null;

async function ensureOffscreenDocument() {
  const offscreenUrl = chrome.runtime.getURL('offscreen.html');
  if (chrome.runtime.getContexts) {
    const contexts = await chrome.runtime.getContexts({
      contextTypes: ['OFFSCREEN_DOCUMENT'],
      documentUrls: [offscreenUrl]
    });
    if (contexts.length > 0) return;
  }

  if (creatingOffscreen) {
    await creatingOffscreen;
    return;
  }

  creatingOffscreen = chrome.offscreen.createDocument({
    url: 'offscreen.html',
    reasons: ['CLIPBOARD'],
    justification: 'Ghi chuỗi tóm tắt CLS vào clipboard khi tự động quét và gộp ngầm'
  });

  try {
    await creatingOffscreen;
  } catch (err) {
    if (!String(err?.message || err).includes('Only a single offscreen')) throw err;
  } finally {
    creatingOffscreen = null;
  }
}

async function copyTextReliable(text, fallbackTabId = null) {
  if (!text) return false;
  try {
    await ensureOffscreenDocument();
    const res = await chrome.runtime.sendMessage({
      target: 'offscreen',
      type: 'COPY_TO_CLIPBOARD',
      text
    });
    if (res && res.ok) return true;
  } catch {}

  if (fallbackTabId) {
    try {
      const res = await chrome.scripting.executeScript({
        target: { tabId: fallbackTabId },
        func: copyTextInPage,
        args: [text]
      });
      return Boolean(res?.[0]?.result);
    } catch {}
  }
  return false;
}

async function handleCopyInActiveTab(senderTabId, text) {
  const tab = await findTargetTabForScan(senderTabId);
  const ok = await copyTextReliable(text, tab?.id || null);
  return { ok };
}

async function handleInsertToHIS(senderTabId, text, explicitTab = null) {
  const tab = explicitTab || await findTargetTabForScan(senderTabId);
  if (!tab || !tab.id) {
    return { ok: false, error: 'Không tìm thấy tab HIS đang mở.' };
  }

  try {
    const mainRes = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: insertTextInPage,
      args: [text]
    });
    if (mainRes?.[0]?.result?.ok) return { ok: true };

    const frameRes = await chrome.scripting.executeScript({
      target: { tabId: tab.id, allFrames: true },
      func: insertTextInPage,
      args: [text]
    });
    if ((frameRes || []).some((r) => r?.result?.ok)) return { ok: true };

    return { ok: false, error: 'Hãy click đặt con trỏ vào ô văn bản trên HIS trước khi bấm Chèn.' };
  } catch (err) {
    return { ok: false, error: 'Không thể chèn vào trang này: ' + (err?.message || err) };
  }
}

/* ---------- Xử lý tóm tắt & gộp ngầm trong Background ---------- */
async function getAbbrMapForBackground() {
  const stored = await chrome.storage.local.get(ABBR_CACHE_KEY);
  if (stored?.[ABBR_CACHE_KEY] && Object.keys(stored[ABBR_CACHE_KEY]).length) {
    return stored[ABBR_CACHE_KEY];
  }
  try {
    const res = await withTimeout(fetch(ABBR_ENDPOINT, { cache: 'no-store' }), 2000, 'timeout');
    if (res.ok) {
      const data = await res.json();
      const map = {};
      Object.values(data || {}).forEach((item) => {
        if (item && item.raw != null && item.short != null) map[item.raw] = item.short;
      });
      if (Object.keys(map).length) {
        await chrome.storage.local.set({ [ABBR_CACHE_KEY]: map });
        return map;
      }
    }
  } catch {}
  return { ...DEFAULT_ABBR };
}

function parseClsTimeMeta(timeStr) {
  const s = String(timeStr || '').trim();
  if (!s) return { dateKey: 0, timeScore: 0 };
  let dd = 0, mm = 0, yyyy = 0;
  let m = s.match(/\b(\d{1,2})[/-](\d{1,2})[/-](\d{4})\b/);
  if (m) {
    dd = parseInt(m[1], 10);
    mm = parseInt(m[2], 10);
    yyyy = parseInt(m[3], 10);
  } else {
    m = s.match(/\b(\d{1,2})[/-](\d{1,2})[/-](\d{2})\b/);
    if (!m) return { dateKey: 0, timeScore: 0 };
    dd = parseInt(m[1], 10);
    mm = parseInt(m[2], 10);
    yyyy = 2000 + parseInt(m[3], 10);
  }
  const dateKey = yyyy * 10000 + mm * 100 + dd;
  let hh = 0, mi = 0;
  const mt = s.match(/\b(\d{1,2}):(\d{2})/);
  if (mt) {
    hh = parseInt(mt[1], 10) || 0;
    mi = parseInt(mt[2], 10) || 0;
  }
  return { dateKey, timeScore: dateKey * 10000 + hh * 100 + mi };
}

function isSameDayOrUnspecified(t1, t2) {
  const a = parseClsTimeMeta(t1);
  const b = parseClsTimeMeta(t2);
  if (!a.dateKey || !b.dateKey) return true;
  return a.dateKey === b.dateKey;
}

function normalizeAnalyteKey(name) {
  return String(name || '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function mergeLabRawTextsByAnalyte(existingRaw, incomingRaw, existingTime, incomingTime) {
  const tOld = parseClsTimeMeta(existingTime);
  const tNew = parseClsTimeMeta(incomingTime);
  // Nếu phiếu đang có rõ ràng mới hơn phiếu vừa tới -> giữ giá trị của phiếu đang có cho chỉ số trùng
  const existingIsNewer = tOld.timeScore > 0 && tNew.timeScore > 0 && tOld.timeScore > tNew.timeScore;
  const firstRaw = existingIsNewer ? incomingRaw : existingRaw;
  const secondRaw = existingIsNewer ? existingRaw : incomingRaw;

  const map = new Map();
  function ingest(raw) {
    for (const line of String(raw || '').split('\n')) {
      const cols = line.split('\t');
      if (cols.length < 3) continue;
      const name = String(cols[1] || '').trim();
      const val = String(cols[2] || '').trim();
      if (!name || !val) continue;
      const key = normalizeAnalyteKey(name);
      map.set(key, {
        name,
        value: val,
        ref: String(cols[3] || '—').trim() || '—',
        unit: String(cols[4] || '').trim()
      });
    }
  }

  ingest(firstRaw);
  ingest(secondRaw);

  let stt = 1;
  const mergedLines = [];
  for (const row of map.values()) {
    mergedLines.push([String(stt++), row.name, row.value, row.ref, row.unit].join('\t'));
  }

  const bestTime = existingIsNewer
    ? (existingTime || incomingTime || '')
    : (incomingTime || existingTime || '');

  return { mergedRaw: mergedLines.join('\n'), bestTime };
}

async function upsertMergeInBackground(rawText, meta, settings, abbrMap, forceNotify = false) {
  const rows = CLS.parseInputToRows(rawText);
  if (!rows.length) return { empty: true };

  const stored = await chrome.storage.local.get(MERGE_SESSION_KEY);
  const session = stored?.[MERGE_SESSION_KEY] || { patient: { id: '', name: '' }, sheets: [] };
  let patient = {
    id: session.patient?.id || '',
    name: session.patient?.name || '',
    encKey: session.patient?.encKey || '',
    contextKey: session.patient?.contextKey || (session.patient?.id ? 'pid:' + session.patient.id : '')
  };
  let sheets = Array.isArray(session.sheets) ? [...session.sheets] : [];

  const incomingId = meta?.patientId || '';
  const incomingName = meta?.patientName || '';
  const incomingEncKey = meta?.encKey || '';
  const incomingKey = incomingId ? 'pid:' + incomingId : (meta?.contextKey || '');
  let patientSwitched = false;

  if (incomingId && patient.id && incomingId !== patient.id) {
    patientSwitched = true;
  } else if (!incomingId && incomingEncKey && patient.encKey && incomingEncKey !== patient.encKey) {
    patientSwitched = true;
  } else if (incomingKey && patient.contextKey && incomingKey !== patient.contextKey && !(incomingId && !patient.id)) {
    patientSwitched = true;
  }

  if (patientSwitched) {
    sheets = [];
    patient = { id: '', name: '', encKey: '', contextKey: '' };
  }

  if (!patientSwitched && !forceNotify && sheets.some((s) => s.rawText === rawText)) {
    return { unchanged: true };
  }

  if (incomingId) patient.id = incomingId;
  if (incomingName) patient.name = incomingName;
  if (incomingEncKey) patient.encKey = incomingEncKey;
  if (incomingKey) patient.contextKey = incomingKey;

  const label = CLS.getShortServiceLabel(meta?.serviceName, rows);
  const resultTime = (meta?.resultTime || '').trim();
  const isLabGroup = label !== 'CĐHA' && label !== 'TDCN' && label !== 'CK';

  let existingIdx = -1;
  if (isLabGroup) {
    existingIdx = sheets.findIndex((s) => s.label === label && isSameDayOrUnspecified(s.resultTime, resultTime));
  }
  if (existingIdx === -1) {
    existingIdx = CLS.findMatchingSheetIndex(sheets, { rawText, label, resultTime, rows });
  }

  let finalRawText = rawText;
  let finalResultTime = resultTime;
  const isUpdated = existingIdx !== -1;

  if (isUpdated && isLabGroup) {
    const merged = mergeLabRawTextsByAnalyte(
      sheets[existingIdx].rawText,
      rawText,
      sheets[existingIdx].resultTime,
      resultTime
    );
    if (!patientSwitched && !forceNotify && merged.mergedRaw === sheets[existingIdx].rawText) {
      return { unchanged: true };
    }
    finalRawText = merged.mergedRaw;
    finalResultTime = merged.bestTime;
  } else if (isUpdated && !finalResultTime && sheets[existingIdx].resultTime) {
    finalResultTime = sheets[existingIdx].resultTime;
  }

  const finalRows = finalRawText === rawText ? rows : CLS.parseInputToRows(finalRawText);
  const sheetObj = {
    key: CLS.makeSheetKey(label, finalResultTime, finalRows),
    label,
    serviceName: meta?.serviceName || label,
    resultTime: finalResultTime,
    rawText: finalRawText
  };

  if (isUpdated) {
    sheets[existingIdx] = sheetObj;
  } else {
    sheets.push(sheetObj);
  }

  CLS.sortSheets(sheets);

  const nextSession = { patient, sheets, updatedAt: Date.now() };
  await chrome.storage.local.set({ [MERGE_SESSION_KEY]: nextSession });

  const { plain } = CLS.formatMergedSheets(sheets, settings, abbrMap);
  const displayLabel = (label === 'CĐHA' || label === 'TDCN' || label === 'CK') ? (finalRows[0]?.cleanName || label) : label;
  return { plain, label: displayLabel, isUpdated, patientSwitched, patient, count: sheets.length };
}

let bgCaptureChain = Promise.resolve();
let bgCaptureQueued = 0;

async function runBackgroundAutoCapture(tab) {
  if (!tab || !tab.id || !isHisUrl(tab.url)) return { ok: true };
  const stored = await chrome.storage.local.get([SHARED_SETTINGS_KEY, CAPTURE_PAUSED_KEY]);
  const settings = stored?.[SHARED_SETTINGS_KEY] || {};
  if (settings.mergeEnabled === false || stored?.[CAPTURE_PAUSED_KEY]) return { ok: true };

  const scanRes = await scanSpecificTab(tab, 'auto');
  if (!scanRes.ok || scanRes.empty || !scanRes.text?.trim()) return { ok: true };

  const abbrMap = await getAbbrMapForBackground();
  const res = await upsertMergeInBackground(scanRes.text.trim(), scanRes.meta, settings, abbrMap, false);
  if (res.empty || res.unchanged || !res.plain) return { ok: true };

  const copied = await copyTextReliable(res.plain, tab.id);
  const suffix = copied ? ' & copy' : ' (chưa copy được)';

  const bnLabel = res.patient.name || res.patient.id || 'mới';
  const toastMsg = res.patientSwitched
    ? `✓ Đổi BN ${bnLabel} — gộp mới (${res.label})${suffix}`
    : (res.isUpdated
      ? `✓ Cập nhật ${res.label} (${res.count} phiếu)${suffix}`
      : `✓ Đã gộp +${res.label} (${res.count} phiếu)${suffix}`);

  await notifyTab(tab.id, toastMsg, !copied);
  return { ok: true, captured: true };
}

function handleBackgroundAutoCapture(tab, forceWait = false) {
  if (!tab || !tab.id || !isHisUrl(tab.url)) return Promise.resolve({ ok: true });
  if (!forceWait && bgCaptureQueued >= 1) return Promise.resolve({ ok: true, skipped: true });

  bgCaptureQueued++;
  const job = bgCaptureChain
    .catch(() => {})
    .then(async () => {
      bgCaptureQueued = Math.max(0, bgCaptureQueued - 1);
      return runBackgroundAutoCapture(tab);
    });
  bgCaptureChain = job;
  return job;
}

const latestBatchTokenByTab = new Map();

async function runBackgroundPatientContext(tab, payload) {
  if (!tab || !tab.id || !isHisUrl(tab.url) || !payload) return { ok: true };
  const stored = await chrome.storage.local.get([SHARED_SETTINGS_KEY, CAPTURE_PAUSED_KEY, MERGE_SESSION_KEY]);
  const settings = stored?.[SHARED_SETTINGS_KEY] || {};
  if (settings.mergeEnabled === false || stored?.[CAPTURE_PAUSED_KEY]) return { ok: true };

  const session = stored?.[MERGE_SESSION_KEY] || { patient: { id: '', name: '', encKey: '', contextKey: '' }, sheets: [] };
  const cur = session.patient || {};
  const sheets = Array.isArray(session.sheets) ? session.sheets : [];

  const inId = String(payload.patientId || '').trim();
  const inName = String(payload.patientName || '').trim();
  const inEnc = String(payload.encKey || '').trim();
  const inKey = inId ? `pid:${inId}` : (payload.contextKey || inEnc);
  if (!inKey) return { ok: true };

  let switched = false;
  if (inId && cur.id && inId !== cur.id) {
    switched = true;
  } else if (inEnc && cur.encKey && inEnc !== cur.encKey) {
    switched = true;
  } else if (!cur.id && cur.contextKey && inKey !== cur.contextKey && !inId) {
    switched = true;
  }

  if (!switched) {
    // Bổ sung encKey / id còn thiếu cho bệnh nhân hiện tại mà không xóa bộ gộp
    if ((inId && !cur.id) || (inEnc && !cur.encKey) || (inName && !cur.name)) {
      await chrome.storage.local.set({
        [MERGE_SESSION_KEY]: {
          ...session,
          patient: {
            id: cur.id || inId,
            name: cur.name || inName,
            encKey: cur.encKey || inEnc,
            contextKey: (cur.id || inId) ? `pid:${cur.id || inId}` : (cur.contextKey || inKey)
          }
        }
      });
    }
    return { ok: true };
  }

  // Đổi sang bệnh nhân mới -> vô hiệu hóa mọi batch đang chạy dở của BN cũ
  latestBatchTokenByTab.set(tab.id, (latestBatchTokenByTab.get(tab.id) || 0) + 1);

  const prevCount = sheets.length;
  await chrome.storage.local.set({
    [MERGE_SESSION_KEY]: {
      patient: { id: inId, name: inName, encKey: inEnc, contextKey: inKey },
      sheets: [],
      updatedAt: Date.now()
    }
  });
  await refreshMergeBadge();

  return { ok: true, cleared: prevCount };
}

function handleBackgroundPatientContext(tab, payload) {
  if (!tab || !tab.id || !isHisUrl(tab.url) || !payload) {
    return Promise.resolve({ ok: true });
  }
  const job = bgCaptureChain
    .catch(() => {})
    .then(() => runBackgroundPatientContext(tab, payload));
  bgCaptureChain = job;
  return job;
}

async function runBackgroundSpecialtyPdf(tab, payload) {
  if (!tab || !tab.id || !isHisUrl(tab.url) || !payload?.pdfBase64) return { ok: true };
  const stored = await chrome.storage.local.get([SHARED_SETTINGS_KEY, CAPTURE_PAUSED_KEY]);
  const settings = stored?.[SHARED_SETTINGS_KEY] || {};
  if (settings.mergeEnabled === false || stored?.[CAPTURE_PAUSED_KEY]) return { ok: true };

  const hit = {
    type: 'cls_pdf_specialty',
    kind: payload.kind || '',
    pdfBase64: payload.pdfBase64,
    pdfSig: payload.id ? `report:${payload.id}` : `${payload.name || 'pdf'}|${payload.pdfBase64.length}`,
    headerTitle: payload.name || payload.title || '',
    meta: {
      patientId: payload.patientCode || '',
      patientName: payload.patientName || '',
      serviceName: '',
      resultTime: payload.docTime || ''
    }
  };

  const { sheets } = await resolvePdfReportToSheets(hit);
  if (!sheets.length) return { ok: true };

  const abbrMap = await getAbbrMapForBackground();
  let lastRes = null;
  const addedLabels = [];
  let switched = false;

  for (const s of sheets) {
    const meta = attachContextKey(tab, s.meta);
    const res = await upsertMergeInBackground(s.text.trim(), meta, settings, abbrMap, false);
    if (res.patientSwitched) switched = true;
    if (!res.empty && !res.unchanged && res.plain) {
      lastRes = res;
      if (res.label && !addedLabels.includes(res.label)) addedLabels.push(res.label);
    }
  }

  if (!lastRes?.plain) return { ok: true };

  const copied = await copyTextReliable(lastRes.plain, tab.id);
  const suffix = copied ? ' & copy' : ' (chưa copy được)';
  const bnLabel = lastRes.patient.name || lastRes.patient.id || 'mới';
  const lblText = addedLabels.join(', ') || lastRes.label;
  const toastMsg = switched
    ? `✓ Đổi BN ${bnLabel} — gộp mới (${lblText})${suffix}`
    : `✓ Đã gộp +${lblText} (${lastRes.count} phiếu)${suffix}`;

  await notifyTab(tab.id, toastMsg, !copied);
  return { ok: true, captured: true };
}

function handleBackgroundSpecialtyPdf(tab, payload) {
  if (!tab || !tab.id || !isHisUrl(tab.url) || !payload?.pdfBase64) {
    return Promise.resolve({ ok: true });
  }
  const job = bgCaptureChain
    .catch(() => {})
    .then(() => runBackgroundSpecialtyPdf(tab, payload));
  bgCaptureChain = job;
  return job;
}

async function runBackgroundHsbaBatch(tab, payload) {
  const items = Array.isArray(payload?.items) ? payload.items : [];
  const failedList = Array.isArray(payload?.failed) ? [...payload.failed] : [];
  let emptyCount = Number(payload?.emptyCount || 0);
  const manual = Boolean(payload?.manualTrigger);
  if (!tab || !tab.id || !isHisUrl(tab.url)) return { ok: true };

  const token = Number(payload?.batchToken || 0);
  const isStale = () => token > 0 && (latestBatchTokenByTab.get(tab.id) || 0) > token;
  if (isStale()) return { ok: true, aborted: true };

  const stored = await chrome.storage.local.get([SHARED_SETTINGS_KEY, CAPTURE_PAUSED_KEY]);
  const settings = stored?.[SHARED_SETTINGS_KEY] || {};
  if (!manual && (settings.mergeEnabled === false || stored?.[CAPTURE_PAUSED_KEY])) return { ok: true };

  const datePart = payload.latestDate ? ` ngày ${payload.latestDate}` : '';

  if (!items.length) {
    if (failedList.length || payload?.error) {
      const errMsg = payload?.error || failedList[0]?.reason || 'Không tải được PDF từ HIS';
      await notifyTab(tab.id, `⚠ Quét HSBA lỗi: ${errMsg}`, true);
      return { ok: false, error: errMsg };
    }
    if (emptyCount > 0) {
      await notifyTab(tab.id, `HSBA${datePart}: các phiếu CLS chưa có kết quả`, false);
    }
    return { ok: true, empty: true };
  }

  // Giải mã song song tối đa 3 PDF/lượt, giữ nguyên thứ tự thời gian của items
  const parsedByIdx = new Array(items.length).fill(null);
  let cursor = 0;
  const workers = Math.min(3, items.length);

  async function decodeWorker() {
    while (cursor < items.length) {
      if (isStale()) return;
      const idx = cursor++;
      const item = items[idx];
      if (!item?.pdfBase64) continue;
      const hit = {
        type: 'cls_pdf_specialty',
        kind: item.kind || '',
        bypassCache: manual,
        pdfBase64: item.pdfBase64,
        pdfSig: item.id ? `report:${item.id}` : `${item.name || item.title || 'pdf'}|${item.pdfBase64.length}`,
        headerTitle: item.name || item.title || '',
        meta: {
          patientId: item.patientCode || payload.patient?.patientId || '',
          patientName: item.patientName || payload.patient?.patientName || '',
          encKey: payload.patient?.encKey || '',
          serviceName: '',
          resultTime: item.docTime || ''
        }
      };
      parsedByIdx[idx] = await resolvePdfReportToSheets(hit);
    }
  }

  await Promise.all(Array.from({ length: workers }, () => decodeWorker()));
  if (isStale()) return { ok: true, aborted: true };

  const allSheets = [];
  parsedByIdx.forEach((resPdf, idx) => {
    if (!resPdf) return;
    if (resPdf.sheets?.length) {
      allSheets.push(...resPdf.sheets);
    } else if (resPdf.empty) {
      emptyCount++;
    } else {
      const it = items[idx] || {};
      failedList.push({
        title: it.title || it.name || it.kind || 'PDF',
        kind: it.kind || '',
        reason: resPdf.error || 'Không tách được dữ liệu CLS'
      });
    }
  });

  if (!allSheets.length) {
    if (failedList.length) {
      await notifyTab(tab.id, `⚠ ${failedList[0].reason || 'Không tách được dữ liệu CLS từ PDF HSBA'}`, true);
      return { ok: false };
    }
    if (emptyCount > 0) {
      await notifyTab(tab.id, `HSBA${datePart}: các phiếu CLS chưa có kết quả`, false);
    }
    return { ok: true, empty: true };
  }

  const abbrMap = await getAbbrMapForBackground();
  if (isStale()) return { ok: true, aborted: true };

  // Khi bấm chọn ngày khác hoặc bấm Quét lại (không giữ Shift) -> thay gọn bằng đúng ngày đó
  if (payload.replaceSession) {
    const curStored = await chrome.storage.local.get(MERGE_SESSION_KEY);
    const curPat = curStored?.[MERGE_SESSION_KEY]?.patient || { id: '', name: '', encKey: '', contextKey: '' };
    await chrome.storage.local.set({
      [MERGE_SESSION_KEY]: {
        patient: curPat,
        sheets: [],
        updatedAt: Date.now()
      }
    });
  }

  let lastRes = null;
  let switched = false;
  let hasUnchanged = false;

  for (const s of allSheets) {
    if (isStale()) return { ok: true, aborted: true };
    const meta = attachContextKey(tab, s.meta);
    const res = await upsertMergeInBackground(s.text.trim(), meta, settings, abbrMap, manual);
    if (res.patientSwitched) switched = true;
    if (res.unchanged) hasUnchanged = true;
    if (!res.empty && !res.unchanged && res.plain) lastRes = res;
  }

  if (isStale()) return { ok: true, aborted: true };

  const warnPart = failedList.length
    ? ` (⚠ lỗi ${failedList.length}: ${failedList[0].title} — ${failedList[0].reason})`
    : '';

  if (!lastRes?.plain) {
    if (hasUnchanged) {
      await notifyTab(tab.id, `✓ Các phiếu HSBA${datePart} đã có sẵn${warnPart}`, failedList.length > 0);
    }
    return { ok: true };
  }

  const copied = await copyTextReliable(lastRes.plain, tab.id);
  const suffix = copied ? ' & copy' : ' (chưa copy được)';
  const bnLabel = lastRes.patient.name || lastRes.patient.id || 'mới';
  const toastMsg = switched
    ? `✓ BN ${bnLabel}: gộp ${lastRes.count} phiếu${datePart}${suffix}${warnPart}`
    : `✓ HSBA: đã gộp ${lastRes.count} phiếu${datePart}${suffix}${warnPart}`;

  await notifyTab(tab.id, toastMsg, !copied);
  return { ok: true, captured: true, count: lastRes.count };
}

function handleBackgroundHsbaBatch(tab, payload) {
  if (!tab || !tab.id || !isHisUrl(tab.url) || (!payload?.items?.length && !payload?.error && !payload?.failed?.length && !payload?.emptyCount)) {
    return Promise.resolve({ ok: true });
  }
  const job = bgCaptureChain
    .catch(() => {})
    .then(() => runBackgroundHsbaBatch(tab, payload));
  bgCaptureChain = job;
  return job;
}


async function handleQuickScanCommand() {
  const scanRes = await handleScanHIS(null, 'manual');
  if (!scanRes.ok || !scanRes.text?.trim()) {
    const tab = await findTargetTabForScan(null);
    await notifyTab(tab?.id, scanRes.error || 'Không tìm thấy bảng xét nghiệm trên trang này', true);
    return;
  }

  const stored = await chrome.storage.local.get(SHARED_SETTINGS_KEY);
  const settings = stored?.[SHARED_SETTINGS_KEY] || {};
  const abbrMap = await getAbbrMapForBackground();

  if (settings.mergeEnabled !== false) {
    const res = await upsertMergeInBackground(scanRes.text.trim(), scanRes.meta, settings, abbrMap, true);
    if (!res.plain) {
      await notifyTab(scanRes.tabId, 'Không có chỉ số hợp lệ để gộp', true);
      return;
    }
    const copied = await copyTextReliable(res.plain, scanRes.tabId);
    await notifyTab(
      scanRes.tabId,
      copied ? `✓ Đã gộp ${res.label} (${res.count} phiếu) & copy` : 'Đã gộp nhưng không copy được',
      !copied
    );
    return;
  }

  const rows = CLS.parseInputToRows(scanRes.text);
  const picked = CLS.filterRows(rows, settings?.mergeFilter || 'main');
  const { plain, count } = CLS.formatRows(picked, settings, abbrMap);

  if (!plain) {
    await notifyTab(scanRes.tabId, 'Không có chỉ số hợp lệ để tóm tắt', true);
    return;
  }

  const copied = await copyTextReliable(plain, scanRes.tabId);
  await notifyTab(
    scanRes.tabId,
    copied ? `✓ Đã quét & copy (${count} chỉ số)` : 'Đã quét xong nhưng không copy được',
    !copied
  );
}

async function handleCopyMergedCommand(targetTabId = null) {
  const stored = await chrome.storage.local.get([SHARED_SETTINGS_KEY, MERGE_SESSION_KEY]);
  const settings = stored?.[SHARED_SETTINGS_KEY] || {};
  const sheets = Array.isArray(stored?.[MERGE_SESSION_KEY]?.sheets)
    ? stored[MERGE_SESSION_KEY].sheets
    : [];

  let tabId = targetTabId;
  if (!tabId) {
    const tab = await findTargetTabForScan(null);
    tabId = tab?.id || null;
  }

  if (!sheets.length) {
    await notifyTab(tabId, 'Chưa có phiếu nào trong bộ gộp', true);
    return { ok: false };
  }

  const abbrMap = await getAbbrMapForBackground();
  const { plain } = CLS.formatMergedSheets(sheets, settings, abbrMap);
  if (!plain) {
    await notifyTab(tabId, 'Không có chỉ số nào khớp bộ lọc hiện tại', true);
    return { ok: false };
  }

  const copied = await copyTextReliable(plain, tabId);
  await notifyTab(
    tabId,
    copied ? `✓ Đã copy lại bộ gộp (${sheets.length} phiếu)` : 'Không thể copy vào clipboard',
    !copied
  );
  return { ok: copied };
}

async function handleClearMergeCommand(targetTabId = null) {
  const stored = await chrome.storage.local.get(MERGE_SESSION_KEY);
  const prevCount = Array.isArray(stored?.[MERGE_SESSION_KEY]?.sheets)
    ? stored[MERGE_SESSION_KEY].sheets.length
    : 0;

  await chrome.storage.local.set({
    [MERGE_SESSION_KEY]: {
      patient: { id: '', name: '', contextKey: '' },
      sheets: [],
      updatedAt: Date.now()
    }
  });
  await refreshMergeBadge();

  let tabId = targetTabId;
  if (!tabId) {
    const tab = await findTargetTabForScan(null);
    tabId = tab?.id || null;
  }
  const msg = prevCount > 0
    ? `✓ Đã xóa sạch bộ gộp (${prevCount} phiếu)`
    : 'Bộ gộp đang trống';
  await notifyTab(tabId, msg, false);
  return { ok: true, cleared: prevCount };
}

chrome.commands.onCommand.addListener((command) => {
  if (command === 'quick-scan-copy') {
    handleQuickScanCommand().catch(() => {});
  } else if (command === 'clear-merge-session') {
    handleClearMergeCommand().catch(() => {});
  }
});

async function buildMergedPreviewPayload() {
  const stored = await chrome.storage.local.get([SHARED_SETTINGS_KEY, MERGE_SESSION_KEY]);
  const settings = stored?.[SHARED_SETTINGS_KEY] || {};
  const session = stored?.[MERGE_SESSION_KEY] || { patient: { id: '', name: '' }, sheets: [] };
  const sheets = Array.isArray(session.sheets) ? session.sheets : [];
  const abbrMap = await getAbbrMapForBackground();
  const { plain } = CLS.formatMergedSheets(sheets, settings, abbrMap);

  return {
    ok: true,
    plain,
    patient: session.patient || { id: '', name: '' },
    sheets: sheets.map((s) => {
      const rows = CLS.parseInputToRows(s.rawText);
      const isImg = s.label === 'CĐHA' || s.label === 'TDCN' || s.label === 'CK';
      return {
        label: s.label,
        serviceName: s.serviceName || s.label,
        displayName: isImg ? (rows[0]?.cleanName || s.label) : s.label,
        resultTime: s.resultTime || '',
        count: isImg ? 0 : rows.length
      };
    })
  };
}

async function handleRemoveSheetCommand(index, targetTabId = null) {
  const stored = await chrome.storage.local.get([SHARED_SETTINGS_KEY, MERGE_SESSION_KEY]);
  const settings = stored?.[SHARED_SETTINGS_KEY] || {};
  const session = stored?.[MERGE_SESSION_KEY] || { patient: { id: '', name: '', contextKey: '' }, sheets: [] };
  const sheets = Array.isArray(session.sheets) ? [...session.sheets] : [];
  const idx = parseInt(index, 10);

  if (isNaN(idx) || idx < 0 || idx >= sheets.length) {
    return buildMergedPreviewPayload();
  }

  const [removed] = sheets.splice(idx, 1);
  const nextPatient = sheets.length ? session.patient : { id: '', name: '', contextKey: '' };
  await chrome.storage.local.set({
    [MERGE_SESSION_KEY]: { patient: nextPatient, sheets, updatedAt: Date.now() }
  });
  await refreshMergeBadge();

  const payload = await buildMergedPreviewPayload();
  if (payload.plain) {
    await copyTextReliable(payload.plain, targetTabId);
  }
  await notifyTab(
    targetTabId,
    sheets.length
      ? `✓ Đã bỏ ${removed?.label || 'phiếu'} — còn ${sheets.length} phiếu & copy lại`
      : '✓ Đã xóa sạch bộ gộp',
    false
  );
  return payload;
}

async function handleTogglePauseCommand(targetTabId = null) {
  const stored = await chrome.storage.local.get(CAPTURE_PAUSED_KEY);
  const nextPaused = !Boolean(stored?.[CAPTURE_PAUSED_KEY]);
  await chrome.storage.local.set({ [CAPTURE_PAUSED_KEY]: nextPaused });
  await refreshMergeBadge();

  let tabId = targetTabId;
  if (!tabId) {
    const tab = await findTargetTabForScan(null);
    tabId = tab?.id || null;
  }
  await notifyTab(
    tabId,
    nextPaused ? '⏸ Tạm dừng tự động gộp' : '▶ Bật tự động gộp',
    false
  );
  return { ok: true, paused: nextPaused };
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.target === 'offscreen') return;

  if (msg.type === 'CLS_BG_AUTO_CAPTURE') {
    handleBackgroundAutoCapture(sender?.tab, Boolean(msg.forceWait))
      .then((res) => sendResponse(res))
      .catch(() => sendResponse({ ok: false }));
    return true;
  }

  if (msg.type === 'CLS_BG_SPECIALTY_PDF' && msg.payload) {
    handleBackgroundSpecialtyPdf(sender?.tab, msg.payload)
      .then((res) => sendResponse(res))
      .catch(() => sendResponse({ ok: false }));
    return true;
  }
  if (msg.type === 'CLS_BG_PATIENT_CONTEXT' && msg.payload) {
    handleBackgroundPatientContext(sender?.tab, msg.payload)
      .then((res) => sendResponse(res))
      .catch(() => sendResponse({ ok: false }));
    return true;
  }

  if (msg.type === 'CLS_BG_HSBA_PROGRESS') {
    const tabId = sender?.tab?.id;
    if (tabId) {
      const tok = Number(msg.batchToken || 0);
      if (tok > (latestBatchTokenByTab.get(tabId) || 0)) {
        latestBatchTokenByTab.set(tabId, tok);
      }
      if (msg.count > 0) {
        const dateStr = msg.latestDate ? ` ngày ${msg.latestDate}` : '';
        notifyTab(tabId, `⏳ Đang quét ${msg.count} phiếu HSBA${dateStr}…`, false);
      }
    }
    sendResponse({ ok: true });
    return;
  }

  if (msg.type === 'CLS_BG_HSBA_BATCH' && msg.payload) {
    handleBackgroundHsbaBatch(sender?.tab, msg.payload)
      .then((res) => sendResponse(res))
      .catch(() => sendResponse({ ok: false }));
    return true;
  }
  if (msg.type === 'CLS_TOGGLE_PAUSE') {
    handleTogglePauseCommand(sender?.tab?.id || null)
      .then((res) => sendResponse(res))
      .catch(() => sendResponse({ ok: false }));
    return true;
  }

  if (msg.type === 'CLS_GET_MERGED_PREVIEW') {
    buildMergedPreviewPayload()
      .then((res) => sendResponse(res))
      .catch(() => sendResponse({ ok: false }));
    return true;
  }

  if (msg.type === 'CLS_REMOVE_SHEET') {
    handleRemoveSheetCommand(msg.index, sender?.tab?.id || null)
      .then((res) => sendResponse(res))
      .catch(() => sendResponse({ ok: false }));
    return true;
  }

  if (msg.type === 'CLS_COPY_MERGED') {
    handleCopyMergedCommand(sender?.tab?.id || null)
      .then((res) => sendResponse(res))
      .catch(() => sendResponse({ ok: false }));
    return true;
  }

  if (msg.type === 'CLS_CLEAR_MERGE') {
    handleClearMergeCommand(sender?.tab?.id || null)
      .then((res) => sendResponse(res))
      .catch(() => sendResponse({ ok: false }));
    return true;
  }

  if (msg.type === 'CLS_SCAN_HIS') {
    handleScanHIS(sender?.tab?.id, msg.mode || 'manual')
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
    return true;
  }

  if (msg.type === 'CLS_COPY_TEXT' && msg.text) {
    handleCopyInActiveTab(sender?.tab?.id, msg.text)
      .then((res) => sendResponse(res))
      .catch(() => sendResponse({ ok: false }));
    return true;
  }

  if (msg.type === 'CLS_INSERT_HIS' && msg.text) {
    handleInsertToHIS(sender?.tab?.id, msg.text)
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
    return true;
  }
});