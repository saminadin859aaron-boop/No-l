// Courses du repas de Noël : petit serveur Google Apps Script.
// A coller dans Extensions > Apps Script d'une feuille Google Sheets, puis Déployer > Application Web.
const SEED = [
  ["Foie gras","Salé"],["Pain pour foie gras","Salé"],["Confit pour foie gras","Salé"],["Huîtres","Salé"],
  ["Saumon","Salé"],["Nems","Salé"],["Bouchons","Salé"],["Samoussas","Salé"],["Mini poulet","Salé"],
  ["Saucisses cocktail","Salé"],["Saucisson","Salé"],["Toasts","Salé"],["Cari crevette","Salé"],
  ["Cari civet","Salé"],["Chips","Salé"],["Salade saucisson","Salé"],["Charcuterie","Salé"],
  ["Petits pâtés","Salé"],["Œufs mimosa","Salé"],["Mini feuilletés","Salé"],["Crevettes mayo","Salé"],
  ["Feuilletés saucisse","Salé"],["Bûche normale","Sucré"],["Bûche glacée","Sucré"],
  ["Mignardises","Sucré"],["Biscuits de Noël","Sucré"]
];
const GROUPS = ["Tina & Alain","Aurélie & Richard","Annab & Quentin","Aaron"];

function sheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName("Courses");
  if (!sh) {
    sh = ss.insertSheet("Courses");
    sh.appendRow(["id","Plat","Sucré / Salé","Qui apporte ?"]);
    sh.setFrozenRows(1);
    SEED.forEach((r,i) => sh.appendRow(["p"+(i+1), r[0], r[1], ""]));
  }
  return sh;
}
function read_(sh) {
  const v = sh.getDataRange().getValues().slice(1);
  return v.filter(r => r[0] && r[1]).map(r => ({id:String(r[0]), nom:String(r[1]),
    cat: String(r[2]).toLowerCase().startsWith("suc") ? "sucre" : "sale", par: r[3] ? String(r[3]) : null}));
}
function out_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
function doGet() { return out_({items: read_(sheet_())}); }
function doPost(e) {
  const lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    const b = JSON.parse(e.postData.contents || "{}");
    const sh = sheet_();
    const ids = sh.getRange(1,1,sh.getLastRow(),1).getValues().map(r => String(r[0]));
    const row = ids.indexOf(String(b.id)) + 1;
    let msg = "ok";
    if (b.action === "take" && row > 1 && GROUPS.indexOf(b.par) >= 0) {
      const cur = sh.getRange(row,4).getValue();
      if (cur && cur !== b.par) msg = "deja:" + cur; else sh.getRange(row,4).setValue(b.par);
    } else if (b.action === "free" && row > 1) {
      sh.getRange(row,4).setValue("");
    } else if (b.action === "add") {
      let nom = String(b.nom || "").trim().slice(0,60); if (/^[=+\-@]/.test(nom)) nom = "'" + nom;
      if (nom) sh.appendRow(["a"+Date.now(), nom, b.cat === "sucre" ? "Sucré" : "Salé", ""]);
    } else if (b.action === "del" && row > 1) {
      if (!sh.getRange(row,4).getValue()) sh.deleteRow(row);
    }
    return out_({msg: msg, items: read_(sh)});
  } finally { lock.releaseLock(); }
}
