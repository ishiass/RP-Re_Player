import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { create } from "fontkitten";

const publicPath = fileURLToPath(new URL("../public/", import.meta.url));
const fontsDirectory = path.join(publicPath, "fonts");
const supportedExtensions = new Set([".otc", ".otf", ".ttc", ".ttf", ".woff", ".woff2"]);
const unsupportedFontExtensions = new Set([".dfont", ".eot", ".fnt", ".fon", ".pfb", ".pfm"]);
const candidates = [];
const skipped = [];

async function collect(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  entries.sort((left, right) => left.name.localeCompare(right.name));
  for (const entry of entries) {
    const filePath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      await collect(filePath);
      continue;
    }
    if (!entry.isFile()) continue;
    const extension = path.extname(entry.name).toLowerCase();
    if (!supportedExtensions.has(extension)) {
      if (unsupportedFontExtensions.has(extension)) {
        skipped.push({ file: path.relative(publicPath, filePath), reason: `.${extension.slice(1)} is not supported by the web/JASSUB font loader` });
      }
      continue;
    }
    try {
      const font = create(await readFile(filePath));
      const faces = font.isCollection ? font.fonts : [font];
      if (!faces.length) {
        skipped.push({ file: path.relative(publicPath, filePath), reason: "the font contains no usable faces" });
        continue;
      }
      const relativePath = path.relative(publicPath, filePath).split(path.sep).map(encodeURIComponent).join("/");
      for (const face of faces) {
        const records = face.name?.records || {};
        const aliases = ["fontFamily", "preferredFamily", "fullName", "compatibleFull", "postscriptName"]
          .flatMap((name) => Object.values(records[name] || {}));
        const weight = face["OS/2"]?.usWeightClass;
        candidates.push({
          names: [...new Set([
            face.familyName, face.fullName, face.postscriptName, ...aliases,
            ...(faces.length === 1 ? [path.parse(filePath).name] : [])
          ].filter((name) => typeof name === "string" && name.trim()).map((name) => name.trim()))],
          weight: Number.isFinite(weight) ? Math.max(100, Math.min(900, Math.round(weight / 100) * 100)) : 400,
          width: face["OS/2"]?.usWidthClass || 5,
          italic: /italic|oblique/i.test(face.subfamilyName || ""),
          variable: /variablefont/i.test(filePath),
          url: `/${relativePath}`
        });
      }
    } catch (error) {
      skipped.push({ file: path.relative(publicPath, filePath), reason: `font parsing failed: ${error.message}` });
    }
  }
}

function regularRank(candidate) {
  return Math.abs(candidate.weight - 400) + Math.abs(candidate.width - 5) * 1000 + (candidate.italic ? 10000 : 0);
}

await collect(fontsDirectory);
candidates.sort((left, right) => regularRank(left) - regularRank(right)
  || Number(left.variable) - Number(right.variable)
  || Number(!left.url.endsWith(".woff2")) - Number(!right.url.endsWith(".woff2"))
  || left.url.localeCompare(right.url, "en"));

const manifest = Object.create(null);
const weights = ["thin", "extralight", "light", "regular", "medium", "semibold", "bold", "extrabold", "black"];
for (const candidate of candidates) {
  if (!candidate.url) continue;
  const weight = weights[candidate.weight / 100 - 1];
  for (const name of candidate.names) {
    manifest[name] ??= candidate.url;
    manifest[`${name} ${weight}`] ??= candidate.url;
  }
}

const output = path.join(fontsDirectory, "manifest.json");
await writeFile(output, `${JSON.stringify(manifest)}\n`);
console.log(`Indexed ${candidates.length} font faces with ${Object.keys(manifest).length} aliases in public/fonts/manifest.json.`);
if (skipped.length) {
  console.warn(`Skipped ${skipped.length} unusable font files:`);
  for (const item of skipped) console.warn(`- ${item.file}: ${item.reason}`);
}
