import { readFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";

// Final full-page tab bar contact sheet: day & night across 1440 (chat/web/pdf/doc/image) and 390.
const [, , root, output] = process.argv;
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  const images = [];
  for (const theme of ["day", "night"]) {
    for (const name of [
      `${theme}-1440-chat.png`,
      `${theme}-1440-web.png`,
      `${theme}-1440-pdf.png`,
      `${theme}-1440-doc.png`,
      `${theme}-1440-image.png`,
      `${theme}-390-web.png`,
    ]) {
      const bytes = await readFile(path.join(root, name));
      images.push('<img src="data:image/png;base64,' + bytes.toString("base64") + '">');
    }
  }
  await page.setContent(
    "<style>body{margin:0;background:#ececf0}main{display:grid;width:max-content;grid-template-columns:repeat(6,auto);gap:10px;padding:12px}img{height:420px;display:block}</style><main>" +
      images.join("") +
      "</main>",
  );
  await page.locator("main").screenshot({ path: output, quality: 92 });
} finally {
  await browser.close();
}
