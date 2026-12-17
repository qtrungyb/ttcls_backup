/* =========================================================
   HIS XHR HOOK (MAIN WORLD) — Quét hàng loạt cây HSBA
     + Hủy luồng cũ bằng AbortController + batchToken
     + Tự nhớ API nhanh theo loại phiếu
     + Xuất danh sách ngày trên cây + hỗ trợ Chọn ngày & Quét lại
   ========================================================= */
(function() {
  if (window.__clsHisXhrHooked) return;
  window.__clsHisXhrHooked = true;

  const RENDER_INFO_KEY = 'cls_his_render_info_v1';
  const API_PREF_KEY = 'cls_his_api_pref_v1';
  const OPEN_DOC_RE = /Open(?:Xml)?Document\s*\(\s*['"]([0-9a-f-]{16,64})['"]\s*\)/i;
  const EXCLUDE_TITLE_RE = /chỉ\s*định|đơn\s*thuốc|bệnh\s*án|tờ\s*điều\s*trị|chăm\s*sóc|theo\s*dõi|chức\s*năng\s*sống|truyền\s*dịch|công\s*khai|bảng\s*kê|giấy\s*(?:ra\s*viện|chuyển|chứng\s*nhận|nghỉ|khám\s*sức\s*khỏe)|biên\s*bản|cam\s*kết|phẫu\s*thuật|thủ\s*thuật|gây\s*mê|truyền\s*máu|nhập\s*viện|vào\s*viện|sơ\s*kết|tóm\s*tắt\s*hồ\s*sơ|khám\s*định\s*kỳ|phiếu\s*thu|hóa\s*đơn/i;
  const CK_TITLE_RE = /phiếu\s+khám\s+chuyên\s+khoa|khám\s+chuyên\s+khoa/i;
  const LAB_TITLE_RE = /phiếu\s*(?:kết\s*quả\s*)?xét\s*nghiệm|kết\s*quả\s*xét\s*nghiệm|xét\s*nghiệm|\bkq\s*xn\b|\bxn\b|huyết\s*học|hóa\s*sinh|sinh\s*hóa|nước\s*tiểu|đông\s*máu|miễn\s*dịch|vi\s*sinh|điện\s*giải|tổng\s*phân\s*tích|kháng\s*sinh\s*đồ|nuôi\s*cấy|cấy\s*(?:máu|đờm|nước\s*tiểu|dịch|mủ|phân)|\bafb\b/i;
  const IMG_TITLE_RE = /phiếu\s*kết\s*quả|kết\s*quả\s*(?:cls|cđha|cdha|tdcn)|phiếu\s*(?:chụp|chiếu|siêu\s*âm|nội\s*soi|điện\s*(?:tim|tâm\s*đồ|não|cơ)|cđha|cdha|tdcn|chẩn\s*đoán\s*hình\s*ảnh|thăm\s*dò\s*chức\s*năng)|x-?quang|cắt\s*lớp|vi\s*tính|\bct\s*scanner\b|\bmri\b|\becg\b|\beeg\b|cộng\s*hưởng\s*từ|siêu\s*âm|nội\s*soi|điện\s*tim|điện\s*tâm\s*đồ|điện\s*não|điện\s*cơ|hô\s*hấp\s*ký|loãng\s*xương|mật\s*độ\s*xương|holter|giải\s*phẫu\s*bệnh|tế\s*bào\s*học|mô\s*bệnh\s*học/i;
  const EMPTY_REASON_RE = /chưa\s*có\s*(?:kết\s*quả|dữ\s*liệu|nội\s*dung)|không\s*có\s*dữ\s*liệu|chưa\s*trả\s*kết\s*quả|chưa\s*duyệt/i;

  let cachedRenderInfo = loadSavedRenderInfo();
  let apiPrefMap = loadApiPrefs();
  let xmlReportUrl = `${window.location.origin}/ajaxpro/ONEMES3.SYS.XmlReport.Gui.WebParts.Web.XmlReportWebShare,ONEMES3.SYS.XmlReport.Gui.WebParts.ashx`;
  let openXmlUrl = `${window.location.origin}/ajaxpro/ONEMES3.DT.WebParts.TtBenhAnNew,ONEMES3.DT.Gui.WebParts.ashx`;

  let lastEmittedBatchSig = '';
  let lastEmittedPatientSig = '';
  let lastEmittedDatesSig = '';
  let selectedDateStr = '';
  let treeCheckTimer = null;
  let batchToken = 0;
  let activeAbortCtrl = null;

  function cleanText(s) {
    return String(s || '').normalize('NFC').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  }

  function loadSavedRenderInfo() {
    try {
      const raw = sessionStorage.getItem(RENDER_INFO_KEY) || localStorage.getItem(RENDER_INFO_KEY);
      if (!raw) return null;
      const obj = JSON.parse(raw);
      return obj && typeof obj === 'object' ? syncUsid(obj) : null;
    } catch {
      return null;
    }
  }

  function syncUsid(info) {
    if (!info || typeof info !== 'object') return info;
    try {
      const usid = new URLSearchParams(window.location.search).get('usid');
      if (usid && info.UserSessionId !== usid) {
        return { ...info, UserSessionId: usid };
      }
    } catch {}
    return info;
  }

  function saveRenderInfo(info) {
    if (!info || typeof info !== 'object' || !info.UserSessionId) return;
    cachedRenderInfo = syncUsid(info);
    try {
      const str = JSON.stringify(cachedRenderInfo);
      sessionStorage.setItem(RENDER_INFO_KEY, str);
      localStorage.setItem(RENDER_INFO_KEY, str);
    } catch {}
  }

  function loadApiPrefs() {
    try {
      const raw = sessionStorage.getItem(API_PREF_KEY);
      const parsed = raw ? JSON.parse(raw) : {};
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }

  function getDocRouteBucket(doc) {
    const hasXml = /\(xml\)/i.test(doc?.title || '');
    return `${doc?.kind || 'other'}:${hasXml ? 'xml' : 'std'}`;
  }

  function getPreferredApi(doc) {
    const bucket = getDocRouteBucket(doc);
    if (apiPrefMap[bucket] === 'view' || apiPrefMap[bucket] === 'open') {
      return apiPrefMap[bucket];
    }
    return (doc?.kind === 'ck' || /\(xml\)/i.test(doc?.title || '')) ? 'view' : 'open';
  }

  function savePreferredApi(doc, route) {
    if (route !== 'view' && route !== 'open') return;
    const bucket = getDocRouteBucket(doc);
    if (apiPrefMap[bucket] === route) return;
    apiPrefMap[bucket] = route;
    try {
      sessionStorage.setItem(API_PREF_KEY, JSON.stringify(apiPrefMap));
    } catch {}
  }

  function cancelActiveBatch() {
    batchToken++;
    if (activeAbortCtrl) {
      try { activeAbortCtrl.abort(); } catch {}
      activeAbortCtrl = null;
    }
  }

  function classifyDoc(title, typeCode = '', parentTitle = '') {
    const tc = String(typeCode || '').toUpperCase();
    const t = cleanText(title);
    const pt = cleanText(parentTitle);
    if (tc === 'KB_PHIEU_KHAM_CHUYEN_KHOA' || CK_TITLE_RE.test(t)) return 'ck';
    if (EXCLUDE_TITLE_RE.test(t)) return '';
    if (LAB_TITLE_RE.test(t) || /XET_NGHIEM|XN_|LIS/.test(tc)) return 'lab';
    if (IMG_TITLE_RE.test(t) || /CDHA|TDCN|XQUANG|SIEU_AM|NOI_SOI|DIEN_TIM|CAT_LOP|MRI/.test(tc)) return 'img';
    if (pt && !EXCLUDE_TITLE_RE.test(pt)) {
      if (LAB_TITLE_RE.test(pt)) return 'lab';
      if (IMG_TITLE_RE.test(pt)) return 'img';
      if (CK_TITLE_RE.test(pt)) return 'ck';
    }
    return '';
  }

  function parseDateTimeFromTitle(title) {
    const s = cleanText(title);
    let dd = 0, mm = 0, yyyy = 0;
    let m = s.match(/\b(\d{1,2})[/-](\d{1,2})[/-](\d{4})\b/);
    if (m) {
      dd = parseInt(m[1], 10);
      mm = parseInt(m[2], 10);
      yyyy = parseInt(m[3], 10);
    } else {
      m = s.match(/\b(\d{1,2})[/-](\d{1,2})[/-](\d{2})\b/);
      if (!m) return { dateKey: 0, dateStr: '', timeKey: 0, fullTimeStr: '' };
      dd = parseInt(m[1], 10);
      mm = parseInt(m[2], 10);
      yyyy = 2000 + parseInt(m[3], 10);
    }
    if (dd < 1 || dd > 31 || mm < 1 || mm > 12 || yyyy < 2000) {
      return { dateKey: 0, dateStr: '', timeKey: 0, fullTimeStr: '' };
    }

    const dateKey = yyyy * 10000 + mm * 100 + dd;
    const dateStr = `${String(dd).padStart(2, '0')}/${String(mm).padStart(2, '0')}/${yyyy}`;

    let hh = 0, mi = 0, hasTime = false;
    const mt = s.match(/\b(\d{1,2}):(\d{2})(?::\d{2})?\b/);
    if (mt) {
      const hVal = parseInt(mt[1], 10);
      const mVal = parseInt(mt[2], 10);
      if (hVal >= 0 && hVal <= 23 && mVal >= 0 && mVal <= 59) {
        hh = hVal;
        mi = mVal;
        hasTime = true;
      }
    }

    const timeKey = dateKey * 10000 + hh * 100 + mi;
    const fullTimeStr = hasTime
      ? `${String(hh).padStart(2, '0')}:${String(mi).padStart(2, '0')} ${dateStr}`
      : dateStr;
    return { dateKey, dateStr, timeKey, fullTimeStr };
  }

  function detectEncounterKeyFromUrl() {
    try {
      const u = new URL(window.location.href);
      const params = [];
      for (const [k, v] of u.searchParams.entries()) {
        if (v) params.push([k.toLowerCase(), v.trim()]);
      }
      const pParam = params.find(([k]) => /(mabenhnhan|mabn|benhnhanid|patientid|bnid|hosoid|hsbaid|hsid)/.test(k));
      if (pParam) return `url:${pParam[0]}=${pParam[1]}`;
      const encParam = params.find(([k]) => /^(noitruid|ngoaitruid|khamid|raod|ylenhid|dtrid)$/.test(k));
      if (encParam) return `url:${encParam[0]}=${encParam[1]}`;
    } catch {}
    return '';
  }

  function detectPatientContext(hasTree) {
    const encKey = detectEncounterKeyFromUrl();
    if (!hasTree && !encKey) return null;

    let patientId = '';
    let patientName = '';
    const nodes = document.querySelectorAll('div, span, header, h1, h2, h3, h4, p, td');
    let bestHeader = '';
    let bestCard = '';
    const ageRe = /(?:^|[\s(|])(?:nam|nữ)\s*[-–/]\s*\d+\s*tuổi/i;
    const codeRe = /(?:^|[\s|])(?:mã(?:\s*(?:bn|bệnh nhân|người bệnh|yt|y tế))?|pid)\s*:\s*([A-Za-z0-9_-]{4,20})/i;

    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i];
      if (!node || node.offsetParent === null) continue;
      const raw = node.textContent || '';
      if (raw.length < 10 || raw.length > 350) continue;
      const txt = cleanText(raw);
      if (txt.length < 10 || txt.length > 320) continue;

      if (/người bệnh\s*:/i.test(txt) && /mã\s*:/i.test(txt)) {
        if (!bestHeader || txt.length < bestHeader.length) bestHeader = txt;
      } else if (ageRe.test(txt) && codeRe.test(txt)) {
        if (!bestCard || txt.length < bestCard.length) bestCard = txt;
      }
    }

    if (bestHeader) {
      const mName = bestHeader.match(/người bệnh\s*:\s*([^|\n\r]+)/i);
      const mId = bestHeader.match(/mã(?:\s*(?:bn|bệnh nhân|người bệnh))?\s*:\s*([^\s|\n\r]+)/i);
      if (mName) patientName = cleanText(mName[1]);
      if (mId) patientId = cleanText(mId[1]);
    }
    if (!patientId && bestCard) {
      const mId = bestCard.match(codeRe);
      const mName = bestCard.match(/^([^(\n\r|:]{2,60})\s*\(\s*(?:nam|nữ)\s*[-–/]\s*\d+\s*tuổi/i);
      if (mId) patientId = cleanText(mId[1]);
      if (mName && !patientName) patientName = cleanText(mName[1]);
    }

    const contextKey = patientId ? `pid:${patientId}` : encKey;
    if (!contextKey) return null;
    return { patientId, patientName, encKey, contextKey };
  }

  function collectHsbaTreeDocs() {
    const docMap = new Map();

    function addCandidate(id, rawTitle, parentTitle = '', fallbackDate = null) {
      const docId = String(id || '').trim();
      const title = cleanText(rawTitle);
      if (!docId || !title || docMap.has(docId)) return;
      const kind = classifyDoc(title, '', parentTitle);
      if (!kind) return;
      let dt = parseDateTimeFromTitle(title);
      if (!dt.dateKey && fallbackDate && fallbackDate.dateKey) dt = fallbackDate;
      docMap.set(docId, {
        id: docId,
        title,
        kind,
        dateKey: dt.dateKey,
        dateStr: dt.dateStr,
        timeKey: dt.timeKey,
        fullTimeStr: dt.fullTimeStr
      });
    }

    const jq = window.jQuery || window.$;
    if (jq) {
      const trees = Array.from(document.querySelectorAll('.jstree'));
      for (const treeEl of trees) {
        try {
          const inst = jq(treeEl).jstree(true);
          if (!inst) continue;
          const flat = inst.get_json('#', { flat: true });
          if (!Array.isArray(flat)) continue;
          const byId = new Map();
          for (const n of flat) {
            if (n && n.id != null) byId.set(String(n.id), n);
          }
          for (const node of flat) {
            const href = String(node?.a_attr?.href || '');
            const m = href.match(OPEN_DOC_RE);
            if (!m) continue;

            const parentTitles = [];
            let parentDate = { dateKey: 0, dateStr: '', timeKey: 0, fullTimeStr: '' };
            let pid = node.parent ? String(node.parent) : '';
            for (let depth = 0; depth < 3 && pid && pid !== '#'; depth++) {
              const pNode = byId.get(pid);
              if (!pNode) break;
              const pTxt = cleanText(pNode.text || '');
              if (pTxt) {
                parentTitles.push(pTxt);
                if (!parentDate.dateKey) {
                  const pd = parseDateTimeFromTitle(pTxt);
                  if (pd.dateKey) parentDate = pd;
                }
              }
              pid = pNode.parent ? String(pNode.parent) : '';
            }
            addCandidate(m[1], node.text || '', parentTitles.join(' | '), parentDate);
          }
        } catch {}
      }
    }

    const anchors = Array.from(document.querySelectorAll('a[href*="OpenXmlDocument"], a[href*="OpenDocument"]'));
    for (const a of anchors) {
      const href = a.getAttribute('href') || '';
      const m = href.match(OPEN_DOC_RE);
      if (!m) continue;
      const li = a.closest('li');
      const title = cleanText(a.innerText || a.textContent || '') || cleanText(li?.innerText || li?.textContent || '');
      const parentLi = li?.parentElement?.closest('li');
      const parentAnchor = parentLi?.querySelector(':scope > a');
      const parentTitle = cleanText(parentAnchor?.innerText || parentAnchor?.textContent || '');
      addCandidate(m[1], title, parentTitle, parseDateTimeFromTitle(parentTitle));
    }

    return Array.from(docMap.values());
  }

  function summarizeTreeDates(docs) {
    const map = new Map();
    for (const d of docs) {
      if (!d.dateKey || !d.dateStr) continue;
      const cur = map.get(d.dateStr);
      if (cur) {
        cur.count++;
      } else {
        map.set(d.dateStr, { dateStr: d.dateStr, dateKey: d.dateKey, count: 1 });
      }
    }
    return Array.from(map.values()).sort((a, b) => b.dateKey - a.dateKey);
  }

  function pickDocsForDate(docs, dateStr = '') {
    if (!docs.length) return { docs: [], targetDate: '' };
    let targetDate = String(dateStr || '').trim();
    let picked = [];

    if (targetDate) {
      picked = docs.filter((d) => d.dateStr === targetDate);
    }
    if (!picked.length) {
      let maxDateKey = 0;
      targetDate = '';
      for (const d of docs) {
        if (d.dateKey > maxDateKey) {
          maxDateKey = d.dateKey;
          targetDate = d.dateStr;
        }
      }
      picked = maxDateKey === 0 ? [...docs] : docs.filter((d) => d.dateKey === maxDateKey);
    }

    picked.sort((a, b) => (a.timeKey - b.timeKey) || a.title.localeCompare(b.title));
    return { docs: picked, targetDate };
  }

  function emitHsbaDates(dates, activeDate) {
    const list = Array.isArray(dates) ? dates : [];
    const act = String(activeDate || '');
    const sig = `${act}|${list.map((d) => `${d.dateStr}:${d.count}`).join(',')}`;
    if (sig === lastEmittedDatesSig) return;
    lastEmittedDatesSig = sig;
    window.dispatchEvent(
      new CustomEvent('cls-his-hsba-dates', {
        detail: JSON.stringify({ dates: list, activeDate: act })
      })
    );
  }

  function triggerManualHsbaScan(opts = {}) {
    const hasTree = Boolean(document.querySelector('.jstree, a[href*="OpenXmlDocument"], a[href*="OpenDocument"]'));
    if (!hasTree) return;

    const allDocs = collectHsbaTreeDocs();
    const dates = summarizeTreeDates(allDocs);
    const patient = detectPatientContext(true);

    if (!allDocs.length) {
      emitHsbaDates([], '');
      window.dispatchEvent(
        new CustomEvent('cls-his-hsba-batch-ready', {
          detail: JSON.stringify({
            batchToken: ++batchToken,
            latestDate: '',
            items: [],
            failed: [],
            emptyCount: 0,
            manualTrigger: true,
            error: 'Không tìm thấy phiếu CLS nào trên cây HSBA.'
          })
        })
      );
      return;
    }

    if (!cachedRenderInfo) {
      window.dispatchEvent(
        new CustomEvent('cls-his-hsba-batch-ready', {
          detail: JSON.stringify({
            batchToken: ++batchToken,
            latestDate: '',
            items: [],
            failed: [],
            emptyCount: 0,
            manualTrigger: true,
            error: 'Chưa nhận được phiên HIS — hãy click thử 1 phiếu rồi bấm Quét lại.'
          })
        })
      );
      return;
    }

    const reqDate = String(opts.dateStr || '').trim() || selectedDateStr;
    const { docs, targetDate } = pickDocsForDate(allDocs, reqDate);
    if (!docs.length) return;

    selectedDateStr = targetDate;
    emitHsbaDates(dates, targetDate);

    const batchSig = `${patient?.contextKey || ''}|${targetDate}|${docs.map((d) => d.id).sort().join(',')}`;
    lastEmittedBatchSig = batchSig;

    cancelActiveBatch();
    const myToken = batchToken;

    window.dispatchEvent(
      new CustomEvent('cls-his-hsba-tree-ready', {
        detail: JSON.stringify({
          batchToken: myToken,
          batchSig,
          latestDate: targetDate,
          docs,
          patient,
          manualTrigger: true,
          replaceSession: !opts.append
        })
      })
    );
  }

  function scheduleTreeCheck(delay = 700) {
    clearTimeout(treeCheckTimer);
    treeCheckTimer = setTimeout(() => {
      const hasTree = Boolean(document.querySelector('.jstree, a[href*="OpenXmlDocument"], a[href*="OpenDocument"]'));
      const allDocs = hasTree ? collectHsbaTreeDocs() : [];
      const patient = detectPatientContext(hasTree);

      if (patient) {
        const pSig = `${patient.contextKey}|${patient.encKey}|${hasTree ? 1 : 0}|${allDocs.length ? 1 : 0}`;
        if (pSig !== lastEmittedPatientSig) {
          const prevKey = lastEmittedPatientSig.split('|')[0] || '';
          lastEmittedPatientSig = pSig;
          if (prevKey && prevKey !== patient.contextKey) {
            cancelActiveBatch();
            lastEmittedBatchSig = '';
            selectedDateStr = '';
          }
          window.dispatchEvent(
            new CustomEvent('cls-his-patient-context', {
              detail: JSON.stringify({
                ...patient,
                hasTree,
                hasDocs: allDocs.length > 0
              })
            })
          );
        }
      }

      if (!allDocs.length) {
        cancelActiveBatch();
        lastEmittedBatchSig = '';
        selectedDateStr = '';
        emitHsbaDates([], '');
        return;
      }

      const dates = summarizeTreeDates(allDocs);
      const { docs, targetDate } = pickDocsForDate(allDocs, selectedDateStr);
      emitHsbaDates(dates, targetDate);

      if (!cachedRenderInfo || !docs.length) return;

      const batchSig = `${patient?.contextKey || ''}|${targetDate}|${docs.map((d) => d.id).sort().join(',')}`;
      if (batchSig === lastEmittedBatchSig) return;
      lastEmittedBatchSig = batchSig;
      selectedDateStr = targetDate;

      cancelActiveBatch();
      const myToken = batchToken;

      try {
        console.info('[CLS-HSBA] Chọn ngày:', targetDate, docs.map((d) => `[${d.kind}] ${d.title}`).join(' | '));
      } catch {}

      window.dispatchEvent(
        new CustomEvent('cls-his-hsba-tree-ready', {
          detail: JSON.stringify({
            batchToken: myToken,
            batchSig,
            latestDate: targetDate,
            docs,
            patient,
            manualTrigger: false,
            replaceSession: false
          })
        })
      );
    }, delay);
  }

  function parseAjaxProResponse(text) {
    let raw = String(text || '').trim();
    raw = raw.replace(/;\s*\/\*[\s\S]*$/, '').trim();
    raw = raw.replace(/\bnew\s+Date\s*\(\s*(?:Date\.UTC\s*\([^)]*\)|[^()]*)\s*\)/g, 'null');
    return JSON.parse(raw);
  }

  function bytesToBase64(bytes) {
    let bin = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(bin);
  }

  async function callAjaxPro(url, methodName, bodyObj, signal) {
    let resp;
    try {
      resp = await window.fetch(url, {
        method: 'POST',
        credentials: 'include',
        signal,
        headers: {
          'accept': '*/*',
          'content-type': 'text/plain; charset=UTF-8',
          'x-ajaxpro-method': methodName
        },
        body: JSON.stringify(bodyObj)
      });
    } catch (err) {
      if (err?.name === 'AbortError' || signal?.aborted) {
        return { ok: false, aborted: true, data: null, error: '' };
      }
      return { ok: false, aborted: false, data: null, error: err?.message || String(err) };
    }
    if (!resp.ok) return { ok: false, aborted: false, data: null, error: `HTTP ${resp.status}` };
    const text = await resp.text();
    if (signal?.aborted) return { ok: false, aborted: true, data: null, error: '' };
    try {
      return { ok: true, aborted: false, data: parseAjaxProResponse(text), error: '' };
    } catch (err) {
      return { ok: false, aborted: false, data: null, error: 'Lỗi giải mã JSON: ' + (err?.message || err) };
    }
  }

  function findPdfBase64InValue(val) {
    if (!val || typeof val !== 'object') return '';
    const ret = val.RetObject;
    const directCandidates = [
      ret?.Content,
      typeof ret === 'string' ? ret : '',
      val.RetBytes,
      val.MediaBytes,
      val.RetExtraParam1,
      val.RetExtraParam2,
      val.RetExtraParam3,
      val.RetExtraParam4,
      val.RetExtraParam5,
      val.RetExtraParam6
    ];

    for (const c of directCandidates) {
      if (typeof c === 'string') {
        const s = c.trim();
        if (s.length >= 100 && s.startsWith('JVBERi0')) return s;
        const mData = s.match(/data:application\/pdf[^,]*;base64,([A-Za-z0-9+/=\s]{100,})/i);
        if (mData) return mData[1].replace(/\s+/g, '');
      } else if (Array.isArray(c) && c.length >= 100) {
        const bytes = new Uint8Array(c);
        if (bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) {
          return bytesToBase64(bytes);
        }
      }
    }
    return '';
  }

  function extractPdfItemFromResponse(data, fallbackDoc) {
    const val = data?.value || {};
    const ret = val?.RetObject;
    const info = (ret && typeof ret === 'object' && ret.ReportInfo) ? ret.ReportInfo : {};
    const b64 = findPdfBase64InValue(val);
    if (!b64) return null;

    const name = cleanText(info.Name || fallbackDoc?.title || '');
    const typeCode = String(info.TypeCode || '');
    const kind = fallbackDoc?.kind || classifyDoc(name, typeCode);
    if (!kind) return null;

    const dt = fallbackDoc?.fullTimeStr
      ? { fullTimeStr: fallbackDoc.fullTimeStr, timeKey: fallbackDoc.timeKey || 0 }
      : parseDateTimeFromTitle(name);

    return {
      id: String(info.Id || fallbackDoc?.id || ''),
      title: fallbackDoc?.title || name,
      name,
      typeCode,
      kind,
      docTime: dt.fullTimeStr || '',
      timeKey: dt.timeKey || 0,
      patientName: cleanText(info.PatientName || ''),
      patientCode: cleanText(info.PatientCode || ''),
      pdfBase64: b64
    };
  }

  function collectUrlCandidatesFromAjaxOut(val) {
    if (!val || typeof val !== 'object') return [];
    const list = [];
    const fields = [
      val.RetUrl, val.SaveFile,
      val.RetExtraParam1, val.RetExtraParam2, val.RetExtraParam3,
      val.RetExtraParam4, val.RetExtraParam5, val.RetExtraParam6
    ];
    for (const f of fields) {
      if (typeof f === 'string' && f.trim() && /(?:\.pdf\b|\.ashx\b|\.aspx\b|\/|https?:)/i.test(f)) {
        list.push(f.trim());
      }
    }
    if (typeof val.HtmlContent === 'string' && val.HtmlContent) {
      const re = /(?:src|href|data)\s*=\s*['"]([^'"]+)['"]/gi;
      let m;
      while ((m = re.exec(val.HtmlContent)) !== null) {
        if (m[1] && !/^javascript:|^#|^about:blank/i.test(m[1])) list.push(m[1].trim());
      }
    }
    return Array.from(new Set(list));
  }

  async function tryFetchPdfUrl(urlStr, doc, signal) {
    if (!urlStr) return { item: null, aborted: false };
    try {
      const absUrl = new URL(urlStr, window.location.href).href;
      const resp = await window.fetch(absUrl, { credentials: 'include', signal });
      if (!resp.ok) return { item: null, aborted: false };
      const buf = await resp.arrayBuffer();
      if (signal?.aborted) return { item: null, aborted: true };
      if (!buf || buf.byteLength < 100 || buf.byteLength > 10 * 1024 * 1024) return { item: null, aborted: false };
      const bytes = new Uint8Array(buf);
      if (bytes[0] !== 0x25 || bytes[1] !== 0x50 || bytes[2] !== 0x44 || bytes[3] !== 0x46) return { item: null, aborted: false };
      return {
        aborted: false,
        item: {
          id: doc?.id || '',
          title: doc?.title || '',
          name: doc?.title || '',
          typeCode: '',
          kind: doc?.kind || '',
          docTime: doc?.fullTimeStr || '',
          timeKey: doc?.timeKey || 0,
          patientName: '',
          patientCode: '',
          pdfBase64: bytesToBase64(bytes)
        }
      };
    } catch (err) {
      if (err?.name === 'AbortError' || signal?.aborted) return { item: null, aborted: true };
      return { item: null, aborted: false };
    }
  }

  async function tryOpenXmlDocument(doc, renderInfo, signal) {
    const resOpen = await callAjaxPro(openXmlUrl, 'ServerSideOpenXmlDocument', {
      ORenderInfo: renderInfo,
      document_id: doc.id
    }, signal);
    if (resOpen.aborted) return { item: null, altIds: [], aborted: true, reason: '' };
    if (!resOpen.ok || !resOpen.data) {
      return { item: null, altIds: [], aborted: false, reason: resOpen.error || 'Lỗi ServerSideOpenXmlDocument' };
    }

    const directItem = extractPdfItemFromResponse(resOpen.data, doc);
    if (directItem) return { item: directItem, altIds: [], aborted: false, reason: '' };

    const v = resOpen.data?.value || {};
    const urlCandidates = collectUrlCandidatesFromAjaxOut(v);
    for (const u of urlCandidates) {
      const urlRes = await tryFetchPdfUrl(u, doc, signal);
      if (urlRes.aborted) return { item: null, altIds: [], aborted: true, reason: '' };
      if (urlRes.item) return { item: urlRes.item, altIds: [], aborted: false, reason: '' };
    }

    const serialized = JSON.stringify(resOpen.data);
    const guids = serialized.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi) || [];
    const altIds = Array.from(new Set(guids.filter((g) => g.toLowerCase() !== doc.id.toLowerCase())));
    return { item: null, altIds, aborted: false, reason: v.InfoMessage || '' };
  }

  async function tryGetDocumentView(doc, renderInfo, reportId, signal) {
    const res = await callAjaxPro(xmlReportUrl, 'ServerSideGetDocumentView', {
      renderInfoCls: renderInfo,
      reportId
    }, signal);
    if (res.aborted) return { item: null, aborted: true, reason: '' };
    if (!res.ok) return { item: null, aborted: false, reason: res.error || 'Lỗi ServerSideGetDocumentView' };
    const item = extractPdfItemFromResponse(res.data, doc);
    if (item) return { item, aborted: false, reason: '' };
    return {
      item: null,
      aborted: false,
      reason: res.data?.value?.InfoMessage || res.data?.error?.Message || 'API không trả về PDF'
    };
  }

  async function fetchDocumentPdf(doc, signal) {
    const renderInfo = syncUsid(cachedRenderInfo);
    if (!renderInfo) return { item: null, aborted: false, empty: false, reason: 'Chưa có phiên HIS (renderInfo).' };
    if (signal?.aborted) return { item: null, aborted: true, empty: false, reason: '' };

    let lastReason = '';
    const pref = getPreferredApi(doc);

    if (pref === 'view') {
      const r1 = await tryGetDocumentView(doc, renderInfo, doc.id, signal);
      if (r1.aborted) return { item: null, aborted: true, empty: false, reason: '' };
      if (r1.item) {
        savePreferredApi(doc, 'view');
        return { item: r1.item, aborted: false, empty: false, reason: '' };
      }
      lastReason = r1.reason || lastReason;

      const rOpen = await tryOpenXmlDocument(doc, renderInfo, signal);
      if (rOpen.aborted) return { item: null, aborted: true, empty: false, reason: '' };
      if (rOpen.item) {
        savePreferredApi(doc, 'open');
        return { item: rOpen.item, aborted: false, empty: false, reason: '' };
      }
      if (rOpen.altIds.length) {
        const r2 = await tryGetDocumentView(doc, renderInfo, rOpen.altIds[0], signal);
        if (r2.aborted) return { item: null, aborted: true, empty: false, reason: '' };
        if (r2.item) {
          savePreferredApi(doc, 'open');
          return { item: r2.item, aborted: false, empty: false, reason: '' };
        }
        lastReason = r2.reason || lastReason;
      } else if (rOpen.reason) {
        lastReason = rOpen.reason;
      }
    } else {
      const rOpen = await tryOpenXmlDocument(doc, renderInfo, signal);
      if (rOpen.aborted) return { item: null, aborted: true, empty: false, reason: '' };
      if (rOpen.item) {
        savePreferredApi(doc, 'open');
        return { item: rOpen.item, aborted: false, empty: false, reason: '' };
      }
      const altId = rOpen.altIds[0] || '';
      if (rOpen.reason) lastReason = rOpen.reason;

      const rView = await tryGetDocumentView(doc, renderInfo, altId || doc.id, signal);
      if (rView.aborted) return { item: null, aborted: true, empty: false, reason: '' };
      if (rView.item) {
        savePreferredApi(doc, altId ? 'open' : 'view');
        return { item: rView.item, aborted: false, empty: false, reason: '' };
      }
      lastReason = rView.reason || lastReason;
    }

    const isEmpty = EMPTY_REASON_RE.test(lastReason || '');
    return { item: null, aborted: false, empty: isEmpty, reason: lastReason || 'Không tải được PDF phiếu' };
  }

  async function runBatchFetch(req) {
    const docs = Array.isArray(req?.docs) ? req.docs : [];
    if (!docs.length || !cachedRenderInfo) return;

    const myToken = Number(req.batchToken || 0) || ++batchToken;
    if (req.batchToken && req.batchToken !== batchToken) return;

    if (activeAbortCtrl) {
      try { activeAbortCtrl.abort(); } catch {}
    }
    const ctrl = new AbortController();
    activeAbortCtrl = ctrl;

    const results = new Array(docs.length).fill(null);
    let cursor = 0;
    const concurrency = Math.min(3, docs.length);

    async function worker() {
      while (cursor < docs.length) {
        if (ctrl.signal.aborted || myToken !== batchToken) return;
        const idx = cursor++;
        results[idx] = await fetchDocumentPdf(docs[idx], ctrl.signal);
      }
    }

    await Promise.all(Array.from({ length: concurrency }, () => worker()));

    if (activeAbortCtrl === ctrl) activeAbortCtrl = null;
    if (ctrl.signal.aborted || myToken !== batchToken) return;

    const items = [];
    const failed = [];
    let emptyCount = 0;

    results.forEach((r, i) => {
      if (!r || r.aborted) return;
      if (r.item) {
        items.push(r.item);
      } else if (r.empty) {
        emptyCount++;
      } else {
        failed.push({
          title: docs[i]?.title || '',
          kind: docs[i]?.kind || '',
          reason: r.reason || 'Không tải được PDF'
        });
      }
    });

    if (failed.length) {
      try { console.info('[CLS-HSBA] Phiếu tải lỗi:', JSON.stringify(failed)); } catch {}
    }

    window.dispatchEvent(
      new CustomEvent('cls-his-hsba-batch-ready', {
        detail: JSON.stringify({
          batchToken: myToken,
          batchSig: req.batchSig,
          latestDate: req.latestDate || '',
          patient: req.patient || null,
          manualTrigger: Boolean(req.manualTrigger),
          replaceSession: Boolean(req.replaceSession),
          items,
          failed,
          emptyCount,
          error: (items.length || emptyCount) ? '' : (failed[0]?.reason || 'Không tải được PDF từ HIS')
        })
      })
    );
  }

  window.addEventListener('cls-his-hsba-fetch-go', (e) => {
    try {
      const req = typeof e.detail === 'string' ? JSON.parse(e.detail) : e.detail;
      if (req?.docs?.length) runBatchFetch(req);
    } catch {}
  });

  window.addEventListener('cls-his-hsba-manual-scan', (e) => {
    try {
      const opts = typeof e.detail === 'string' ? JSON.parse(e.detail) : (e.detail || {});
      triggerManualHsbaScan(opts);
    } catch {}
  });

  window.addEventListener('cls-his-reset-batch', () => {
    cancelActiveBatch();
  });

  // --- Hook XHR của AjaxPro ---
  const origOpen = XMLHttpRequest.prototype.open;
  const origSetHeader = XMLHttpRequest.prototype.setRequestHeader;
  const origSend = XMLHttpRequest.prototype.send;

  XMLHttpRequest.prototype.open = function(method, url) {
    this.__clsUrl = String(url || '');
    this.__clsMethod = '';
    if (/XmlReportWebShare/i.test(this.__clsUrl)) {
      try { xmlReportUrl = new URL(this.__clsUrl, window.location.href).href; } catch {}
    } else if (/TtBenhAnNew/i.test(this.__clsUrl)) {
      try { openXmlUrl = new URL(this.__clsUrl, window.location.href).href; } catch {}
    }
    return origOpen.apply(this, arguments);
  };

  XMLHttpRequest.prototype.setRequestHeader = function(name, value) {
    if (String(name || '').toLowerCase() === 'x-ajaxpro-method') {
      this.__clsMethod = String(value || '');
    }
    return origSetHeader.apply(this, arguments);
  };

  XMLHttpRequest.prototype.send = function(body) {
    const url = this.__clsUrl || '';
    const method = this.__clsMethod || '';
    let reqDocId = '';

    if (/\/ajaxpro\//i.test(url) && typeof body === 'string' && body.includes('UserSessionId')) {
      try {
        const parsed = JSON.parse(body);
        const ri = parsed?.renderInfoCls || parsed?.ORenderInfo;
        if (ri && ri.UserSessionId) saveRenderInfo(ri);
        if (parsed?.document_id) reqDocId = String(parsed.document_id);
        else if (parsed?.reportId) reqDocId = String(parsed.reportId);
      } catch {}
    }

    const isReportView =
      /XmlReportWebShare/i.test(url) ||
      /ServerSideGetDocumentView/i.test(method);
    const isOpenXml = /ServerSideOpenXmlDocument/i.test(method);

    if (isReportView || isOpenXml) {
      this.addEventListener('load', function() {
        try {
          if (this.status !== 200 || !this.responseText) return;
          const data = parseAjaxProResponse(this.responseText);
          const fallbackDoc = reqDocId
            ? collectHsbaTreeDocs().find((d) => d.id.toLowerCase() === reqDocId.toLowerCase()) || null
            : null;

          const item = extractPdfItemFromResponse(data, fallbackDoc);
          if (item) {
            window.dispatchEvent(new CustomEvent('cls-his-pdf-report', { detail: JSON.stringify(item) }));
            return;
          }

          if (isOpenXml && fallbackDoc) {
            const urls = collectUrlCandidatesFromAjaxOut(data?.value);
            if (urls.length) {
              tryFetchPdfUrl(urls[0], fallbackDoc).then((urlRes) => {
                if (urlRes?.item) {
                  window.dispatchEvent(new CustomEvent('cls-his-pdf-report', { detail: JSON.stringify(urlRes.item) }));
                }
              });
            }
          }
        } catch {}
      });
    } else if (/\/ajaxpro\//i.test(url)) {
      this.addEventListener('load', () => scheduleTreeCheck(650));
    }

    return origSend.apply(this, arguments);
  };

  function attachTreeObserver() {
    if (!document.body) {
      window.addEventListener('DOMContentLoaded', attachTreeObserver, { once: true });
      return;
    }
    const mo = new MutationObserver((mutations) => {
      for (const m of mutations) {
        const nodes = [...(m.addedNodes || []), ...(m.removedNodes || [])];
        for (const n of nodes) {
          if (n.nodeType !== 1) continue;
          if (
            n.classList?.contains('jstree') ||
            n.classList?.contains('jstree-node') ||
            n.querySelector?.('.jstree, a[href*="OpenXmlDocument"], a[href*="OpenDocument"]')
          ) {
            scheduleTreeCheck(650);
            return;
          }
        }
      }
    });
    mo.observe(document.body, { childList: true, subtree: true });
    scheduleTreeCheck(900);
  }
  attachTreeObserver();
})();