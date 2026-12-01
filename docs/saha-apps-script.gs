/**
 * ============================================================================
 * BCG GIS — SAHƏ MODULU GOOGLE APPS SCRIPT WEB APP (docs/saha-apps-script.gs)
 * ----------------------------------------------------------------------------
 * Quraşdırma (1 dəqiqə):
 *   1. PMO Google Sheets → Extensions → Apps Script
 *   2. Bu kodu yapışdırın və SAHA_TOKEN dəyərini öz şifrənizlə əvəz edin
 *   3. Deploy → New deployment → Web app (Execute as: Me, Who has access: Anyone)
 *   4. Yaranan URL və Token-i saytda Sahə → Settings bölməsinə daxil edin
 * ============================================================================
 */

const SAHA_TOKEN = "BCG-SAHA-2026-SECRET";
const JOURNAL_SHEET = "Sahə_Jurnal";
const STAGE_MAP = {
  BUNOVRE: ["BÜNÖVRƏ", "BUNOVRE"],
  DIREK: ["DİRƏK", "DIREK"],
  OPTIK: ["OPTİK", "OPTIK"],
  ELEKTRIK: ["ELEKTRİK", "ELEKTRIK"]
};

function jsonOut(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function checkToken(token) {
  if (!SAHA_TOKEN) return true;
  return String(token || "").trim() === String(SAHA_TOKEN).trim();
}

function fixSpaceCoord(raw) {
  let s = String(raw || "").trim();
  if (!s) return "";
  return s.replace(/(\d{2})\s+(\d{4,7})/g, "$1.$2");
}

function norm(s) {
  return String(s || "").replace(/\s+/g, " ").trim().toLowerCase();
}

function ensureJournalSheet(ss) {
  let sh = ss.getSheetByName(JOURNAL_SHEET);
  if (!sh) {
    sh = ss.insertSheet(JOURNAL_SHEET);
    sh.appendRow([
      "Göndəriş ID", "Vaxt", "İş tarixi", "Mühəndis", "Layihə", "TŞ nömrə",
      "Material/İş", "Əlavə miqdar", "Köhnə dəyər", "Yeni dəyər", "Qeyd", "GPS", "Geri alınma"
    ]);
    sh.setFrozenRows(1);
  }
  return sh;
}

function findHeaderInfo(sheet) {
  const maxC = sheet.getLastColumn();
  if (maxC < 5) return null;
  const rows = sheet.getRange(1, 1, Math.min(5, sheet.getLastRow()), maxC).getDisplayValues();
  let headerRowIdx = 3;
  let matCol = -1;
  let tsCol = -1;
  const stageCols = {};

  for (let r = 0; r < rows.length; r++) {
    for (let c = 0; c < rows[r].length; c++) {
      const v = norm(rows[r][c]);
      if (v === "material") { headerRowIdx = r + 1; matCol = c + 1; }
      if (v.indexOf("tş") >= 0 || v.indexOf("ts ") >= 0) tsCol = c + 1;
    }
    if (matCol > 0) break;
  }
  const hRow = rows[headerRowIdx - 1] || [];
  for (let c = 0; c < hRow.length; c++) {
    const v = String(hRow[c] || "").trim().toUpperCase();
    Object.keys(STAGE_MAP).forEach(k => {
      if (STAGE_MAP[k].indexOf(v) >= 0 && !stageCols[k]) stageCols[k] = c + 1;
    });
  }
  const materials = [];
  if (matCol > 0) {
    for (let c = matCol; c < hRow.length; c++) {
      const nm = String(hRow[c] || "").replace(/\s+/g, " ").trim();
      if (nm && !/^\d+$/.test(nm)) materials.push({ col: c + 1, name: nm });
    }
  }
  return { headerRow: headerRowIdx, matCol, tsCol: tsCol > 0 ? tsCol : 7, stageCols, materials };
}

function findPointExecRow(sheet, info, planRow, tsNo) {
  const lastR = sheet.getLastRow();
  const targetTs = norm(tsNo);
  if (planRow >= 4 && planRow < lastR) {
    const checkVal = norm(sheet.getRange(planRow, info.tsCol).getDisplayValue());
    if (!targetTs || checkVal === targetTs || checkVal.indexOf(targetTs) >= 0) {
      return planRow + 1;
    }
  }
  if (!targetTs) return -1;
  const vals = sheet.getRange(4, info.tsCol, Math.max(1, lastR - 3), 1).getDisplayValues();
  for (let i = 0; i < vals.length; i++) {
    const v = norm(vals[i][0]);
    if (v && (v === targetTs || v.indexOf(targetTs) >= 0)) {
      return 4 + i + 1; // "Layihə" sətrinin altındakı "İcra olunan" sətri
    }
  }
  return -1;
}

function doGet(e) {
  const p = (e && e.parameter) || {};
  if (!checkToken(p.token)) return jsonOut({ ok: false, error: "Token yanlışdır" });

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const act = String(p.action || "ping").toLowerCase();

  if (act === "ping") {
    return jsonOut({ ok: true, spreadsheet: ss.getName(), time: new Date().toISOString() });
  }

  if (act === "materials") {
    const sh = ss.getSheetByName(String(p.sheetId || "").trim());
    if (!sh) return jsonOut({ ok: false, error: "Vərəq tapılmadı: " + p.sheetId });
    const info = findHeaderInfo(sh);
    if (!info) return jsonOut({ ok: false, error: "Başlıq sətri oxunmadı" });
    const execRow = findPointExecRow(sh, info, Number(p.planRow || 0), p.tsNo || "");
    const list = info.materials.map(m => {
      let plan = 0, done = 0, hasFormula = false;
      if (execRow > 4) {
        const planCell = sh.getRange(execRow - 1, m.col);
        const execCell = sh.getRange(execRow, m.col);
        plan = Number(planCell.getValue()) || 0;
        done = Number(execCell.getValue()) || 0;
        hasFormula = Boolean(execCell.getFormula());
      }
      return { col: m.col, name: m.name, plan, done, hasFormula };
    });
    return jsonOut({ ok: true, execRow, materials: list });
  }

  if (act === "journal") {
    const jsh = ensureJournalSheet(ss);
    const lastR = jsh.getLastRow();
    if (lastR <= 1) return jsonOut({ ok: true, rows: [] });
    const limit = Math.min(400, Number(p.limit || 200));
    const startR = Math.max(2, lastR - limit + 1);
    const vals = jsh.getRange(startR, 1, lastR - startR + 1, 13).getDisplayValues().reverse();
    const rows = vals.map(r => ({
      submissionId: r[0], timestamp: r[1], workDate: r[2], engineer: r[3],
      projectName: r[4], tsNo: r[5], material: r[6], addQty: Number(r[7]) || 0,
      oldVal: Number(r[8]) || 0, newVal: Number(r[9]) || 0, note: r[10], gps: r[11], undone: r[12]
    }));
    return jsonOut({ ok: true, rows });
  }

  return jsonOut({ ok: false, error: "Naməlum action" });
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    const body = JSON.parse((e && e.postData && e.postData.contents) || "{}");
    if (!checkToken(body.token)) return jsonOut({ ok: false, error: "Token yanlışdır" });

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const jsh = ensureJournalSheet(ss);
    const act = String(body.action || "submit").toLowerCase();

    if (act === "submit") {
      const sh = ss.getSheetByName(String(body.sheetId || "").trim());
      if (!sh) return jsonOut({ ok: false, error: "Layihə vərəqi tapılmadı: " + body.sheetId });
      const info = findHeaderInfo(sh);
      const execRow = findPointExecRow(sh, info, Number(body.planRow || 0), body.tsNo || "");
      if (execRow < 5) return jsonOut({ ok: false, error: "Nöqtənin 'İcra olunan' sətri tapılmadı (TŞ uyğunsuzluğu)" });

      const subId = body.submissionId || ("SH-" + Date.now().toString(36).toUpperCase());
      const nowStr = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "dd.MM.yyyy HH:mm");
      const gpsFixed = fixSpaceCoord(body.gps || "");
      const written = [];
      const skippedFormulas = [];

      // 1) Mərhələlər (1 kimi yazılır, düstur varsa toxunulmur)
      const stObj = body.stages || {};
      Object.keys(STAGE_MAP).forEach(k => {
        if (!stObj[k] || !info.stageCols[k]) return;
        const cell = sh.getRange(execRow, info.stageCols[k]);
        if (cell.getFormula()) { skippedFormulas.push("Mərhələ: " + k); return; }
        const oldV = Number(cell.getValue()) || 0;
        cell.setValue(1);
        written.push({ name: "Mərhələ: " + k, addQty: 1, oldVal: oldV, newVal: 1 });
        jsh.appendRow([subId, nowStr, body.workDate || "", body.engineer || "", body.projectName || "", body.tsNo || "", "Mərhələ: " + k, 1, oldV, 1, body.note || "", gpsFixed, ""]);
      });

      // 2) Materiallar (KUMULYATİV: köhnə + yeni; düstur varsa toxunulmur!)
      (body.materials || []).forEach(m => {
        const qty = Number(m.qty) || 0;
        if (qty <= 0) return;
        let col = Number(m.col) || 0;
        if (!col) {
          const found = info.materials.find(x => norm(x.name) === norm(m.name));
          if (found) col = found.col;
        }
        if (!col) return;
        const cell = sh.getRange(execRow, col);
        if (cell.getFormula()) { skippedFormulas.push(m.name); return; }
        const oldV = Number(cell.getValue()) || 0;
        const newV = Math.round((oldV + qty) * 1000) / 1000;
        cell.setValue(newV);
        written.push({ name: m.name, addQty: qty, oldVal: oldV, newVal: newV });
        jsh.appendRow([subId, nowStr, body.workDate || "", body.engineer || "", body.projectName || "", body.tsNo || "", m.name, qty, oldV, newV, body.note || "", gpsFixed, ""]);
      });

      return jsonOut({ ok: true, submissionId: subId, execRow, written, skippedFormulas });
    }

    if (act === "undo") {
      const subId = String(body.submissionId || "").trim();
      if (!subId) return jsonOut({ ok: false, error: "Göndəriş ID boşdur" });
      const lastR = jsh.getLastRow();
      if (lastR <= 1) return jsonOut({ ok: false, error: "Jurnal boşdur" });
      const vals = jsh.getRange(2, 1, lastR - 1, 13).getValues();
      const nowStr = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "dd.MM.yyyy HH:mm");
      let reverted = 0;

      for (let i = 0; i < vals.length; i++) {
        if (String(vals[i][0]).trim() !== subId || String(vals[i][12] || "").trim()) continue;
        const projName = String(vals[i][4] || "");
        const tsNo = String(vals[i][5] || "");
        const matName = String(vals[i][6] || "");
        const addQty = Number(vals[i][7]) || 0;

        // Layihə vərəqini tapıb rəqəmi geri çıx
        const sheets = ss.getSheets();
        for (let s = 0; s < sheets.length; s++) {
          const sh = sheets[s];
          if (sh.getName() === JOURNAL_SHEET) continue;
          const a1 = norm(sh.getRange(1, 1).getDisplayValue());
          if (!a1 || (a1.indexOf(norm(projName).slice(0, 12)) < 0 && norm(sh.getName()) !== norm(projName))) continue;
          const info = findHeaderInfo(sh);
          if (!info) continue;
          const execRow = findPointExecRow(sh, info, 0, tsNo);
          if (execRow < 5) continue;
          const found = info.materials.find(x => norm(x.name) === norm(matName));
          if (found) {
            const cell = sh.getRange(execRow, found.col);
            if (!cell.getFormula()) {
              const cur = Number(cell.getValue()) || 0;
              cell.setValue(Math.max(0, Math.round((cur - addQty) * 1000) / 1000));
            }
          }
          break;
        }
        jsh.getRange(i + 2, 13).setValue("Geri alındı (" + nowStr + ")");
        reverted++;
      }
      return jsonOut({ ok: true, reverted });
    }

    return jsonOut({ ok: false, error: "Naməlum POST action" });
  } catch (err) {
    return jsonOut({ ok: false, error: String(err && err.message ? err.message : err) });
  } finally {
    lock.releaseLock();
  }
}
