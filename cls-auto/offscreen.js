if (globalThis.pdfjsLib && chrome?.runtime?.getURL) {
  globalThis.pdfjsLib.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL('lib/pdf.worker.min.js');
}

function copyTextToClipboard(text) {
  const ta = document.createElement('textarea');
  ta.value = String(text || '');
  ta.setAttribute('readonly', '');
  ta.style.cssText = 'position:fixed;top:-9999px;left:-9999px;opacity:0;';
  document.body.appendChild(ta);
  ta.focus();
  ta.select();
  ta.setSelectionRange(0, ta.value.length);
  let ok = false;
  try { ok = document.execCommand('copy'); } catch {}
  ta.remove();
  return ok;
}

async function extractPdfTextFromBase64(base64) {
  if (!globalThis.pdfjsLib) {
    return { ok: false, error: 'Thiếu thư viện cls-auto/lib/pdf.min.js' };
  }
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);

  const loadingTask = globalThis.pdfjsLib.getDocument({
    data: bytes,
    isEvalSupported: false,
    disableFontFace: true,
    useSystemFonts: true
  });

  const pdf = await loadingTask.promise;
  const maxPages = Math.min(pdf.numPages || 0, 10);
  const pages = [];
  const allLines = [];

  for (let p = 1; p <= maxPages; p++) {
    const page = await pdf.getPage(p);
    const content = await page.getTextContent();
    const lines = [];

    for (const item of content.items || []) {
      const str = String(item.str || '').normalize('NFC');
      if (!str.trim()) continue;
      const x = item.transform ? item.transform[4] : 0;
      const y = item.transform ? item.transform[5] : 0;
      const w = typeof item.width === 'number' ? item.width : 0;

      let line = lines.find((l) => Math.abs(l.y - y) <= 3.5);
      if (!line) {
        line = { page: p, y, items: [] };
        lines.push(line);
      }
      line.items.push({ x, w, str });
    }

    lines.sort((a, b) => b.y - a.y);

    const pageStr = lines
      .map((l) => {
        l.items.sort((a, b) => a.x - b.x);
        allLines.push({
          page: p,
          y: Math.round(l.y * 10) / 10,
          items: l.items.map((it) => ({
            x: Math.round(it.x * 10) / 10,
            w: Math.round(it.w * 10) / 10,
            str: it.str
          }))
        });

        let out = '';
        let prev = null;
        for (const cur of l.items) {
          if (!prev) {
            out = cur.str;
          } else {
            const gap = cur.x - (prev.x + prev.w);
            const needSpace =
              !out.endsWith(' ') &&
              !cur.str.startsWith(' ') &&
              !(prev.w > 0 && gap < 1.5);
            out += (needSpace ? ' ' : '') + cur.str;
          }
          prev = cur;
        }
        return out.replace(/\s+/g, ' ').trim();
      })
      .filter(Boolean)
      .join('\n');

    if (pageStr) {
      pages.push(pageStr);
      // Chỉ thoát sớm đối với Phiếu khám chuyên khoa sau khi đã qua ô kết quả + ngày ký
      const joined = pages.join('\n');
      const mSec = joined.match(/kết\s*quả\s*khám\s*chuyên\s*khoa/i);
      if (
        mSec &&
        /(?:ngày\s*(?:\d{1,2}|\.{2,}|_+)?\s*tháng\s*(?:\d{1,2}|\.{2,}|_+)?\s*năm|(?:bác\s*sĩ|bs\.?)\s*khám|đã\s*ký|ký\s*bởi)/i.test(
          joined.slice(mSec.index)
        )
      ) {
        break;
      }
    }
  }

  try { await pdf.destroy(); } catch {}
  return { ok: true, text: pages.join('\n'), lines: allLines };
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || msg.target !== 'offscreen') return;

  if (msg.type === 'COPY_TO_CLIPBOARD') {
    sendResponse({ ok: copyTextToClipboard(msg.text) });
    return;
  }

  if (msg.type === 'EXTRACT_PDF_TEXT' && msg.base64) {
    extractPdfTextFromBase64(msg.base64)
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
    return true;
  }
});